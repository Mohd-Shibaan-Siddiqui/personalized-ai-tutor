// The syllabus draft under review, edited in the browser (nothing is saved until the
// student confirms). The tree editor's buttons call the same actions as on a saved
// syllabus (TreeActions); here they change a local copy instead of calling the API, and
// refuse what the API would refuse (duplicate siblings, more than 3 levels, moving a
// topic under its own subtopic), with the same messages.
//
// The copy has the saved tree's shape (Syllabus), so the editor's components work on it
// unchanged. IDs are the draft's "tmp-N"; units and topics added here get "new-N".
import type {
  ConfirmSyllabusRequest,
  ConfirmTopic,
  DraftTopic,
  SyllabusDraft,
  Syllabus,
  SyllabusUnit,
  TopicNode,
} from '@ai-tutor/contracts';
import { ApiError } from '../../lib/errors';
import { normalizeTitle } from '../../lib/titles';
import type { TreeActions } from './treeContext';
import { MAX_TOPIC_DEPTH, subtreeHeight } from './treeIndex';

export type Suggestion = SyllabusDraft['suggestedPrerequisites'][number];
type ConfirmTree = ConfirmSyllabusRequest['tree'];

const refuse = (message: string) => new ApiError('BUSINESS_RULE', message, 422);

// ── Draft ↔ editor ↔ confirm body ────────────────────────────────────────────

/** The draft as an editable tree. (The deeper levels have the same fields.) */
export function fromDraft(draft: SyllabusDraft): Syllabus {
  const node = (t: DraftTopic, depth: number): TopicNode => ({
    id: t.id,
    title: t.title,
    description: null,
    learningObjectives: t.learningObjectives,
    position: t.position,
    depth,
    estimatedMinutes: t.estimatedMinutes,
    difficulty: t.difficulty,
    syllabusWeight: t.syllabusWeight,
    source: 'EXTRACTED',
    children: (t.children as DraftTopic[]).map((c) => node(c, depth + 1)),
  });
  return renumber({
    subjectId: draft.subjectId,
    units: draft.units.map((u) => ({
      id: u.id,
      unitNumber: u.unitNumber,
      title: u.title,
      description: null,
      topics: u.topics.map((t) => node(t, 0)),
    })),
    topicsWithoutUnit: draft.topicsWithoutUnit.map((t) => node(t, 0)),
  });
}

/** The reviewed tree as the confirm endpoint takes it, with the suggestions kept. */
export function toConfirmTree(tree: Syllabus, suggestions: Suggestion[]): ConfirmTree {
  const topic = (t: TopicNode): ConfirmTopic => ({
    id: t.id,
    title: t.title,
    description: t.description,
    learningObjectives: t.learningObjectives,
    estimatedMinutes: t.estimatedMinutes,
    difficulty: t.difficulty,
    syllabusWeight: t.syllabusWeight,
    // The schema limits the depth; the editor never builds deeper trees.
    children: t.children.map(topic) as ConfirmTopic['children'],
  });
  return {
    units: tree.units.map((u) => ({
      id: u.id,
      unitNumber: u.unitNumber,
      title: u.title,
      topics: u.topics.map(topic),
    })),
    topicsWithoutUnit: tree.topicsWithoutUnit.map(topic),
    suggestedPrerequisites: suggestions,
  };
}

/** Topic ID → its parent's ID (null for a top-level topic). */
export function parents(tree: Syllabus): Map<string, string | null> {
  const map = new Map<string, string | null>();
  const walk = (nodes: TopicNode[], parent: string | null) => {
    for (const n of nodes) {
      map.set(n.id, parent);
      walk(n.children, n.id);
    }
  };
  for (const u of tree.units) walk(u.topics, null);
  walk(tree.topicsWithoutUnit, null);
  return map;
}

/**
 * The suggestions that still make sense after editing: both topics still exist, and
 * neither is now inside the other (the tree already links those; the API refuses them).
 */
export function validSuggestions(tree: Syllabus, suggestions: Suggestion[]): Suggestion[] {
  const parentOf = parents(tree);
  const inside = (id: string, ancestor: string) => {
    for (let at = parentOf.get(id); at; at = parentOf.get(at)) if (at === ancestor) return true;
    return false;
  };
  return suggestions.filter(
    (s) =>
      parentOf.has(s.fromTempId) &&
      parentOf.has(s.toTempId) &&
      !inside(s.fromTempId, s.toTempId) &&
      !inside(s.toTempId, s.fromTempId),
  );
}

// ── Editing ──────────────────────────────────────────────────────────────────

/** Depth and position from the tree's shape, after every change. */
function renumber(tree: Syllabus): Syllabus {
  const walk = (nodes: TopicNode[], depth: number) =>
    nodes.forEach((n, i) => {
      n.position = i;
      n.depth = depth;
      walk(n.children, depth + 1);
    });
  for (const u of tree.units) walk(u.topics, 0);
  walk(tree.topicsWithoutUnit, 0);
  return tree;
}

type Found = {
  node: TopicNode;
  group: TopicNode[];
  parent: TopicNode | null;
  unit: SyllabusUnit | null;
};

function find(tree: Syllabus, id: string): Found {
  let found: Found | undefined;
  const walk = (group: TopicNode[], parent: TopicNode | null, unit: SyllabusUnit | null) => {
    for (const node of group) {
      if (node.id === id) found = { node, group, parent, unit };
      walk(node.children, node, unit);
    }
  };
  for (const u of tree.units) walk(u.topics, null, u);
  walk(tree.topicsWithoutUnit, null, null);
  if (!found) throw new ApiError('NOT_FOUND', 'Topic not found.', 404);
  return found;
}

function unitById(tree: Syllabus, id: string): SyllabusUnit {
  const unit = tree.units.find((u) => u.id === id);
  if (!unit) throw refuse('That unit is not in this syllabus.');
  return unit;
}

/** Top-level topics are one title group across all units, like the database index. */
const topLevel = (tree: Syllabus) => [
  ...tree.units.flatMap((u) => u.topics),
  ...tree.topicsWithoutUnit,
];

function checkTitle(siblings: TopicNode[], title: string, topLevelGroup: boolean, except?: string) {
  const normalized = normalizeTitle(title);
  if (!normalized) throw refuse('The title needs letters or numbers.');
  const clash = siblings.find((s) => s.id !== except && normalizeTitle(s.title) === normalized);
  if (clash) {
    throw refuse(
      topLevelGroup
        ? `This syllabus already has a top-level topic "${clash.title}".`
        : `This topic already has a subtopic "${clash.title}".`,
    );
  }
}

function nextId(tree: Syllabus): string {
  let max = 0;
  const see = (id: string) => {
    const n = /^new-(\d+)$/.exec(id)?.[1];
    if (n) max = Math.max(max, Number(n));
  };
  for (const u of tree.units) see(u.id);
  for (const id of parents(tree).keys()) see(id);
  return `new-${max + 1}`;
}

const TOO_DEEP = `Topics can be nested at most ${MAX_TOPIC_DEPTH} levels deep.`;

type Vars<A extends keyof TreeActions> = Parameters<TreeActions[A]['mutateAsync']>[0];

/** Applies one editor action to a copy of the tree and returns the new tree. */
export const draftEdits = {
  createUnit(tree: Syllabus, body: Vars<'createUnit'>): Syllabus {
    const next = structuredClone(tree);
    const number = body.unitNumber ?? Math.max(0, ...next.units.map((u) => u.unitNumber)) + 1;
    if (next.units.some((u) => u.unitNumber === number)) {
      throw refuse('This syllabus already has a unit with that number.');
    }
    next.units.push({
      id: nextId(next),
      unitNumber: number,
      title: body.title.trim(),
      description: body.description ?? null,
      topics: [],
    });
    next.units.sort((a, b) => a.unitNumber - b.unitNumber);
    return next;
  },

  updateUnit(tree: Syllabus, { id, body }: Vars<'updateUnit'>): Syllabus {
    const next = structuredClone(tree);
    const unit = unitById(next, id);
    if (body.unitNumber !== undefined && body.unitNumber !== unit.unitNumber) {
      if (next.units.some((u) => u.unitNumber === body.unitNumber)) {
        throw refuse('This syllabus already has a unit with that number.');
      }
      unit.unitNumber = body.unitNumber;
      next.units.sort((a, b) => a.unitNumber - b.unitNumber);
    }
    if (body.title !== undefined) unit.title = body.title.trim();
    if (body.description !== undefined) unit.description = body.description;
    return next;
  },

  /** Like the API: the unit's topics are kept, moved to "without a unit". */
  deleteUnit(tree: Syllabus, id: Vars<'deleteUnit'>): Syllabus {
    const next = structuredClone(tree);
    const unit = unitById(next, id);
    next.units = next.units.filter((u) => u.id !== id);
    next.topicsWithoutUnit.push(...unit.topics);
    return renumber(next);
  },

  createTopic(tree: Syllabus, body: Vars<'createTopic'>): Syllabus {
    const next = structuredClone(tree);
    let group: TopicNode[];
    let depth = 0;
    if (body.parentTopicId) {
      const parent = find(next, body.parentTopicId).node;
      depth = parent.depth + 1;
      if (depth > MAX_TOPIC_DEPTH) throw refuse(TOO_DEEP);
      group = parent.children;
      checkTitle(group, body.title, false);
    } else {
      group = body.unitId ? unitById(next, body.unitId).topics : next.topicsWithoutUnit;
      checkTitle(topLevel(next), body.title, true);
    }
    group.push({
      id: nextId(next),
      title: body.title.trim(),
      description: body.description ?? null,
      learningObjectives: body.learningObjectives ?? [],
      position: group.length,
      depth,
      estimatedMinutes: body.estimatedMinutes ?? null,
      difficulty: body.difficulty ?? null,
      syllabusWeight: body.syllabusWeight ?? 1,
      source: 'MANUAL',
      children: [],
    });
    return renumber(next);
  },

  /** Edits a topic and, if asked, moves it with its subtopics (like PATCH /topics/{id}). */
  updateTopic(tree: Syllabus, { id, body }: Vars<'updateTopic'>): Syllabus {
    const next = structuredClone(tree);
    const at = find(next, id);
    const { node } = at;

    const moving = body.parentTopicId !== undefined || body.unitId !== undefined;
    let target = at.group;
    let targetIsTopLevel = at.parent === null;
    if (body.parentTopicId) {
      const parent = find(next, body.parentTopicId);
      if (parent.node.id === id || isInside(node, parent.node.id)) {
        throw refuse("A topic can't be moved under itself or its own subtopic.");
      }
      if (parent.node.depth + 1 + subtreeHeight(node) > MAX_TOPIC_DEPTH) throw refuse(TOO_DEEP);
      target = parent.node.children;
      targetIsTopLevel = false;
    } else if (moving && (body.parentTopicId === null || at.parent === null)) {
      // To the top level: into the unit asked for, else the topic's current unit.
      const unitId = body.unitId !== undefined ? body.unitId : (at.unit?.id ?? null);
      target = unitId ? unitById(next, unitId).topics : next.topicsWithoutUnit;
      targetIsTopLevel = true;
    }

    const title = body.title ?? node.title;
    checkTitle(targetIsTopLevel ? topLevel(next) : target, title, targetIsTopLevel, id);

    if (target !== at.group) {
      at.group.splice(at.group.indexOf(node), 1);
      target.push(node);
    }
    const before = content(node);
    if (body.title !== undefined) node.title = body.title.trim();
    if (body.description !== undefined) node.description = body.description;
    if (body.learningObjectives !== undefined) node.learningObjectives = body.learningObjectives;
    if (body.estimatedMinutes !== undefined) node.estimatedMinutes = body.estimatedMinutes;
    if (body.difficulty !== undefined) node.difficulty = body.difficulty;
    if (body.syllabusWeight !== undefined) node.syllabusWeight = body.syllabusWeight;
    const after = content(node);
    // Shown as "edited"; the server decides the stored provenance by comparing with the draft.
    if (before !== after && node.source === 'EXTRACTED') node.source = 'EXTRACTED_EDITED';
    return renumber(next);
  },

  deleteTopic(tree: Syllabus, id: Vars<'deleteTopic'>): Syllabus {
    const next = structuredClone(tree);
    const at = find(next, id);
    at.group.splice(at.group.indexOf(at.node), 1);
    return renumber(next);
  },

  /** The IDs must be exactly one sibling group, as for POST /topics/reorder. */
  reorder(tree: Syllabus, orderedIds: Vars<'reorder'>): Syllabus {
    const next = structuredClone(tree);
    const { group } = find(next, orderedIds[0] ?? '');
    const ids = new Set(orderedIds);
    if (ids.size !== group.length || group.some((t) => !ids.has(t.id))) {
      throw refuse('Send every topic of one sibling group, in the new order.');
    }
    group.sort((a, b) => orderedIds.indexOf(a.id) - orderedIds.indexOf(b.id));
    return renumber(next);
  },
};

/** What the student can change about a topic (moves aside), for "was it edited?". */
const content = (n: TopicNode) =>
  JSON.stringify([
    n.title,
    n.description,
    n.learningObjectives,
    n.estimatedMinutes,
    n.difficulty,
    n.syllabusWeight,
  ]);

function isInside(node: TopicNode, id: string): boolean {
  return node.children.some((c) => c.id === id || isInside(c, id));
}

// ── The draft as a store ─────────────────────────────────────────────────────

/**
 * The tree under review, outside React: an action applies its edit synchronously (so a
 * refused edit throws to the button that asked, and the second action of one click,
 * e.g. outdent then reorder, sees the first's result), then tells React to re-render
 * (useSyncExternalStore).
 */
export function createDraftStore(initial: Syllabus) {
  let tree = initial;
  const listeners = new Set<() => void>();
  const edit =
    <V>(apply: (tree: Syllabus, vars: V) => Syllabus) =>
    async (vars: V) => {
      tree = apply(tree, vars);
      for (const listener of listeners) listener();
    };
  const actions: TreeActions = {
    createUnit: { mutateAsync: edit(draftEdits.createUnit) },
    updateUnit: { mutateAsync: edit(draftEdits.updateUnit) },
    deleteUnit: { mutateAsync: edit(draftEdits.deleteUnit) },
    createTopic: { mutateAsync: edit(draftEdits.createTopic) },
    updateTopic: { mutateAsync: edit(draftEdits.updateTopic) },
    deleteTopic: { mutateAsync: edit(draftEdits.deleteTopic) },
    reorder: { mutateAsync: edit(draftEdits.reorder) },
  };
  return {
    get: () => tree,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    actions,
  };
}

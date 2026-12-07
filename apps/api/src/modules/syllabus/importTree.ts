// The rules a reviewed syllabus tree must meet before anything is written (phase-2-plan
// § 6, "confirm re-validates the edited tree from the browser completely"). Pure
// functions over the request body; the database-dependent rules (MERGE matching, cycles
// with links that already exist) run in import.service.ts inside the transaction.
//
// Checked here, all with student-readable messages:
//   - at most 500 topics;
//   - every temporary ID used once (units and topics share one ID space);
//   - unit numbers unique;
//   - no two siblings with the same normalized title (top-level topics: across the whole
//     subject, like the database's unique index);
//   - suggested prerequisites name topics of the tree, and never a topic's own ancestor
//     or descendant (the tree already links those).
// Depth (≤ 3) and field limits are already enforced by the Zod schema.
import { AppError } from '../../lib/errors.js';
import { MAX_IMPORT_TOPICS, type ConfirmTopic, type ConfirmTree } from './import.schemas.js';
import { normalizeTitle } from './titles.js';

export type FlatTopic = {
  node: ConfirmTopic;
  /** Temporary ID of the parent topic; null for a top-level topic. */
  parentId: string | null;
  depth: number;
};

export type Suggestion = ConfirmTree['suggestedPrerequisites'][number];

export type CheckedTree = {
  /** Every topic by temporary ID, in tree order (a topic before its subtopics). */
  topics: Map<string, FlatTopic>;
  /** The suggestions, each pair once (REQUIRED wins over HELPFUL). */
  suggestions: Suggestion[];
};

const rule = (name: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError('BUSINESS_RULE', message, { details: { rule: name, ...details } });

/** Topics in tree order: units first, then the topics without a unit. */
export function flattenTopics(tree: Pick<ConfirmTree, 'units' | 'topicsWithoutUnit'>) {
  const flat: FlatTopic[] = [];
  const walk = (nodes: ConfirmTopic[], parentId: string | null, depth: number) => {
    for (const node of nodes) {
      flat.push({ node, parentId, depth });
      walk(node.children, node.id, depth + 1);
    }
  };
  for (const unit of tree.units) walk(unit.topics, null, 0);
  walk(tree.topicsWithoutUnit, null, 0);
  return flat;
}

export function checkTree(tree: ConfirmTree): CheckedTree {
  const flat = flattenTopics(tree);
  if (flat.length > MAX_IMPORT_TOPICS) {
    throw rule(
      'TOO_MANY_TOPICS',
      `A syllabus can have at most ${MAX_IMPORT_TOPICS} topics (this one has ${flat.length}).`,
      { maxTopics: MAX_IMPORT_TOPICS },
    );
  }

  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const id of [...tree.units.map((u) => u.id), ...flat.map((t) => t.node.id)]) {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  }
  if (repeated.size > 0) {
    throw rule('DUPLICATE_TEMP_ID', 'Each unit and topic needs its own ID.', {
      ids: [...repeated],
    });
  }

  const numbers = tree.units.map((u) => u.unitNumber);
  const twice = numbers.filter((n, i) => numbers.indexOf(n) !== i);
  if (twice.length > 0) {
    throw rule('DUPLICATE_UNIT_NUMBER', `Unit ${twice[0]} appears more than once.`, {
      unitNumbers: [...new Set(twice)],
    });
  }

  const byTitle = new Map<string, FlatTopic>();
  for (const topic of flat) {
    const key = `${topic.parentId ?? ''}|${normalizeTitle(topic.node.title)}`;
    const other = byTitle.get(key);
    if (other) {
      throw rule(
        'DUPLICATE_SIBLING_TITLE',
        topic.parentId === null
          ? `“${topic.node.title}” appears twice as a top-level topic. Rename or remove one.`
          : `“${topic.node.title}” appears twice under the same topic. Rename or remove one.`,
        { tempIds: [other.node.id, topic.node.id] },
      );
    }
    byTitle.set(key, topic);
  }

  const topics = new Map(flat.map((t) => [t.node.id, t]));
  const unknown = tree.suggestedPrerequisites
    .flatMap((s) => [s.fromTempId, s.toTempId])
    .filter((id) => !topics.has(id));
  if (unknown.length > 0) {
    throw rule(
      'UNKNOWN_TEMP_ID',
      'A suggested prerequisite names a topic that is not in the tree.',
      {
        ids: [...new Set(unknown)],
      },
    );
  }

  const isAncestor = (ancestor: string, id: string) => {
    for (let at = topics.get(id)?.parentId; at; at = topics.get(at)?.parentId) {
      if (at === ancestor) return true;
    }
    return false;
  };
  const pairs = new Map<string, Suggestion>();
  for (const s of tree.suggestedPrerequisites) {
    if (isAncestor(s.fromTempId, s.toTempId) || isAncestor(s.toTempId, s.fromTempId)) {
      const [from, to] = [topics.get(s.fromTempId)!, topics.get(s.toTempId)!];
      throw rule(
        'PREREQUISITE_ANCESTOR',
        `“${from.node.title}” and “${to.node.title}” are already linked by the tree (one is ` +
          'inside the other). Remove that suggestion.',
        { fromTempId: s.fromTempId, toTempId: s.toTempId },
      );
    }
    const key = `${s.fromTempId}>${s.toTempId}`;
    const before = pairs.get(key);
    if (!before || (before.strength === 'HELPFUL' && s.strength === 'REQUIRED')) pairs.set(key, s);
  }
  return { topics, suggestions: [...pairs.values()] };
}

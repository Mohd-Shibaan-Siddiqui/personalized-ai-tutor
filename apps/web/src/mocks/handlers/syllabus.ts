// Mock syllabus tree and prerequisite graph (docs/api-documentation.md § 7.3). It applies
// the rules the UI shows to students, with the same codes as the real API: duplicate
// siblings, depth ≤ 3, parent/unit in the same subject, no move under an own subtopic,
// prerequisite cycles (with the loop), complete sibling groups for reordering, 404 for
// other students' data. Field validation is left to the real API.
import type {
  AddPrerequisiteRequest,
  CreateTopicRequest,
  CreateUnitRequest,
  Prerequisite,
  ReorderTopicsRequest,
  Syllabus,
  TopicNode,
  UpdatePrerequisiteRequest,
  UpdateTopicRequest,
  UpdateUnitRequest,
} from '@ai-tutor/contracts';
import { http, HttpResponse } from 'msw';
import { db, type MockTopic, type MockUnit, type MockUser, type Owned } from '../db';
import { errorResponse, requireUser } from '../http';

const MAX_DEPTH = 3;

/** apps/api/src/modules/syllabus/titles.ts */
const normalizeTitle = (title: string) =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const rule = (code: string, message: string, details: Record<string, unknown> = {}) =>
  errorResponse(422, 'BUSINESS_RULE', message, { rule: code, ...details });
const notFound = (what: string) => errorResponse(404, 'NOT_FOUND', `${what} not found.`);

function strip<T extends { userId: string }>(row: T) {
  const { userId: _owner, ...rest } = row;
  return rest;
}
const topicDto = (t: MockTopic) => {
  const { userId: _u, normalizedTitle: _n, ...rest } = t;
  return rest;
};

const own = <T extends { id: string; userId: string }>(rows: T[], user: MockUser, id: unknown) =>
  rows.find((row) => row.id === id && row.userId === user.id);

const subjectTopics = (subjectId: string) =>
  db.state.topics.filter((t) => t.subjectId === subjectId);
const sameGroup = (a: MockTopic, b: { parentTopicId: string | null; unitId: string | null }) =>
  a.parentTopicId === b.parentTopicId && (a.parentTopicId !== null || a.unitId === b.unitId);
const nextPosition = (
  subjectId: string,
  group: { parentTopicId: string | null; unitId: string | null },
) =>
  Math.max(
    -1,
    ...subjectTopics(subjectId)
      .filter((t) => sameGroup(t, group))
      .map((t) => t.position),
  ) + 1;

function descendants(id: string): MockTopic[] {
  const found: MockTopic[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const parent = stack.pop();
    for (const child of db.state.topics.filter((t) => t.parentTopicId === parent)) {
      found.push(child);
      stack.push(child.id);
    }
  }
  return found;
}
const height = (id: string): number =>
  Math.max(-1, ...db.state.topics.filter((t) => t.parentTopicId === id).map((c) => height(c.id))) +
  1;

function duplicateSibling(
  subjectId: string,
  parentTopicId: string | null,
  title: string,
  exceptId?: string,
) {
  const normalized = normalizeTitle(title);
  const clash = subjectTopics(subjectId).find(
    (t) =>
      t.id !== exceptId && t.parentTopicId === parentTopicId && t.normalizedTitle === normalized,
  );
  return clash
    ? rule('DUPLICATE_SIBLING_TITLE', `A sibling topic "${clash.title}" already exists.`, {
        existingTopicId: clash.id,
      })
    : undefined;
}

/** Shortest path from → to along "needs" edges (apps/api/.../prerequisites/graph.ts). */
function findPath(userId: string, from: string, to: string): string[] | null {
  if (from === to) return [from];
  const cameFrom = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    for (const edge of db.state.prerequisites) {
      if (
        edge.userId !== userId ||
        edge.topicId !== current ||
        cameFrom.has(edge.prerequisiteTopicId)
      )
        continue;
      cameFrom.set(edge.prerequisiteTopicId, current);
      if (edge.prerequisiteTopicId === to) {
        const path = [to];
        for (let step: string | null = current; step !== null; step = cameFrom.get(step) ?? null)
          path.push(step);
        return path.reverse();
      }
      queue.push(edge.prerequisiteTopicId);
    }
  }
  return null;
}

function buildTree(subjectId: string): Syllabus {
  const topics = [...subjectTopics(subjectId)].sort((a, b) => a.position - b.position);
  const node = (t: MockTopic): TopicNode => {
    const { subjectId: _s, unitId: _u, parentTopicId: _p, ...fields } = topicDto(t);
    return { ...fields, children: topics.filter((c) => c.parentTopicId === t.id).map(node) };
  };
  const top = topics.filter((t) => t.parentTopicId === null);
  return {
    subjectId,
    units: db.state.units
      .filter((u) => u.subjectId === subjectId)
      .sort((a, b) => a.unitNumber - b.unitNumber)
      .map((u) => {
        const { userId: _o, subjectId: _s, ...fields } = u;
        return { ...fields, topics: top.filter((t) => t.unitId === u.id).map(node) };
      }),
    topicsWithoutUnit: top.filter((t) => t.unitId === null).map(node),
  };
}

const unitTaken = () =>
  errorResponse(409, 'CONFLICT', 'This subject already has a unit with that number.', [
    { path: 'unitNumber', message: 'Unit number already used' },
  ]);

export const syllabusHandlers = [
  http.get('*/api/v1/subjects/:id/syllabus', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    if (!own(db.state.subjects, user, params.id)) return notFound('Subject');
    return HttpResponse.json(buildTree(params.id as string));
  }),

  // ── Units ──────────────────────────────────────────────────────────────────
  http.post('*/api/v1/subjects/:id/units', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = own(db.state.subjects, user, params.id);
    if (!subject) return notFound('Subject');
    const body = (await request.json()) as CreateUnitRequest;
    const numbers = db.state.units
      .filter((u) => u.subjectId === subject.id)
      .map((u) => u.unitNumber);
    if (body.unitNumber !== undefined && numbers.includes(body.unitNumber)) return unitTaken();
    const unit: MockUnit = {
      id: crypto.randomUUID(),
      userId: user.id,
      subjectId: subject.id,
      unitNumber: body.unitNumber ?? Math.max(0, ...numbers) + 1,
      title: body.title.trim(),
      description: body.description?.trim() || null,
    };
    db.update((s) => {
      s.units.push(unit);
    });
    return HttpResponse.json(strip(unit), { status: 201 });
  }),

  http.patch('*/api/v1/units/:id', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const unit = own(db.state.units, user, params.id);
    if (!unit) return notFound('Unit');
    const body = (await request.json()) as UpdateUnitRequest;
    if (
      body.unitNumber !== undefined &&
      db.state.units.some(
        (u) =>
          u.subjectId === unit.subjectId && u.id !== unit.id && u.unitNumber === body.unitNumber,
      )
    ) {
      return unitTaken();
    }
    db.update(() => {
      if (body.unitNumber !== undefined) unit.unitNumber = body.unitNumber;
      if (body.title !== undefined) unit.title = body.title.trim();
      if (body.description !== undefined) unit.description = body.description?.trim() || null;
    });
    return HttpResponse.json(strip(unit));
  }),

  http.delete('*/api/v1/units/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const unit = own(db.state.units, user, params.id);
    if (!unit) return notFound('Unit');
    db.update((s) => {
      let position = nextPosition(unit.subjectId, { parentTopicId: null, unitId: null });
      for (const t of s.topics
        .filter((t) => t.parentTopicId === null && t.unitId === unit.id)
        .sort((a, b) => a.position - b.position)) {
        t.position = position++;
      }
      for (const t of s.topics) if (t.unitId === unit.id) t.unitId = null;
      for (const e of s.exams) e.unitIds = e.unitIds.filter((id) => id !== unit.id);
      s.units = s.units.filter((u) => u.id !== unit.id);
    });
    return new HttpResponse(null, { status: 204 });
  }),

  // ── Topics ─────────────────────────────────────────────────────────────────
  http.post('*/api/v1/subjects/:id/topics', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = own(db.state.subjects, user, params.id);
    if (!subject) return notFound('Subject');
    const body = (await request.json()) as CreateTopicRequest;
    const parentTopicId = body.parentTopicId ?? null;
    let depth = 0;
    let unitId = body.unitId ?? null;
    if (parentTopicId) {
      const parent = subjectTopics(subject.id).find((t) => t.id === parentTopicId);
      if (!parent)
        return rule('PARENT_IN_OTHER_SUBJECT', 'The parent topic must be in the same subject.');
      depth = parent.depth + 1;
      unitId = parent.unitId;
      if (depth > MAX_DEPTH) {
        return rule('TOPIC_DEPTH_EXCEEDED', 'Topics can be nested at most 3 levels deep.', {
          maxDepth: MAX_DEPTH,
        });
      }
    } else if (
      unitId &&
      !db.state.units.some((u) => u.id === unitId && u.subjectId === subject.id)
    ) {
      return rule('UNIT_NOT_IN_SUBJECT', 'That unit is not in this subject.', {
        unitIds: [unitId],
      });
    }
    const duplicate = duplicateSibling(subject.id, parentTopicId, body.title);
    if (duplicate) return duplicate;
    const topic: MockTopic = {
      id: crypto.randomUUID(),
      userId: user.id,
      subjectId: subject.id,
      unitId,
      parentTopicId,
      title: body.title.trim(),
      normalizedTitle: normalizeTitle(body.title),
      description: body.description?.trim() || null,
      learningObjectives: body.learningObjectives ?? [],
      position: nextPosition(subject.id, { parentTopicId, unitId }),
      depth,
      estimatedMinutes: body.estimatedMinutes ?? null,
      difficulty: body.difficulty ?? null,
      syllabusWeight: body.syllabusWeight ?? 1,
      source: 'MANUAL',
    };
    db.update((s) => {
      s.topics.push(topic);
    });
    return HttpResponse.json(topicDto(topic), { status: 201 });
  }),

  http.post('*/api/v1/topics/reorder', async ({ request }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const { orderedIds } = (await request.json()) as ReorderTopicsRequest;
    const first = own(db.state.topics, user, orderedIds[0]);
    if (!first) return notFound('Topic');
    const group = subjectTopics(first.subjectId).filter((t) => sameGroup(t, first));
    const unexpected = orderedIds.filter((id) => !group.some((t) => t.id === id));
    const missing = group.filter((t) => !orderedIds.includes(t.id)).map((t) => t.id);
    if (unexpected.length > 0 || missing.length > 0) {
      return rule(
        'NOT_ONE_SIBLING_GROUP',
        'Send every topic of one sibling group, in the new order.',
        {
          unexpected,
          missing,
        },
      );
    }
    db.update(() => {
      orderedIds.forEach((id, position) => {
        group.find((t) => t.id === id)!.position = position;
      });
    });
    return HttpResponse.json({
      items: orderedIds.map((id) => topicDto(group.find((t) => t.id === id)!)),
    });
  }),

  http.patch('*/api/v1/topics/:id', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const topic = own(db.state.topics, user, params.id);
    if (!topic) return notFound('Topic');
    const body = (await request.json()) as UpdateTopicRequest;
    const parentTopicId =
      body.parentTopicId !== undefined ? body.parentTopicId : topic.parentTopicId;
    let depth = 0;
    let unitId = body.unitId !== undefined ? body.unitId : topic.unitId;
    if (parentTopicId) {
      if (parentTopicId === topic.id || descendants(topic.id).some((t) => t.id === parentTopicId)) {
        return rule(
          'PARENT_IS_DESCENDANT',
          "A topic can't be moved under itself or its own subtopic.",
        );
      }
      const parent = subjectTopics(topic.subjectId).find((t) => t.id === parentTopicId);
      if (!parent)
        return rule('PARENT_IN_OTHER_SUBJECT', 'The parent topic must be in the same subject.');
      depth = parent.depth + 1;
      unitId = parent.unitId;
    } else if (
      unitId &&
      !db.state.units.some((u) => u.id === unitId && u.subjectId === topic.subjectId)
    ) {
      return rule('UNIT_NOT_IN_SUBJECT', 'That unit is not in this subject.', {
        unitIds: [unitId],
      });
    }
    if (depth + height(topic.id) > MAX_DEPTH) {
      return rule('TOPIC_DEPTH_EXCEEDED', 'Topics can be nested at most 3 levels deep.', {
        maxDepth: MAX_DEPTH,
      });
    }
    const duplicate = duplicateSibling(
      topic.subjectId,
      parentTopicId,
      body.title ?? topic.title,
      topic.id,
    );
    if (duplicate) return duplicate;
    db.update(() => {
      const moved = !sameGroup(topic, { parentTopicId, unitId });
      for (const below of descendants(topic.id)) {
        below.depth += depth - topic.depth;
        below.unitId = unitId;
      }
      if (moved) topic.position = nextPosition(topic.subjectId, { parentTopicId, unitId });
      topic.parentTopicId = parentTopicId;
      topic.unitId = unitId;
      topic.depth = depth;
      if (body.title !== undefined) {
        topic.title = body.title.trim();
        topic.normalizedTitle = normalizeTitle(body.title);
      }
      if (body.description !== undefined) topic.description = body.description?.trim() || null;
      if (body.learningObjectives !== undefined) topic.learningObjectives = body.learningObjectives;
      if (body.estimatedMinutes !== undefined) topic.estimatedMinutes = body.estimatedMinutes;
      if (body.difficulty !== undefined) topic.difficulty = body.difficulty;
      if (body.syllabusWeight !== undefined) topic.syllabusWeight = body.syllabusWeight;
      if (topic.source === 'EXTRACTED') topic.source = 'EXTRACTED_EDITED';
    });
    return HttpResponse.json(topicDto(topic));
  }),

  http.delete('*/api/v1/topics/:id', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const topic = own(db.state.topics, user, params.id);
    if (!topic) return notFound('Topic');
    const gone = new Set([topic.id, ...descendants(topic.id).map((t) => t.id)]);
    db.update((s) => {
      s.topics = s.topics.filter((t) => !gone.has(t.id));
      s.prerequisites = s.prerequisites.filter(
        (e) => !gone.has(e.topicId) && !gone.has(e.prerequisiteTopicId),
      );
    });
    return new HttpResponse(null, { status: 204 });
  }),

  // ── Prerequisites ──────────────────────────────────────────────────────────
  http.get('*/api/v1/subjects/:id/prerequisite-graph', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const subject = own(db.state.subjects, user, params.id);
    if (!subject) return notFound('Subject');
    const inside = subjectTopics(subject.id).sort(
      (a, b) => a.depth - b.depth || a.position - b.position,
    );
    const ids = new Set(inside.map((t) => t.id));
    const edges = db.state.prerequisites.filter(
      (e) => e.userId === user.id && (ids.has(e.topicId) || ids.has(e.prerequisiteTopicId)),
    );
    const outsideIds = new Set(
      edges.flatMap((e) => [e.topicId, e.prerequisiteTopicId]).filter((id) => !ids.has(id)),
    );
    const node = (t: MockTopic, external: boolean) => ({
      id: t.id,
      title: t.title,
      subjectId: t.subjectId,
      subjectName: db.state.subjects.find((s) => s.id === t.subjectId)?.name ?? '',
      unitId: t.unitId,
      parentTopicId: t.parentTopicId,
      depth: t.depth,
      external,
    });
    return HttpResponse.json({
      subjectId: subject.id,
      nodes: [
        ...inside.map((t) => node(t, false)),
        ...db.state.topics.filter((t) => outsideIds.has(t.id)).map((t) => node(t, true)),
      ],
      edges: edges.map(strip),
    });
  }),

  http.post('*/api/v1/topics/:id/prerequisites', async ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const topic = own(db.state.topics, user, params.id);
    if (!topic) return notFound('Topic');
    const body = (await request.json()) as AddPrerequisiteRequest;
    const prerequisite = own(db.state.topics, user, body.prerequisiteTopicId);
    if (!prerequisite) return notFound('Prerequisite topic');
    if (
      topic.id !== prerequisite.id &&
      (descendants(topic.id).some((t) => t.id === prerequisite.id) ||
        descendants(prerequisite.id).some((t) => t.id === topic.id))
    ) {
      return rule(
        'PREREQUISITE_ANCESTOR',
        'A topic and its own subtopic are already linked by the tree.',
      );
    }
    if (
      db.state.prerequisites.some(
        (e) => e.topicId === topic.id && e.prerequisiteTopicId === prerequisite.id,
      )
    ) {
      return errorResponse(409, 'CONFLICT', 'This prerequisite link already exists.');
    }
    const back = findPath(user.id, prerequisite.id, topic.id);
    if (back) {
      const path = [topic.id, ...back].map((id) => ({
        id,
        title: db.state.topics.find((t) => t.id === id)?.title ?? '',
      }));
      return rule(
        'PREREQUISITE_CYCLE',
        `That would make a loop: ${path.map((p) => p.title).join(' → ')}.`,
        {
          path,
        },
      );
    }
    const edge: Owned<Prerequisite> = {
      userId: user.id,
      topicId: topic.id,
      prerequisiteTopicId: prerequisite.id,
      strength: body.strength ?? 'REQUIRED',
      source: 'USER',
      createdAt: new Date().toISOString(),
    };
    db.update((s) => {
      s.prerequisites.push(edge);
    });
    return HttpResponse.json(strip(edge), { status: 201 });
  }),

  http.patch(
    '*/api/v1/topics/:id/prerequisites/:prerequisiteTopicId',
    async ({ request, params }) => {
      const user = requireUser(request);
      if (user instanceof Response) return user;
      const edge = db.state.prerequisites.find(
        (e) =>
          e.userId === user.id &&
          e.topicId === params.id &&
          e.prerequisiteTopicId === params.prerequisiteTopicId,
      );
      if (!edge) return notFound('Prerequisite link');
      const body = (await request.json()) as UpdatePrerequisiteRequest;
      db.update(() => {
        if (body.strength) edge.strength = body.strength;
        if (body.confirmed && edge.source === 'AI_SUGGESTED') edge.source = 'AI_CONFIRMED';
      });
      return HttpResponse.json(strip(edge));
    },
  ),

  http.delete('*/api/v1/topics/:id/prerequisites/:prerequisiteTopicId', ({ request, params }) => {
    const user = requireUser(request);
    if (user instanceof Response) return user;
    const before = db.state.prerequisites.length;
    db.update((s) => {
      s.prerequisites = s.prerequisites.filter(
        (e) =>
          !(
            e.userId === user.id &&
            e.topicId === params.id &&
            e.prerequisiteTopicId === params.prerequisiteTopicId
          ),
      );
    });
    return db.state.prerequisites.length < before
      ? new HttpResponse(null, { status: 204 })
      : notFound('Prerequisite link');
  }),
];

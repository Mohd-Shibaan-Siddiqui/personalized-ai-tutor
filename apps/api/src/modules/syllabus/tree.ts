// Pure helpers over ONE subject's topics, loaded with a single query. A subject has tens
// to a few hundred topics, so working on the flat list in memory is simpler than
// recursive SQL and needs no extra round trips.
import type { SyllabusUnit, Topic } from '../../generated/prisma/client.js';
import type {
  SyllabusResponse,
  TopicNode,
  TopicResponse,
  UnitResponse,
} from './syllabus.schemas.js';

/** Siblings in display order: position, then age (stable when positions tie). */
export function bySiblingOrder(a: Topic, b: Topic): number {
  return (
    a.position - b.position ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : 1)
  );
}

/** parentTopicId (null = top level) → children in display order. */
export function childrenByParent(topics: Topic[]): Map<string | null, Topic[]> {
  const map = new Map<string | null, Topic[]>();
  for (const topic of topics) {
    const list = map.get(topic.parentTopicId);
    if (list) list.push(topic);
    else map.set(topic.parentTopicId, [topic]);
  }
  for (const list of map.values()) list.sort(bySiblingOrder);
  return map;
}

/** IDs of every topic below `id` (not including it). */
export function descendantIds(topics: Topic[], id: string): Set<string> {
  const children = childrenByParent(topics);
  const found = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    for (const child of children.get(stack.pop()!) ?? []) {
      found.add(child.id);
      stack.push(child.id);
    }
  }
  return found;
}

/** Levels below `id`: 0 for a topic without subtopics. */
export function subtreeHeight(topics: Topic[], id: string): number {
  const children = childrenByParent(topics);
  const height = (topicId: string): number =>
    Math.max(-1, ...(children.get(topicId) ?? []).map((child) => height(child.id))) + 1;
  return height(id);
}

export function toTopicDto(topic: Topic): TopicResponse {
  return {
    id: topic.id,
    subjectId: topic.subjectId,
    unitId: topic.unitId,
    parentTopicId: topic.parentTopicId,
    title: topic.title,
    description: topic.description,
    learningObjectives: topic.learningObjectives,
    position: topic.position,
    depth: topic.depth,
    estimatedMinutes: topic.estimatedMinutes,
    difficulty: topic.difficulty,
    syllabusWeight: topic.syllabusWeight.toNumber(),
    source: topic.source,
  };
}

export function toUnitDto(unit: SyllabusUnit): UnitResponse {
  return {
    id: unit.id,
    subjectId: unit.subjectId,
    unitNumber: unit.unitNumber,
    title: unit.title,
    description: unit.description,
  };
}

/**
 * The syllabus tree: units in number order, each with its top-level topics and their
 * subtopics; top-level topics without a unit go to `topicsWithoutUnit`.
 */
export function buildSyllabus(
  subjectId: string,
  units: SyllabusUnit[],
  topics: Topic[],
): SyllabusResponse {
  const children = childrenByParent(topics);
  const node = (topic: Topic): TopicNode => {
    const { subjectId: _s, unitId: _u, parentTopicId: _p, ...fields } = toTopicDto(topic);
    return { ...fields, children: (children.get(topic.id) ?? []).map(node) };
  };
  const topLevel = children.get(null) ?? [];
  return {
    subjectId,
    units: [...units]
      .sort((a, b) => a.unitNumber - b.unitNumber)
      .map((unit) => {
        const { subjectId: _s, ...fields } = toUnitDto(unit);
        return { ...fields, topics: topLevel.filter((t) => t.unitId === unit.id).map(node) };
      }),
    topicsWithoutUnit: topLevel.filter((t) => t.unitId === null).map(node),
  };
}

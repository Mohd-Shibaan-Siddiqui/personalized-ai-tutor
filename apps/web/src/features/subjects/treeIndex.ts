// Where every topic sits in the syllabus tree, looked up by ID. The tree editor's
// buttons need a topic's siblings (move up/down, indent), its parent and the parent's
// siblings (outdent), and its unit; the API's nested tree doesn't give those directly.
import type { Syllabus, TopicNode } from '@ai-tutor/contracts';

export const MAX_TOPIC_DEPTH = 3; // same limit as the API and the database CHECK

export type Placement = {
  node: TopicNode;
  parentId: string | null;
  /** The topic's sibling group, in order (includes the topic itself). */
  siblings: TopicNode[];
  unitId: string | null;
};

/** The Map's order is the syllabus order (depth-first: a topic, then its subtopics). */
export function indexTree(syllabus: Syllabus): Map<string, Placement> {
  const index = new Map<string, Placement>();
  const walk = (group: TopicNode[], parentId: string | null, unitId: string | null) => {
    for (const node of group) {
      index.set(node.id, { node, parentId, siblings: group, unitId });
      walk(node.children, node.id, unitId);
    }
  };
  for (const unit of syllabus.units) walk(unit.topics, null, unit.id);
  walk(syllabus.topicsWithoutUnit, null, null);
  return index;
}

/** Levels below the topic: 0 for a leaf (same meaning as the API's subtreeHeight). */
export function subtreeHeight(node: TopicNode): number {
  return node.children.length === 0 ? 0 : 1 + Math.max(...node.children.map(subtreeHeight));
}

export function countDescendants(node: TopicNode): number {
  return node.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}

/** The sibling IDs with the topic at `index` swapped with its neighbour (-1 up, +1 down). */
export function swapped(siblings: TopicNode[], index: number, direction: -1 | 1): string[] {
  const ids = siblings.map((s) => s.id);
  const other = index + direction;
  [ids[index], ids[other]] = [ids[other]!, ids[index]!];
  return ids;
}

/** The sibling IDs with `id` moved to just after `afterId` (used after an outdent). */
export function placedAfter(ids: string[], id: string, afterId: string): string[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(rest.indexOf(afterId) + 1, 0, id);
  return rest;
}

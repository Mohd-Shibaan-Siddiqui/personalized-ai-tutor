// The prerequisite graph's one algorithm: is there already a path from one topic to
// another? (docs/api-documentation.md § 7.3, PREREQUISITE_CYCLE)
//
// An edge "A needs B" points A → B. Adding A → B creates a cycle exactly when B can
// already reach A (B needs … needs A): then A would, indirectly, need itself, and no study
// order could satisfy it. A database constraint can't follow a path, so code checks.

export type Edge = { topicId: string; prerequisiteTopicId: string };

/**
 * The shortest path `from` → … → `to` following "needs" edges, as topic IDs including
 * both ends, or null if `to` is unreachable. Breadth-first search: each topic is visited
 * once, so it's linear in the number of edges, and the first path found is a shortest one
 * (the clearest one to show the student).
 */
export function findPath(edges: Iterable<Edge>, from: string, to: string): string[] | null {
  if (from === to) return [from];
  const needs = new Map<string, string[]>();
  for (const { topicId, prerequisiteTopicId } of edges) {
    const list = needs.get(topicId);
    if (list) list.push(prerequisiteTopicId);
    else needs.set(topicId, [prerequisiteTopicId]);
  }
  // cameFrom doubles as the "visited" set and lets us rebuild the path at the end.
  const cameFrom = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]!;
    for (const next of needs.get(current) ?? []) {
      if (cameFrom.has(next)) continue;
      cameFrom.set(next, current);
      if (next === to) {
        const path = [to];
        for (let step = current; step !== null; step = cameFrom.get(step)!) path.push(step);
        return path.reverse();
      }
      queue.push(next);
    }
  }
  return null;
}

/**
 * The cycle that adding `topicId` → `prerequisiteTopicId` would close, written as the
 * student reads it: [A, B, …, A] ("A needs B needs … needs A"). Null if the edge is safe.
 */
export function cycleIfAdded(
  edges: Iterable<Edge>,
  topicId: string,
  prerequisiteTopicId: string,
): string[] | null {
  const back = findPath(edges, prerequisiteTopicId, topicId);
  return back ? [topicId, ...back] : null;
}

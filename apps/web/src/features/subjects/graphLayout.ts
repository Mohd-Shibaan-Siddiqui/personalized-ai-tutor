// Positions for the read-only prerequisite graph (phase-2-plan P2-6): "longest-path
// layering". A topic's column = the length of the longest chain of prerequisites leading
// to it, so every arrow points to the right, from what you learn first to what builds
// on it:
//
//     column 0          column 1            column 2
//     Sets ───────────► Relations ────────► Normalization
//                       Keys ─────────────►
//
// Within a column, topics keep the order they were given in (the syllabus order), so the
// picture is stable between visits. No layout library is needed for a DAG this small.
// The server refuses cycles, but the code still terminates if one ever got through.

export type LayoutEdge = { from: string; to: string }; // from = prerequisite, to = topic

export const COLUMN_WIDTH = 260;
export const ROW_HEIGHT = 72;

/** Column per node: 0 for no prerequisites, else 1 + the deepest prerequisite's column. */
export function layerOf(nodeIds: string[], edges: LayoutEdge[]): Map<string, number> {
  const known = new Set(nodeIds);
  const prerequisitesOf = new Map<string, string[]>();
  for (const { from, to } of edges) {
    if (!known.has(from) || !known.has(to)) continue;
    prerequisitesOf.set(to, [...(prerequisitesOf.get(to) ?? []), from]);
  }

  const layer = new Map<string, number>();
  const visiting = new Set<string>(); // on the current path: guards against a cycle
  const visit = (id: string): number => {
    const done = layer.get(id);
    if (done !== undefined) return done;
    if (visiting.has(id)) return 0; // a cycle: break it here instead of looping forever
    visiting.add(id);
    const below = (prerequisitesOf.get(id) ?? []).map(visit);
    visiting.delete(id);
    const value = below.length === 0 ? 0 : Math.max(...below) + 1;
    layer.set(id, value);
    return value;
  };
  nodeIds.forEach(visit);
  return layer;
}

/** x/y for every node: columns by layer, rows in the given order within a column. */
export function layout(
  nodeIds: string[],
  edges: LayoutEdge[],
): Map<string, { x: number; y: number }> {
  const layers = layerOf(nodeIds, edges);
  const rowsUsed = new Map<number, number>();
  const positions = new Map<string, { x: number; y: number }>();
  for (const id of nodeIds) {
    const column = layers.get(id) ?? 0;
    const row = rowsUsed.get(column) ?? 0;
    rowsUsed.set(column, row + 1);
    positions.set(id, { x: column * COLUMN_WIDTH, y: row * ROW_HEIGHT });
  }
  return positions;
}

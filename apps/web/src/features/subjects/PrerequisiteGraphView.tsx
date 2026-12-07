// The read-only prerequisite graph (phase-2-plan § 8): arrows go from what to learn
// first to what builds on it. Solid = confirmed (by you, or a suggestion you accepted);
// dashed = suggested by the AI and not confirmed yet. Topics of other subjects are grey.
// Positions come from our own layered layout (graphLayout.ts), not from the browser.
// The same links are listed as text below the picture, for keyboard and screen readers.
import type { PrerequisiteGraph } from '@ai-tutor/contracts';
import {
  Background,
  Controls,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo } from 'react';
import { Button } from '../../components/ui/Button';
import { STRENGTH_LABEL } from '../academics/labels';
import { layout } from './graphLayout';

type Props = {
  graph: PrerequisiteGraph;
  /** Topic IDs in syllabus order: the row order inside each column. */
  order: string[];
  onSelect: (topicId: string) => void;
};

export function PrerequisiteGraphView({ graph, order, onSelect }: Props) {
  const { nodes, edges } = useMemo(() => {
    const rank = new Map(order.map((id, i) => [id, i]));
    const ids = graph.nodes
      .map((n) => n.id)
      .sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity));
    const positions = layout(
      ids,
      graph.edges.map((e) => ({ from: e.prerequisiteTopicId, to: e.topicId })),
    );
    const nodes: Node[] = graph.nodes.map((n) => ({
      id: n.id,
      position: positions.get(n.id) ?? { x: 0, y: 0 },
      data: { label: n.external ? `${n.title} (${n.subjectName})` : n.title },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      style: n.external
        ? { borderStyle: 'dashed', color: '#475569', background: '#F8FAFC', width: 200 }
        : { width: 200 },
    }));
    const edges: Edge[] = graph.edges.map((e) => {
      const suggested = e.source === 'AI_SUGGESTED';
      return {
        id: `${e.prerequisiteTopicId}->${e.topicId}`,
        source: e.prerequisiteTopicId,
        target: e.topicId,
        markerEnd: { type: MarkerType.ArrowClosed },
        style: {
          strokeDasharray: suggested ? '6 4' : undefined,
          strokeWidth: e.strength === 'REQUIRED' ? 2 : 1,
        },
      };
    });
    return { nodes, edges };
  }, [graph, order]);

  if (graph.nodes.length === 0) {
    return <p className="text-sm text-slate-600">No topics yet. Add them in the Topics tab.</p>;
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        Arrows point from what to learn first to what builds on it. Solid: confirmed; dashed:
        suggested, not confirmed yet; thick: required, thin: helpful. Click a topic to find it in
        the tree.
      </p>
      <div
        className="h-[28rem] rounded-md border border-slate-200 bg-white"
        role="group"
        aria-label="Prerequisite graph (the same links are listed below)"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          onNodeClick={(_event, node) => {
            const target = graph.nodes.find((n) => n.id === node.id);
            if (target && !target.external) onSelect(node.id);
          }}
          fitView
          minZoom={0.2}
        >
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <PrerequisiteList graph={graph} order={order} onSelect={onSelect} />
    </div>
  );
}

function PrerequisiteList({ graph, order, onSelect }: Props) {
  const titles = new Map(
    graph.nodes.map((n) => [n.id, n.external ? `${n.title} (${n.subjectName})` : n.title]),
  );
  const topics = order.filter((id) => graph.edges.some((e) => e.topicId === id));

  return (
    <section aria-labelledby="prereq-list-heading" className="space-y-2">
      <h3 id="prereq-list-heading" className="font-semibold">
        Prerequisites as a list
      </h3>
      {topics.length === 0 ? (
        <p className="text-sm text-slate-600">
          No prerequisites yet. Open a topic&apos;s Details in the Topics tab to add what should be
          learned first.
        </p>
      ) : (
        <ul className="space-y-2 text-sm">
          {topics.map((id) => (
            <li key={id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1">
                <span className="font-medium">{titles.get(id)}</span> needs:{' '}
                {graph.edges
                  .filter((e) => e.topicId === id)
                  .map(
                    (e) =>
                      `${titles.get(e.prerequisiteTopicId) ?? 'Unknown topic'} (${STRENGTH_LABEL[
                        e.strength
                      ].toLowerCase()}${e.source === 'AI_SUGGESTED' ? ', suggested' : ''})`,
                  )
                  .join(', ')}
              </span>
              <Button
                variant="ghost"
                className="px-2 py-1 text-xs"
                aria-label={`Show ${titles.get(id)} in the tree`}
                onClick={() => onSelect(id)}
              >
                Show in tree
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

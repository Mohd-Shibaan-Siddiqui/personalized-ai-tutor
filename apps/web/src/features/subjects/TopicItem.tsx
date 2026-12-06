// One topic in the tree editor, with its buttons, and its subtopics below it.
// Each button is one API call (moves) or two (outdent: move, then place it right after
// its old parent). Buttons that would break a rule are disabled; the API still checks.
import type { TopicNode } from '@ai-tutor/contracts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { ConfirmButton } from '../../components/ui/ConfirmButton';
import { TOPIC_SOURCE_LABEL } from '../academics/labels';
import { InlineTextForm } from './InlineTextForm';
import { TopicDetails } from './TopicDetails';
import { useTree } from './treeContext';
import {
  countDescendants,
  MAX_TOPIC_DEPTH,
  placedAfter,
  subtreeHeight,
  swapped,
} from './treeIndex';

const small = 'px-2 py-1 text-xs';

export function TopicList({ topics, label }: { topics: TopicNode[]; label: string }) {
  if (topics.length === 0) return null;
  return (
    <ul aria-label={label} className="space-y-1">
      {topics.map((topic) => (
        <TopicItem key={topic.id} topic={topic} />
      ))}
    </ul>
  );
}

function TopicItem({ topic }: { topic: TopicNode }) {
  const { index, actions, run, highlightedId } = useTree();
  const [mode, setMode] = useState<'view' | 'rename' | 'addChild' | 'details'>('view');
  const row = useRef<HTMLDivElement>(null);
  const highlighted = highlightedId === topic.id;

  useEffect(() => {
    if (highlighted) {
      row.current?.scrollIntoView?.({ block: 'center' });
      row.current?.focus();
    }
  }, [highlighted]);

  const placement = index.get(topic.id);
  if (!placement) return null;
  const { siblings, parentId } = placement;
  const position = siblings.findIndex((s) => s.id === topic.id);
  const previous = siblings[position - 1];
  const parent = parentId ? index.get(parentId) : undefined;
  const height = subtreeHeight(topic);
  const canIndent = previous !== undefined && previous.depth + 1 + height <= MAX_TOPIC_DEPTH;
  const subtopics = countDescendants(topic);
  const t = topic.title;

  const reorder = (direction: -1 | 1) =>
    run(() => actions.reorder.mutateAsync(swapped(siblings, position, direction)));
  const indent = () =>
    previous &&
    run(() =>
      actions.updateTopic.mutateAsync({ id: topic.id, body: { parentTopicId: previous.id } }),
    );
  const outdent = () =>
    parent &&
    run(async () => {
      await actions.updateTopic.mutateAsync({
        id: topic.id,
        body: { parentTopicId: parent.parentId },
      });
      const group = parent.siblings.map((s) => s.id);
      await actions.reorder.mutateAsync(placedAfter(group, topic.id, parent.node.id));
    });

  return (
    <li>
      <div
        ref={row}
        tabIndex={-1}
        data-highlighted={highlighted || undefined}
        className={`flex flex-wrap items-center gap-1 rounded-md px-2 py-1 outline-none ${
          highlighted ? 'bg-amber-50 ring-2 ring-amber-400' : 'hover:bg-slate-50'
        }`}
      >
        {mode === 'rename' ? (
          <div className="flex-1">
            <InlineTextForm
              label={`New name for ${t}`}
              initial={t}
              submitLabel="Save"
              autoFocus
              onCancel={() => setMode('view')}
              onSubmit={async (title) => {
                const ok = await run(() =>
                  actions.updateTopic.mutateAsync({ id: topic.id, body: { title } }),
                );
                if (ok) setMode('view');
                return ok;
              }}
            />
          </div>
        ) : (
          <span className="flex-1 text-sm">
            {t}
            {topic.source !== 'MANUAL' && (
              <span className="ml-2 text-xs text-slate-500">
                ({TOPIC_SOURCE_LABEL[topic.source]})
              </span>
            )}
          </span>
        )}
        <Button
          variant="ghost"
          className={small}
          aria-label={`Move ${t} up`}
          disabled={position === 0}
          onClick={() => void reorder(-1)}
        >
          ↑
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Move ${t} down`}
          disabled={position === siblings.length - 1}
          onClick={() => void reorder(1)}
        >
          ↓
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Make ${t} a subtopic of the topic above`}
          title="Indent"
          disabled={!canIndent}
          onClick={() => void indent()}
        >
          →
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Move ${t} out one level`}
          title="Outdent"
          disabled={!parent}
          onClick={() => void outdent()}
        >
          ←
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Add a subtopic to ${t}`}
          disabled={topic.depth >= MAX_TOPIC_DEPTH}
          onClick={() => setMode('addChild')}
        >
          + Sub
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Rename ${t}`}
          onClick={() => setMode('rename')}
        >
          Rename
        </Button>
        <Button
          variant="ghost"
          className={small}
          aria-label={`Details of ${t}`}
          aria-expanded={mode === 'details'}
          onClick={() => setMode(mode === 'details' ? 'view' : 'details')}
        >
          Details
        </Button>
        <ConfirmButton
          small
          label={`Delete ${t}`}
          question={subtopics > 0 ? `Delete ${t} and its ${subtopics} subtopics?` : `Delete ${t}?`}
          onConfirm={() => run(() => actions.deleteTopic.mutateAsync(topic.id))}
        >
          Delete
        </ConfirmButton>
      </div>

      {mode === 'details' && <TopicDetails topic={topic} onClose={() => setMode('view')} />}
      {mode === 'addChild' && (
        <div className="ml-6 py-1">
          <InlineTextForm
            label={`Subtopic of ${t}`}
            submitLabel="Add"
            autoFocus
            onCancel={() => setMode('view')}
            onSubmit={async (title) => {
              const ok = await run(() =>
                actions.createTopic.mutateAsync({ title, parentTopicId: topic.id }),
              );
              if (ok) setMode('view');
              return ok;
            }}
          />
        </div>
      )}
      {topic.children.length > 0 && (
        <div className="ml-6 border-l border-slate-200 pl-2">
          <TopicList topics={topic.children} label={`Subtopics of ${t}`} />
        </div>
      )}
    </li>
  );
}

// A topic's details (objectives, minutes, difficulty, unit) and its prerequisites.
// Limits match the API (syllabus.schemas.ts).
import type { PrereqStrength, TopicNode } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { SelectField, TextAreaField, TextField } from '../../components/ui/FormField';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { showServerErrors } from '../../lib/forms';
import { usePrerequisiteActions, usePrerequisiteGraph } from '../academics/api';
import { PREREQ_SOURCE_LABEL, STRENGTH_LABEL } from '../academics/labels';
import { useTree } from './treeContext';

const schema = z.object({
  description: z.string().max(2000, 'At most 2000 characters'),
  objectives: z
    .string()
    .refine((v) => lines(v).length <= 20, 'At most 20 objectives')
    .refine(
      (v) => lines(v).every((l) => l.length <= 300),
      'Each objective: at most 300 characters',
    ),
  estimatedMinutes: z
    .string()
    .refine(
      (v) => v.trim() === '' || (/^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= 1000),
      'Whole minutes, 1 to 1000',
    ),
  difficulty: z.string(),
  unitId: z.string(),
});
type Values = z.infer<typeof schema>;

function lines(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

export function TopicDetails({ topic, onClose }: { topic: TopicNode; onClose: () => void }) {
  const { actions, units, index, draft } = useTree();
  const topLevel = index.get(topic.id)?.parentId === null;
  const currentUnit = index.get(topic.id)?.unitId ?? '';
  const id = `topic-${topic.id}`;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      description: topic.description ?? '',
      objectives: topic.learningObjectives.join('\n'),
      estimatedMinutes: topic.estimatedMinutes?.toString() ?? '',
      difficulty: topic.difficulty?.toString() ?? '',
      unitId: currentUnit,
    },
  });

  const save = handleSubmit(async (v) => {
    try {
      await actions.updateTopic.mutateAsync({
        id: topic.id,
        body: {
          description: v.description.trim() || null,
          learningObjectives: lines(v.objectives),
          estimatedMinutes: v.estimatedMinutes.trim() ? Number(v.estimatedMinutes) : null,
          difficulty: v.difficulty ? Number(v.difficulty) : null,
          // Only top-level topics choose a unit; subtopics follow their parent.
          ...(topLevel && v.unitId !== currentUnit ? { unitId: v.unitId || null } : {}),
        },
      });
      onClose();
    } catch (error) {
      showServerErrors(error, setError, [
        'description',
        'estimatedMinutes',
        'difficulty',
        'unitId',
      ]);
    }
  });

  return (
    <div className="my-2 ml-6 space-y-5 rounded-md border border-slate-200 bg-slate-50 p-4">
      <form
        onSubmit={save}
        noValidate
        aria-label={`Details of ${topic.title}`}
        className="space-y-3"
      >
        {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
        <TextAreaField
          id={`${id}-description`}
          label="Description (optional)"
          rows={2}
          error={errors.description?.message}
          {...register('description')}
        />
        <TextAreaField
          id={`${id}-objectives`}
          label="Learning objectives"
          hint="One per line, e.g. “Decompose a relation into 3NF”"
          rows={3}
          error={errors.objectives?.message}
          {...register('objectives')}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField
            id={`${id}-minutes`}
            label="Study time (minutes)"
            inputMode="numeric"
            error={errors.estimatedMinutes?.message}
            {...register('estimatedMinutes')}
          />
          <SelectField id={`${id}-difficulty`} label="Difficulty" {...register('difficulty')}>
            <option value="">Not set</option>
            {[1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? '(easiest)' : d === 5 ? '(hardest)' : ''}
              </option>
            ))}
          </SelectField>
          {topLevel && (
            <SelectField id={`${id}-unit`} label="Unit" {...register('unitId')}>
              <option value="">No unit</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  Unit {u.unitNumber}: {u.title}
                </option>
              ))}
            </SelectField>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Save details
          </Button>
        </div>
      </form>
      {/* While reviewing a draft, suggested prerequisites are reviewed in their own list. */}
      {!draft && <PrerequisitesEditor topic={topic} />}
    </div>
  );
}

/**
 * What the student should know before this topic. Topics of this subject can be chosen
 * here; the API also accepts topics of the student's other subjects (shown with the
 * subject's name when such links exist). A link that would make a loop is refused by
 * the API with the loop spelled out ("A → B → A").
 */
function PrerequisitesEditor({ topic }: { topic: TopicNode }) {
  const { subjectId, index } = useTree();
  const graph = usePrerequisiteGraph(subjectId);
  const actions = usePrerequisiteActions(subjectId);
  const [choice, setChoice] = useState('');
  const [strength, setStrength] = useState<PrereqStrength>('REQUIRED');
  const [error, setError] = useState<string | null>(null);
  const id = `prereq-${topic.id}`;

  if (graph.isPending) return <Spinner label="Loading prerequisites…" />;
  if (graph.isError) return <Alert>{errorMessage(graph.error)}</Alert>;

  const nodes = new Map(graph.data.nodes.map((n) => [n.id, n]));
  const links = graph.data.edges.filter((e) => e.topicId === topic.id);
  const linked = new Set(links.map((l) => l.prerequisiteTopicId));
  // In syllabus order (the tree index is built depth-first), indented by depth.
  const options = [...index.values()]
    .map((p) => p.node)
    .filter((n) => n.id !== topic.id && !linked.has(n.id));

  async function attempt(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-3">
      <h3 id={`${id}-heading`} className="text-sm font-semibold">
        Learn first (prerequisites)
      </h3>
      {error && <Alert>{error}</Alert>}
      {links.length === 0 ? (
        <p className="text-sm text-slate-600">None yet.</p>
      ) : (
        <ul aria-label={`Prerequisites of ${topic.title}`} className="space-y-1">
          {links.map((link) => {
            const node = nodes.get(link.prerequisiteTopicId);
            const name = node?.title ?? 'Unknown topic';
            const body = { topicId: topic.id, prerequisiteTopicId: link.prerequisiteTopicId };
            return (
              <li
                key={link.prerequisiteTopicId}
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <span className="flex-1">
                  {name}
                  {node?.external && <span className="text-slate-500"> ({node.subjectName})</span>}
                  <span className="ml-2 text-xs text-slate-500">
                    {PREREQ_SOURCE_LABEL[link.source]}
                  </span>
                </span>
                <select
                  aria-label={`How much ${topic.title} needs ${name}`}
                  value={link.strength}
                  onChange={(e) =>
                    void attempt(() =>
                      actions.update.mutateAsync({
                        ...body,
                        body: { strength: e.target.value as PrereqStrength },
                      }),
                    )
                  }
                  className="rounded-md border border-slate-300 px-2 py-1 text-xs"
                >
                  {(['REQUIRED', 'HELPFUL'] as const).map((s) => (
                    <option key={s} value={s}>
                      {STRENGTH_LABEL[s]}
                    </option>
                  ))}
                </select>
                {link.source === 'AI_SUGGESTED' && (
                  <Button
                    variant="secondary"
                    className="px-2 py-1 text-xs"
                    aria-label={`Confirm ${name} as a prerequisite`}
                    onClick={() =>
                      void attempt(() =>
                        actions.update.mutateAsync({ ...body, body: { confirmed: true } }),
                      )
                    }
                  >
                    Confirm
                  </Button>
                )}
                <Button
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  aria-label={`Remove ${name} as a prerequisite`}
                  onClick={() => void attempt(() => actions.remove.mutateAsync(body))}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {options.length > 0 && (
        <form
          aria-label={`Add a prerequisite to ${topic.title}`}
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!choice) return;
            const ok = await attempt(() =>
              actions.add.mutateAsync({
                topicId: topic.id,
                body: { prerequisiteTopicId: choice, strength },
              }),
            );
            if (ok) setChoice('');
          }}
        >
          <SelectField
            id={`${id}-topic`}
            label="Topic to learn first"
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
          >
            <option value="">Choose a topic…</option>
            {options.map((n) => (
              <option key={n.id} value={n.id}>
                {'\u00A0\u00A0'.repeat(n.depth)}
                {n.title}
              </option>
            ))}
          </SelectField>
          <SelectField
            id={`${id}-strength`}
            label="Needed?"
            value={strength}
            onChange={(e) => setStrength(e.target.value as PrereqStrength)}
          >
            <option value="REQUIRED">Required</option>
            <option value="HELPFUL">Helpful</option>
          </SelectField>
          <Button
            type="submit"
            variant="secondary"
            disabled={!choice}
            loading={actions.add.isPending}
          >
            Add prerequisite
          </Button>
        </form>
      )}
    </section>
  );
}

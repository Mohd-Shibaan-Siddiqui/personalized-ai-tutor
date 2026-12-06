// The syllabus tree editor (phase-2-plan § 8): units, each with its topics and subtopics.
// On a saved syllabus (TopicTree) every change is saved immediately through the API and
// the tree is then reloaded from the server (query invalidation), so what you see is
// always what is stored. The syllabus review uses the same editor (TreeEditor) on a
// draft, with actions that change a local copy (draftTree.ts).
import type { Syllabus, SyllabusUnit } from '@ai-tutor/contracts';
import { useCallback, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ConfirmButton } from '../../components/ui/ConfirmButton';
import { errorMessage } from '../../lib/errors';
import { useSyllabusActions } from '../academics/api';
import { InlineTextForm } from './InlineTextForm';
import { TopicList } from './TopicItem';
import { TreeContext, useTree, type TreeActions, type TreeContextValue } from './treeContext';
import { indexTree } from './treeIndex';

type Props = { subjectId: string; syllabus: Syllabus; highlightedId: string | null };

/** The editor on the saved syllabus: each action is an API call. */
export function TopicTree(props: Props) {
  const actions = useSyllabusActions(props.subjectId);
  return <TreeEditor {...props} actions={actions} draft={false} />;
}

export function TreeEditor({
  subjectId,
  syllabus,
  highlightedId,
  actions,
  draft,
}: Props & { actions: TreeActions; draft: boolean }) {
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    }
  }, []);

  const value: TreeContextValue = useMemo(
    () => ({
      subjectId,
      syllabus,
      units: syllabus.units,
      index: indexTree(syllabus),
      actions,
      draft,
      run,
      highlightedId,
    }),
    [subjectId, syllabus, actions, draft, run, highlightedId],
  );

  const empty = syllabus.units.length === 0 && syllabus.topicsWithoutUnit.length === 0;

  return (
    <TreeContext value={value}>
      <div className="space-y-6">
        {error && (
          <div className="sticky top-0 z-10">
            <Alert>{error}</Alert>
          </div>
        )}
        {empty && (
          <p className="text-sm text-slate-600">
            {draft
              ? 'No topics were found. Add the units and topics yourself below.'
              : 'No topics yet. Upload your syllabus above to fill this in, or add the units of your syllabus, then the topics in each.'}
          </p>
        )}
        {syllabus.units.map((unit) => (
          <UnitSection key={unit.id} unit={unit} />
        ))}
        {(syllabus.topicsWithoutUnit.length > 0 || syllabus.units.length === 0) && (
          <UngroupedSection />
        )}
        <AddUnit />
      </div>
    </TreeContext>
  );
}

function UnitSection({ unit }: { unit: SyllabusUnit }) {
  const { actions, run } = useTree();
  const [renaming, setRenaming] = useState(false);
  const name = `Unit ${unit.unitNumber}: ${unit.title}`;

  return (
    <section aria-label={name} className="space-y-2 rounded-md border border-slate-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        {renaming ? (
          <div className="flex-1">
            <InlineTextForm
              label={`New title for unit ${unit.unitNumber}`}
              initial={unit.title}
              submitLabel="Save"
              autoFocus
              onCancel={() => setRenaming(false)}
              onSubmit={async (title) => {
                const ok = await run(() =>
                  actions.updateUnit.mutateAsync({ id: unit.id, body: { title } }),
                );
                if (ok) setRenaming(false);
                return ok;
              }}
            />
          </div>
        ) : (
          <h3 className="flex-1 font-semibold">{name}</h3>
        )}
        <Button
          variant="ghost"
          className="px-2 py-1 text-xs"
          aria-label={`Rename unit ${unit.unitNumber}`}
          onClick={() => setRenaming(true)}
        >
          Rename
        </Button>
        <ConfirmButton
          small
          label={`Delete unit ${unit.unitNumber}`}
          question={`Delete unit ${unit.unitNumber}? Its topics are kept, without a unit.`}
          onConfirm={() => run(() => actions.deleteUnit.mutateAsync(unit.id))}
        >
          Delete
        </ConfirmButton>
      </div>
      <TopicList topics={unit.topics} label={`Topics of unit ${unit.unitNumber}`} />
      <InlineTextForm
        label={`New topic in unit ${unit.unitNumber}`}
        submitLabel="Add topic"
        onSubmit={(title) => run(() => actions.createTopic.mutateAsync({ title, unitId: unit.id }))}
      />
    </section>
  );
}

function UngroupedSection() {
  const { syllabus, actions, run } = useTree();
  const title = syllabus.units.length === 0 ? 'Topics' : 'Topics without a unit';
  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-md border border-dashed border-slate-300 p-4"
    >
      <h3 className="font-semibold">{title}</h3>
      <TopicList topics={syllabus.topicsWithoutUnit} label={title} />
      <InlineTextForm
        label="New topic without a unit"
        submitLabel="Add topic"
        onSubmit={(t) => run(() => actions.createTopic.mutateAsync({ title: t, unitId: null }))}
      />
    </section>
  );
}

function AddUnit() {
  const { actions, run } = useTree();
  return (
    <div className="space-y-1">
      <h3 className="text-sm font-medium text-slate-800">Add a unit</h3>
      <InlineTextForm
        label="New unit title"
        submitLabel="Add unit"
        onSubmit={(title) => run(() => actions.createUnit.mutateAsync({ title }))}
      />
    </div>
  );
}

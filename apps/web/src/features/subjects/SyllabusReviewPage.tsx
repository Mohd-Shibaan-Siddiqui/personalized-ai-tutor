// Reviewing an extracted syllabus (phase-2-plan § 8): the job's progress while the file
// is read, then the draft in the same tree editor as the subject page, its warnings, the
// suggested prerequisites (keep or remove), and Save. Nothing is stored until Save.
//
// Save uses REPLACE for a subject without units and topics, otherwise MERGE: existing
// topics are matched by title and kept, never deleted (the API refuses REPLACE then).
import type { ConfirmSyllabusResponse, Job, Syllabus, SyllabusDraft } from '@ai-tutor/contracts';
import { useState, useSyncExternalStore } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ConfirmButton } from '../../components/ui/ConfirmButton';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import {
  useCancelJob,
  useConfirmSyllabus,
  useJob,
  useSubject,
  useSyllabus,
  useSyllabusDraft,
} from '../academics/api';
import { STRENGTH_LABEL } from '../academics/labels';
import {
  createDraftStore,
  fromDraft,
  toConfirmTree,
  validSuggestions,
  type Suggestion,
} from './draftTree';
import { indexTree } from './treeIndex';
import { TreeEditor } from './TopicTree';

export function SyllabusReviewPage() {
  const { subjectId = '', jobId = '' } = useParams();
  const subject = useSubject(subjectId);
  const job = useJob(jobId);
  const back = `/subjects/${subjectId}`;

  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <Link to={back} className="text-sm text-indigo-700 hover:underline">
          ← {subject.data?.name ?? 'Subject'}
        </Link>
        <h1 className="mt-1 text-2xl font-semibold">Review your syllabus</h1>
      </div>
      {job.isPending ? (
        <Spinner label="Loading…" />
      ) : job.isError ? (
        <Alert>{errorMessage(job.error)}</Alert>
      ) : job.data.status === 'SUCCEEDED' ? (
        <DraftLoader subjectId={subjectId} jobId={jobId} />
      ) : job.data.status === 'FAILED' ? (
        <Card className="space-y-3">
          <Alert>{job.data.errorMessage ?? 'Reading the syllabus failed.'}</Alert>
          <p className="text-sm text-slate-700">
            You can still add the units and topics by hand on the{' '}
            <Link to={back} className="text-indigo-700 underline">
              subject page
            </Link>
            .
          </p>
        </Card>
      ) : job.data.status === 'CANCELLED' ? (
        <Alert tone="info">
          Reading was cancelled.{' '}
          <Link to={back} className="underline">
            Back to the subject
          </Link>
        </Alert>
      ) : (
        <JobProgress job={job.data} />
      )}
    </div>
  );
}

function JobProgress({ job }: { job: Job }) {
  const cancel = useCancelJob(job.id);
  const [error, setError] = useState<string | null>(null);
  const progress = job.progress ?? 0;
  return (
    <Card className="space-y-3">
      <p className="text-sm text-slate-700">
        {job.status === 'PENDING'
          ? 'Waiting to start reading your syllabus…'
          : 'Reading your syllabus: finding units and topics…'}
      </p>
      <div
        role="progressbar"
        aria-label="Reading the syllabus"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        className="h-2 overflow-hidden rounded-full bg-slate-200"
      >
        <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress}%` }} />
      </div>
      {error && <Alert>{error}</Alert>}
      <ConfirmButton
        question="Stop reading this syllabus?"
        confirmLabel="Stop"
        onConfirm={async () => {
          setError(null);
          try {
            await cancel.mutateAsync(undefined);
          } catch (e) {
            setError(errorMessage(e));
          }
        }}
      >
        Stop reading
      </ConfirmButton>
    </Card>
  );
}

function DraftLoader({ subjectId, jobId }: { subjectId: string; jobId: string }) {
  const draft = useSyllabusDraft(subjectId, jobId, true);
  const current = useSyllabus(subjectId);
  if (draft.isPending || current.isPending) return <Spinner label="Loading the draft…" />;
  if (draft.isError || current.isError) {
    return (
      <Alert>
        {errorMessage(draft.error ?? current.error)}{' '}
        <Link to={`/subjects/${subjectId}`} className="underline">
          Back to the subject
        </Link>
      </Alert>
    );
  }
  return <DraftReview draft={draft.data} current={current.data} />;
}

const keyOf = (s: Suggestion) => `${s.fromTempId}>${s.toTempId}`;

function DraftReview({ draft, current }: { draft: SyllabusDraft; current: Syllabus }) {
  const [store] = useState(() => createDraftStore(fromDraft(draft)));
  const tree = useSyncExternalStore(store.subscribe, store.get);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<ConfirmSyllabusResponse | null>(null);
  const confirm = useConfirmSyllabus(draft.subjectId);

  const hasStructure = current.units.length > 0 || current.topicsWithoutUnit.length > 0;
  const mode = hasStructure ? 'MERGE' : 'REPLACE';
  const suggestions = validSuggestions(tree, draft.suggestedPrerequisites);
  const index = indexTree(tree);
  const title = (id: string | null) => (id ? index.get(id)?.node.title : undefined);

  if (saved) return <Saved result={saved} subjectId={draft.subjectId} />;

  async function save() {
    setError(null);
    try {
      const kept = suggestions.filter((s) => !removed.has(keyOf(s)));
      setSaved(
        await confirm.mutateAsync({
          jobId: draft.jobId,
          mode,
          tree: toConfirmTree(tree, kept),
        }),
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const { extraction } = draft;
  return (
    <div className="space-y-6">
      <Alert tone="info">
        Read {extraction.pageCount} {extraction.pageCount === 1 ? 'page' : 'pages'}{' '}
        {extraction.method === 'LLM'
          ? `with the AI model (${extraction.model ?? 'unknown'})`
          : 'with pattern rules (no AI model)'}
        . Check the units and topics below, fix anything that is wrong, then save. Nothing is stored
        until you save.
      </Alert>

      {draft.warnings.length > 0 && (
        <Card className="space-y-2">
          <h2 className="font-semibold">Worth checking ({draft.warnings.length})</h2>
          <ul aria-label="Extraction warnings" className="list-disc space-y-1 pl-5 text-sm">
            {draft.warnings.map((w, i) => (
              <li key={`${w.code}-${i}`}>{w.message}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="space-y-4">
        <h2 className="font-semibold">Units and topics</h2>
        <TreeEditor
          subjectId={draft.subjectId}
          syllabus={tree}
          highlightedId={null}
          actions={store.actions}
          draft
        />
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold">Suggested prerequisites</h2>
        {suggestions.length === 0 ? (
          <p className="text-sm text-slate-600">None suggested.</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              Kept suggestions are saved as unconfirmed; you can confirm or remove them later.
            </p>
            <ul aria-label="Suggested prerequisites" className="space-y-1">
              {suggestions.map((s) => {
                const key = keyOf(s);
                const text = `Learn ${title(s.fromTempId)} before ${title(s.toTempId)}`;
                return (
                  <li key={key} className="text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={!removed.has(key)}
                        onChange={(e) =>
                          setRemoved((r) => {
                            const next = new Set(r);
                            if (e.target.checked) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                      />
                      {text}
                      <span className="text-xs text-slate-500">({STRENGTH_LABEL[s.strength]})</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      <Card className="space-y-3">
        <p className="text-sm text-slate-700">
          {mode === 'MERGE'
            ? 'This subject already has units or topics. Saving merges: topics with the same name are kept as they are (with their progress), new ones are added, and nothing is deleted.'
            : 'Saving creates these units and topics for the subject.'}
        </p>
        {error && <Alert>{error}</Alert>}
        <Button onClick={() => void save()} loading={confirm.isPending}>
          Save syllabus
        </Button>
      </Card>
    </div>
  );
}

function Saved({ result, subjectId }: { result: ConfirmSyllabusResponse; subjectId: string }) {
  const { summary, notInNewSyllabus } = result;
  return (
    <Card className="space-y-4">
      <Alert tone="success">
        Syllabus saved: {summary.topicsAdded} topics added
        {summary.topicsMatched > 0 && `, ${summary.topicsMatched} matched existing topics`}
        {summary.unitsAdded > 0 && `, ${summary.unitsAdded} units added`}
        {summary.prerequisitesAdded > 0 &&
          `, ${summary.prerequisitesAdded} suggested prerequisites to confirm`}
        .
      </Alert>
      {notInNewSyllabus.length > 0 && (
        <div className="space-y-1 text-sm">
          <p>
            These topics are not in the new syllabus. They were kept; delete them on the subject
            page if they no longer apply:
          </p>
          <ul aria-label="Topics not in the new syllabus" className="list-disc pl-5">
            {notInNewSyllabus.map((t) => (
              <li key={t.id}>{t.title}</li>
            ))}
          </ul>
        </div>
      )}
      <Link to={`/subjects/${subjectId}`} className="inline-block text-indigo-700 underline">
        Go to the subject
      </Link>
    </Card>
  );
}

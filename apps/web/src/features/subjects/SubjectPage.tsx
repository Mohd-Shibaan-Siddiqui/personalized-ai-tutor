// One subject: its syllabus tree (editable), the prerequisite graph and its exams.
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Card } from '../../components/ui/Card';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { usePrerequisiteGraph, useSubject, useSyllabus } from '../academics/api';
import { ExamsPanel } from '../academics/ExamsPanel';
import { SubjectDot } from '../academics/SubjectManager';
import { PrerequisiteGraphView } from './PrerequisiteGraphView';
import { SyllabusUpload } from './SyllabusUpload';
import { indexTree } from './treeIndex';
import { TopicTree } from './TopicTree';

const TABS = [
  { id: 'topics', label: 'Topics' },
  { id: 'graph', label: 'Prerequisite graph' },
  { id: 'exams', label: 'Exams' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function SubjectPage() {
  const { subjectId = '' } = useParams();
  const subject = useSubject(subjectId);
  const syllabus = useSyllabus(subjectId);
  const [tab, setTab] = useState<TabId>('topics');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  // Syllabus order for the graph's rows; recomputed only when the tree data changes.
  const order = useMemo(
    () => (syllabus.data ? [...indexTree(syllabus.data).keys()] : []),
    [syllabus.data],
  );

  if (subject.isPending) return <Spinner label="Loading the subject…" />;
  if (subject.isError) {
    return (
      <div className="max-w-xl space-y-4">
        <Alert>{errorMessage(subject.error)}</Alert>
        <Link to="/subjects" className="text-sm text-indigo-700 underline">
          Back to your subjects
        </Link>
      </div>
    );
  }

  const units = syllabus.data?.units ?? [];
  return (
    <div className="max-w-5xl space-y-6">
      <div>
        <Link to="/subjects" className="text-sm text-indigo-700 hover:underline">
          ← Subjects
        </Link>
        <h1 className="mt-1 flex items-center gap-3 text-2xl font-semibold">
          <SubjectDot color={subject.data.color} />
          {subject.data.name}
          {subject.data.code && (
            <span className="text-base font-normal text-slate-500">{subject.data.code}</span>
          )}
        </h1>
      </div>

      <Tabs current={tab} onChange={setTab} />

      <Card
        id={`panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className="space-y-4"
      >
        {tab === 'exams' ? (
          <ExamsPanel subjectId={subjectId} units={units} />
        ) : syllabus.isPending ? (
          <Spinner label="Loading the syllabus…" />
        ) : syllabus.isError ? (
          <Alert>{errorMessage(syllabus.error)}</Alert>
        ) : tab === 'topics' ? (
          <>
            <SyllabusUpload subjectId={subjectId} />
            <TopicTree
              subjectId={subjectId}
              syllabus={syllabus.data}
              highlightedId={highlightedId}
            />
          </>
        ) : (
          <GraphTab
            subjectId={subjectId}
            order={order}
            onSelect={(id) => {
              setHighlightedId(id);
              setTab('topics');
            }}
          />
        )}
      </Card>
    </div>
  );
}

function GraphTab({
  subjectId,
  order,
  onSelect,
}: {
  subjectId: string;
  order: string[];
  onSelect: (id: string) => void;
}) {
  const graph = usePrerequisiteGraph(subjectId);
  if (graph.isPending) return <Spinner label="Loading the graph…" />;
  if (graph.isError) return <Alert>{errorMessage(graph.error)}</Alert>;
  return <PrerequisiteGraphView graph={graph.data} order={order} onSelect={onSelect} />;
}

/** WAI-ARIA tabs: arrow keys move between tabs, only the current tab is in the Tab order. */
function Tabs({ current, onChange }: { current: TabId; onChange: (tab: TabId) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (event: KeyboardEvent) => {
    const index = TABS.findIndex((t) => t.id === current);
    const next =
      event.key === 'ArrowRight' ? index + 1 : event.key === 'ArrowLeft' ? index - 1 : null;
    if (next === null) return;
    const tab = TABS[(next + TABS.length) % TABS.length]!;
    onChange(tab.id);
    refs.current[tab.id]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Subject sections"
      className="flex gap-1 border-b border-slate-200"
      onKeyDown={onKeyDown}
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          ref={(el) => {
            refs.current[t.id] = el;
          }}
          id={`tab-${t.id}`}
          role="tab"
          type="button"
          aria-selected={current === t.id}
          aria-controls={`panel-${t.id}`}
          tabIndex={current === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 ${
            current === t.id
              ? 'border-indigo-600 text-indigo-700'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

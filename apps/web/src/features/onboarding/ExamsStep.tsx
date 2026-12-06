// Onboarding step 3 (optional): upcoming exams per subject. Uploading a syllabus to
// extract the topic tree arrives in a later update (phase-2-plan step 7); until then the
// tree can be built by hand on each subject's page.
import type { ReactNode } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { useActiveCourse, useSubjects } from '../academics/api';
import { ExamsPanel } from '../academics/ExamsPanel';
import { SubjectDot } from '../academics/SubjectManager';

export function ExamsStep({ onContinue, back }: { onContinue: () => void; back: ReactNode }) {
  const active = useActiveCourse();
  const subjects = useSubjects(active.course?.id);

  if (active.isPending || subjects.isPending) return <Spinner label="Loading your subjects…" />;
  if (subjects.isError) return <Alert>{errorMessage(subjects.error)}</Alert>;

  return (
    <div className="space-y-6">
      <Alert tone="info">
        Add the exams you already know about, so the planner can work towards them. You can skip
        this and add them later. Uploading your syllabus arrives in a coming update.
      </Alert>
      {subjects.data.items.map((subject) => (
        <section key={subject.id} aria-labelledby={`exams-${subject.id}`} className="space-y-3">
          <h2 id={`exams-${subject.id}`} className="flex items-center gap-2 font-semibold">
            <SubjectDot color={subject.color} />
            {subject.name}
          </h2>
          <ExamsPanel subjectId={subject.id} />
        </section>
      ))}
      <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
        {back}
        <Button onClick={onContinue}>Continue</Button>
      </div>
    </div>
  );
}

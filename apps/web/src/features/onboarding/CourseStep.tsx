// Onboarding step 2: the current course (term) and its subjects. Required: the API only
// completes onboarding with an active course and at least one subject (§ 7.2), because
// every module works on a subject.
import type { ReactNode } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { useActiveCourse, useCreateCourse, useSubjects } from '../academics/api';
import { CourseForm } from '../academics/CourseForm';
import { SubjectManager } from '../academics/SubjectManager';

export function CourseStep({ onContinue, back }: { onContinue: () => void; back: ReactNode }) {
  const active = useActiveCourse();
  const create = useCreateCourse();
  const subjects = useSubjects(active.course?.id);

  if (active.isPending) return <Spinner label="Loading your courses…" />;
  if (active.isError) return <Alert>{errorMessage(active.error)}</Alert>;

  if (!active.course) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-600">Which term are you studying now?</p>
        <CourseForm
          submitLabel="Save course"
          onSubmit={(values) => create.mutateAsync(values)}
          extraActions={back}
        />
      </div>
    );
  }

  const none = subjects.data?.items.length === 0; // false while the list is loading
  return (
    <div className="space-y-5">
      <p className="text-sm">
        Course: <span className="font-medium">{active.course.name}</span> (semester{' '}
        {active.course.semesterNumber}, {active.course.academicYear})
      </p>
      <SubjectManager courseId={active.course.id} />
      <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
        {none && (
          <span className="text-sm text-slate-600">Add at least one subject to continue.</span>
        )}
        {back}
        <Button onClick={onContinue} disabled={!subjects.data || none}>
          Continue
        </Button>
      </div>
    </div>
  );
}

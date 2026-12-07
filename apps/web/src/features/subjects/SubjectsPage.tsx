// The active course (term) and its subjects. Each subject links to its own page.
import { useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { useCourses, useCreateCourse, useUpdateCourse } from '../academics/api';
import { CourseForm } from '../academics/CourseForm';
import { SubjectManager } from '../academics/SubjectManager';

export function SubjectsPage() {
  const courses = useCourses();
  const create = useCreateCourse();
  const update = useUpdateCourse();
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);

  if (courses.isPending) return <Spinner label="Loading your courses…" />;
  if (courses.isError) return <Alert>{errorMessage(courses.error)}</Alert>;
  const active = courses.data.items.find((c) => c.isActive);
  const others = courses.data.items.filter((c) => !c.isActive);

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-2xl font-semibold">Subjects</h1>

      {active && !editing && !adding && (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <h2 className="text-lg font-semibold">{active.name}</h2>
              <p className="text-sm text-slate-600">
                Semester {active.semesterNumber} · {active.academicYear} · current course
              </p>
            </div>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit course
            </Button>
            <Button variant="ghost" onClick={() => setAdding(true)}>
              New course
            </Button>
          </div>
          <SubjectManager courseId={active.id} linked />
        </Card>
      )}

      {active && editing && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Edit course</h2>
          <CourseForm
            course={active}
            submitLabel="Save course"
            onSubmit={async (body) => {
              await update.mutateAsync({ id: active.id, body });
              setEditing(false);
            }}
            extraActions={
              <Button variant="secondary" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            }
          />
        </Card>
      )}

      {(!active || adding) && (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">New course</h2>
          <p className="text-sm text-slate-600">
            A new course becomes your current one. Earlier courses and their subjects are kept.
          </p>
          <CourseForm
            submitLabel="Create course"
            onSubmit={async (body) => {
              await create.mutateAsync(body);
              setAdding(false);
            }}
            extraActions={
              active && (
                <Button variant="secondary" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
              )
            }
          />
        </Card>
      )}

      {others.length > 0 && (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Earlier courses</h2>
          {update.isError && <Alert>{errorMessage(update.error)}</Alert>}
          <ul className="divide-y divide-slate-200">
            {others.map((course) => (
              <li key={course.id} className="flex items-center gap-3 py-2 text-sm">
                <span className="flex-1">
                  {course.name} · semester {course.semesterNumber} · {course.academicYear}
                </span>
                <Button
                  variant="ghost"
                  className="px-2 py-1 text-xs"
                  aria-label={`Make ${course.name} the current course`}
                  onClick={() => update.mutate({ id: course.id, body: { isActive: true } })}
                >
                  Make current
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

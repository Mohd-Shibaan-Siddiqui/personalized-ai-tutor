// The subjects of one course: list (optionally linking to each subject's page), add, and
// delete. Used in onboarding step 2 and on the Subjects page.
import type { Subject } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ConfirmButton } from '../../components/ui/ConfirmButton';
import { SelectField, TextField } from '../../components/ui/FormField';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { showServerErrors } from '../../lib/forms';
import { useCreateSubject, useDeleteSubject, useSubjects } from './api';
import { FAMILIARITY } from './labels';

const schema = z.object({
  name: z.string().trim().min(1, 'Enter the subject name').max(120),
  code: z.string().trim().max(20, 'At most 20 characters'),
  familiarity: z.string(),
});
type Values = z.infer<typeof schema>;

export function SubjectDot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-3 w-3 shrink-0 rounded-full"
      style={{ backgroundColor: color ?? '#94A3B8' }}
    />
  );
}

export function SubjectManager({
  courseId,
  linked = false,
}: {
  courseId: string;
  linked?: boolean;
}) {
  const subjects = useSubjects(courseId);
  const create = useCreateSubject(courseId);
  const remove = useDeleteSubject();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    setFocus,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', code: '', familiarity: '' },
  });

  const add = handleSubmit(async (values) => {
    try {
      await create.mutateAsync({
        name: values.name,
        code: values.code || null,
        selfRatedFamiliarity: values.familiarity === '' ? null : Number(values.familiarity),
      });
      reset();
      setFocus('name'); // ready for the next subject
    } catch (error) {
      showServerErrors(error, setError, ['name', 'code']);
    }
  });

  if (subjects.isPending) return <Spinner label="Loading subjects…" />;
  if (subjects.isError) return <Alert>{errorMessage(subjects.error)}</Alert>;
  const items: Subject[] = subjects.data.items;

  return (
    <div className="space-y-5">
      {items.length === 0 ? (
        <p className="text-sm text-slate-600">
          No subjects yet. Add the subjects you study this term.
        </p>
      ) : (
        <ul
          aria-label="Subjects"
          className="divide-y divide-slate-200 rounded-md border border-slate-200"
        >
          {items.map((subject) => (
            <li key={subject.id} className="flex items-center gap-3 px-3 py-2">
              <SubjectDot color={subject.color} />
              <span className="flex-1 text-sm">
                {linked ? (
                  <Link
                    to={`/subjects/${subject.id}`}
                    className="font-medium text-indigo-700 hover:underline"
                  >
                    {subject.name}
                  </Link>
                ) : (
                  <span className="font-medium">{subject.name}</span>
                )}
                {subject.code && <span className="ml-2 text-slate-500">{subject.code}</span>}
              </span>
              <ConfirmButton
                small
                label={`Delete ${subject.name}`}
                question={`Delete ${subject.name} and its topics and exams?`}
                onConfirm={() => remove.mutateAsync(subject.id)}
              >
                Delete
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
      {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}

      <form onSubmit={add} noValidate aria-label="Add a subject" className="space-y-3">
        {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1.5fr]">
          <TextField
            id="subject-name"
            label="Subject name"
            placeholder="Database Management Systems"
            error={errors.name?.message}
            {...register('name')}
          />
          <TextField
            id="subject-code"
            label="Code (optional)"
            placeholder="CS501"
            error={errors.code?.message}
            {...register('code')}
          />
          <SelectField
            id="subject-familiarity"
            label="How well do you know it?"
            {...register('familiarity')}
          >
            <option value="">Prefer not to say</option>
            {FAMILIARITY.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </SelectField>
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" loading={isSubmitting}>
            Add subject
          </Button>
        </div>
      </form>
    </div>
  );
}

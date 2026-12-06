// Upcoming exams of one subject: list, add, edit, delete. Dates and times are shown and
// entered in the student's time zone (profile), and sent to the API in UTC.
import type { CreateExamRequest, Exam } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useCurrentUser } from '../../app/auth';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { ConfirmButton } from '../../components/ui/ConfirmButton';
import { SelectField, TextField } from '../../components/ui/FormField';
import { Spinner } from '../../components/ui/Spinner';
import { errorMessage } from '../../lib/errors';
import { showServerErrors } from '../../lib/forms';
import { formatDateTime, utcToZoned, zonedToUtc } from '../../lib/time';
import { useCreateExam, useDeleteExam, useExams, useUpdateExam } from './api';
import { EXAM_TYPES, examTypeLabel } from './labels';

export type UnitOption = { id: string; unitNumber: number; title: string };

const optionalNumber = (check: (n: number) => boolean, message: string) =>
  z
    .string()
    .refine((v) => v.trim() === '' || (Number.isFinite(Number(v)) && check(Number(v))), message);

const schema = z.object({
  title: z.string().trim().min(1, 'Enter a title, e.g. "DBMS End-Semester"').max(120),
  examType: z.enum(['END_SEMESTER', 'MID_SEMESTER', 'CLASS_TEST', 'QUIZ', 'PRACTICAL', 'OTHER']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Choose the start time'),
  durationMinutes: optionalNumber(
    (n) => Number.isInteger(n) && n >= 1 && n <= 1440,
    'Whole minutes, 1 to 1440',
  ),
  totalMarks: optionalNumber(
    (n) => n > 0 && n <= 999.99 && Math.round(n * 100) === n * 100,
    'A positive number, at most 2 decimals',
  ),
  unitIds: z.array(z.string()),
});
type Values = z.infer<typeof schema>;

const FIELDS = ['title', 'examType', 'durationMinutes', 'totalMarks'] as const;

function ExamForm({
  exam,
  units,
  zone,
  submitLabel,
  onSubmit,
  extraActions,
}: {
  exam?: Exam;
  units: UnitOption[];
  zone: string;
  submitLabel: string;
  onSubmit: (body: CreateExamRequest) => Promise<unknown>;
  extraActions?: ReactNode;
}) {
  const start = exam ? utcToZoned(exam.startsAt, zone) : { date: '', time: '10:00' };
  const prefix = exam ? `exam-${exam.id}` : 'exam-new';
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: exam?.title ?? '',
      examType: exam?.examType ?? 'END_SEMESTER',
      date: start.date,
      time: start.time,
      durationMinutes: exam?.durationMinutes?.toString() ?? '',
      totalMarks: exam?.totalMarks?.toString() ?? '',
      unitIds: exam?.unitIds ?? [],
    },
  });

  const submit = handleSubmit(async (v) => {
    try {
      await onSubmit({
        title: v.title,
        examType: v.examType,
        startsAt: zonedToUtc(v.date, v.time, zone),
        durationMinutes: v.durationMinutes.trim() ? Number(v.durationMinutes) : null,
        totalMarks: v.totalMarks.trim() ? Number(v.totalMarks) : null,
        unitIds: v.unitIds,
      });
      if (!exam) reset();
    } catch (error) {
      showServerErrors(error, setError, FIELDS);
    }
  });

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={exam ? `Edit ${exam.title}` : 'Add an exam'}
      className="space-y-3"
    >
      {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          id={`${prefix}-title`}
          label="Exam title"
          error={errors.title?.message}
          {...register('title')}
        />
        <SelectField id={`${prefix}-type`} label="Type" {...register('examType')}>
          {EXAM_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </SelectField>
        <TextField
          id={`${prefix}-date`}
          label="Date"
          type="date"
          error={errors.date?.message}
          {...register('date')}
        />
        <TextField
          id={`${prefix}-time`}
          label="Start time"
          type="time"
          hint={`Your time zone: ${zone}`}
          error={errors.time?.message}
          {...register('time')}
        />
        <TextField
          id={`${prefix}-duration`}
          label="Duration in minutes (optional)"
          inputMode="numeric"
          error={errors.durationMinutes?.message}
          {...register('durationMinutes')}
        />
        <TextField
          id={`${prefix}-marks`}
          label="Total marks (optional)"
          inputMode="decimal"
          error={errors.totalMarks?.message}
          {...register('totalMarks')}
        />
      </div>
      {units.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-800">
            Units covered{' '}
            <span className="font-normal text-slate-500">(none ticked = the whole subject)</span>
          </legend>
          {units.map((unit) => (
            <label key={unit.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                value={unit.id}
                className="h-4 w-4 accent-indigo-600"
                {...register('unitIds')}
              />
              Unit {unit.unitNumber}: {unit.title}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex justify-end gap-3">
        {extraActions}
        <Button type="submit" variant={exam ? 'primary' : 'secondary'} loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function coverage(exam: Exam, units: UnitOption[]): string {
  if (exam.unitIds.length === 0) return 'Whole subject';
  const numbers = exam.unitIds
    .map((id) => units.find((u) => u.id === id)?.unitNumber)
    .filter((n): n is number => n !== undefined);
  return numbers.length > 0 ? `Units ${numbers.join(', ')}` : `${exam.unitIds.length} units`;
}

export function ExamsPanel({ subjectId, units = [] }: { subjectId: string; units?: UnitOption[] }) {
  const zone = useCurrentUser().data?.profile?.timezone ?? 'Asia/Kolkata';
  const exams = useExams(subjectId);
  const create = useCreateExam(subjectId);
  const update = useUpdateExam(subjectId);
  const remove = useDeleteExam(subjectId);
  const [editing, setEditing] = useState<string | null>(null);

  if (exams.isPending) return <Spinner label="Loading exams…" />;
  if (exams.isError) return <Alert>{errorMessage(exams.error)}</Alert>;

  return (
    <div className="space-y-5">
      {exams.data.items.length === 0 ? (
        <p className="text-sm text-slate-600">No exams added yet.</p>
      ) : (
        <ul
          aria-label="Exams"
          className="divide-y divide-slate-200 rounded-md border border-slate-200"
        >
          {exams.data.items.map((exam) => (
            <li key={exam.id} className="px-3 py-3">
              {editing === exam.id ? (
                <ExamForm
                  exam={exam}
                  units={units}
                  zone={zone}
                  submitLabel="Save exam"
                  onSubmit={async (body) => {
                    await update.mutateAsync({ id: exam.id, body });
                    setEditing(null);
                  }}
                  extraActions={
                    <Button variant="secondary" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  }
                />
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1 text-sm">
                    <p className="font-medium">{exam.title}</p>
                    <p className="text-slate-600">
                      {examTypeLabel(exam.examType)} · {formatDateTime(exam.startsAt, zone)}
                      {exam.durationMinutes ? ` · ${exam.durationMinutes} min` : ''}
                      {exam.totalMarks !== null ? ` · ${exam.totalMarks} marks` : ''} ·{' '}
                      {coverage(exam, units)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    className="px-2 py-1 text-xs"
                    aria-label={`Edit ${exam.title}`}
                    onClick={() => setEditing(exam.id)}
                  >
                    Edit
                  </Button>
                  <ConfirmButton
                    small
                    label={`Delete ${exam.title}`}
                    question={`Delete ${exam.title}?`}
                    onConfirm={() => remove.mutateAsync(exam.id)}
                  >
                    Delete
                  </ConfirmButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {remove.isError && <Alert>{errorMessage(remove.error)}</Alert>}
      <ExamForm
        units={units}
        zone={zone}
        submitLabel="Add exam"
        onSubmit={(body) => create.mutateAsync(body)}
      />
    </div>
  );
}

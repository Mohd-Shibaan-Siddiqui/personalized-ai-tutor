// Create or edit a course (one academic term). Rules match the API (courses.schemas.ts).
import type { Course, CreateCourseRequest } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/FormField';
import { showServerErrors } from '../../lib/forms';
import { currentAcademicYear } from '../../lib/time';

const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name for the course').max(120),
  semesterNumber: z
    .number({ error: 'Enter the semester number' })
    .int()
    .min(1, 'Between 1 and 12')
    .max(12, 'Between 1 and 12'),
  academicYear: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Use the form 2026-27')
    .refine(
      (y) => (Number(y.slice(0, 4)) + 1) % 100 === Number(y.slice(5)),
      'The second year must follow the first, as in 2026-27',
    ),
});

type Values = z.infer<typeof schema>;
const FIELDS = ['name', 'semesterNumber', 'academicYear'] as const;

type Props = {
  course?: Course;
  submitLabel: string;
  onSubmit: (values: CreateCourseRequest) => Promise<unknown>;
  extraActions?: ReactNode;
};

export function CourseForm({ course, submitLabel, onSubmit, extraActions }: Props) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: course?.name ?? '',
      semesterNumber: course?.semesterNumber ?? (undefined as unknown as number),
      academicYear: course?.academicYear ?? currentAcademicYear(),
    },
  });

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (error) {
      showServerErrors(error, setError, FIELDS);
    }
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
      <TextField
        id="course-name"
        label="Course"
        placeholder="B.Tech CSE, Semester 5"
        hint="Your programme and term, as you'd say it"
        error={errors.name?.message}
        {...register('name')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          id="course-semester"
          label="Semester"
          type="number"
          inputMode="numeric"
          min={1}
          max={12}
          error={errors.semesterNumber?.message}
          {...register('semesterNumber', { valueAsNumber: true })}
        />
        <TextField
          id="course-year"
          label="Academic year"
          placeholder="2026-27"
          error={errors.academicYear?.message}
          {...register('academicYear')}
        />
      </div>
      <div className="flex justify-end gap-3">
        {extraActions}
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

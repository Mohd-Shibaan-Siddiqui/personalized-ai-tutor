// Onboarding step 4 (also on the Settings page): how explanations and study sessions
// should work. Ranges match the server and database rules (database-schema § 5A).
import type { Profile } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField } from '../../components/ui/FormField';
import { showServerErrors } from '../../lib/forms';
import { editableFields, LANGUAGES, LEVELS } from '../../lib/profile';
import { useSaveProfile } from './profileApi';

const minutes = (min: number, max: number) =>
  z
    .number({ error: 'Enter a number of minutes' })
    .int('Use whole minutes')
    .min(min, `At least ${min} minutes`)
    .max(max, `At most ${max} minutes`);

const schema = z
  .object({
    explanationLanguage: z.string().min(1),
    defaultExplanationLevel: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']),
    preferredSessionMinutes: minutes(15, 180),
    breakMinutes: minutes(0, 60),
    maxDailyStudyMinutes: minutes(30, 720),
  })
  .refine((v) => v.maxDailyStudyMinutes >= v.preferredSessionMinutes, {
    path: ['maxDailyStudyMinutes'],
    message: 'The daily limit must fit at least one study session',
  });

const FIELDS = [
  'explanationLanguage',
  'defaultExplanationLevel',
  'preferredSessionMinutes',
  'breakMinutes',
  'maxDailyStudyMinutes',
] as const;

type Props = {
  profile: Profile;
  submitLabel: string;
  onSaved?: (profile: Profile) => void;
  extraActions?: ReactNode;
};

export function PreferencesStep({ profile, submitLabel, onSaved, extraActions }: Props) {
  const save = useSaveProfile();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      explanationLanguage: profile.explanationLanguage,
      defaultExplanationLevel: profile.defaultExplanationLevel,
      preferredSessionMinutes: profile.preferredSessionMinutes,
      breakMinutes: profile.breakMinutes,
      maxDailyStudyMinutes: profile.maxDailyStudyMinutes,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      onSaved?.(await save.mutateAsync({ ...editableFields(profile), ...values }));
    } catch (error) {
      showServerErrors(error, setError, FIELDS);
    }
  });

  const languages = LANGUAGES.some((l) => l.code === profile.explanationLanguage)
    ? LANGUAGES
    : [...LANGUAGES, { code: profile.explanationLanguage, label: profile.explanationLanguage }];

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5">
      {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
      <SelectField
        id="explanationLanguage"
        label="Explanation language"
        hint="The language the tutor writes in. Your study materials should be in English."
        error={errors.explanationLanguage?.message}
        {...register('explanationLanguage')}
      >
        {languages.map((language) => (
          <option key={language.code} value={language.code}>
            {language.label}
          </option>
        ))}
      </SelectField>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-800">Default explanation depth</legend>
        {LEVELS.map((level) => (
          <label key={level.value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              value={level.value}
              className="h-4 w-4 accent-indigo-600"
              {...register('defaultExplanationLevel')}
            />
            {level.label}
          </label>
        ))}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-3">
        <TextField
          id="preferredSessionMinutes"
          label="Study session (minutes)"
          type="number"
          inputMode="numeric"
          min={15}
          max={180}
          hint="15 to 180"
          error={errors.preferredSessionMinutes?.message}
          {...register('preferredSessionMinutes', { valueAsNumber: true })}
        />
        <TextField
          id="breakMinutes"
          label="Break (minutes)"
          type="number"
          inputMode="numeric"
          min={0}
          max={60}
          hint="0 to 60"
          error={errors.breakMinutes?.message}
          {...register('breakMinutes', { valueAsNumber: true })}
        />
        <TextField
          id="maxDailyStudyMinutes"
          label="Daily limit (minutes)"
          type="number"
          inputMode="numeric"
          min={30}
          max={720}
          hint="30 to 720"
          error={errors.maxDailyStudyMinutes?.message}
          {...register('maxDailyStudyMinutes', { valueAsNumber: true })}
        />
      </div>

      <div className="flex justify-end gap-3 pt-2">
        {extraActions}
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

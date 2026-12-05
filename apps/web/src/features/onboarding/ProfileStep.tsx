// Onboarding step 1 (also used on the Settings page): name, institution, degree, time zone.
import type { Profile } from '@ai-tutor/contracts';
import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField } from '../../components/ui/FormField';
import { showServerErrors } from '../../lib/forms';
import { detectTimeZone, editableFields, timeZoneOptions } from '../../lib/profile';
import { useSaveProfile } from './profileApi';

const schema = z.object({
  fullName: z.string().trim().min(1, 'Enter your name').max(120, 'Name is too long'),
  institution: z.string().trim().max(200, 'Too long'),
  degreeProgram: z
    .string()
    .trim()
    .min(1, 'Enter your degree program, for example "B.Tech CSE"')
    .max(120, 'Too long'),
  timezone: z.string().min(1, 'Choose your time zone'),
});

type Props = {
  profile: Profile;
  submitLabel: string;
  onSaved?: (profile: Profile) => void;
  extraActions?: ReactNode;
};

export function ProfileStep({ profile, submitLabel, onSaved, extraActions }: Props) {
  const save = useSaveProfile();
  // Until onboarding is finished, suggest the browser's own time zone.
  const detected = profile.onboardingCompletedAt ? undefined : detectTimeZone();
  const initialZone = detected ?? profile.timezone;
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: profile.fullName,
      institution: profile.institution ?? '',
      degreeProgram: profile.degreeProgram ?? '',
      timezone: initialZone,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const saved = await save.mutateAsync({
        ...editableFields(profile),
        ...values,
        institution: values.institution || null,
      });
      onSaved?.(saved);
    } catch (error) {
      showServerErrors(error, setError, ['fullName', 'institution', 'degreeProgram', 'timezone']);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      {errors.root?.server && <Alert>{errors.root.server.message}</Alert>}
      <TextField
        id="fullName"
        label="Full name"
        autoComplete="name"
        error={errors.fullName?.message}
        {...register('fullName')}
      />
      <TextField
        id="institution"
        label="College or university (optional)"
        autoComplete="organization"
        error={errors.institution?.message}
        {...register('institution')}
      />
      <TextField
        id="degreeProgram"
        label="Degree program"
        placeholder="B.Tech CSE"
        error={errors.degreeProgram?.message}
        {...register('degreeProgram')}
      />
      <SelectField
        id="timezone"
        label="Time zone"
        hint={detected ? 'Detected from your browser. Change it if it is wrong.' : undefined}
        error={errors.timezone?.message}
        {...register('timezone')}
      >
        {timeZoneOptions(initialZone, profile.timezone).map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll('_', ' ')}
          </option>
        ))}
      </SelectField>
      <div className="flex justify-end gap-3 pt-2">
        {extraActions}
        <Button type="submit" loading={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

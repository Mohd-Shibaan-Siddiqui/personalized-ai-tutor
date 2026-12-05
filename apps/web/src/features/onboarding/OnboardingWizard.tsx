// The onboarding wizard (phase-1-plan § 8). Steps 1 and 4 work now; steps 2 and 3
// (courses, syllabus, exams) arrive in Phase 2 and are shown as placeholders.
// Each step saves when you press its button, so nothing is lost if you leave halfway.
import type { Profile } from '@ai-tutor/contracts';
import { useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router';
import { useCurrentUser } from '../../app/auth';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { FullPageSpinner } from '../../components/ui/Spinner';
import { ApiError, errorMessage } from '../../lib/errors';
import { PreferencesStep } from './PreferencesStep';
import { ProfileStep } from './ProfileStep';
import { useCompleteOnboarding } from './profileApi';

const STEPS = [
  { title: 'Your profile', available: true },
  { title: 'Courses and subjects', available: false },
  { title: 'Syllabus and exams', available: false },
  { title: 'Study preferences', available: true },
] as const;

export function OnboardingPage() {
  const me = useCurrentUser();
  if (me.isPending) return <FullPageSpinner label="Loading your profile…" />;
  if (me.isError) return <Alert>{errorMessage(me.error)}</Alert>;
  if (me.data.onboardingCompleted) return <Navigate to="/" replace />;
  if (!me.data.profile)
    return <Alert>Your profile could not be found. Please contact support.</Alert>;
  return <OnboardingWizard profile={me.data.profile} />;
}

function OnboardingWizard({ profile }: { profile: Profile }) {
  const [step, setStep] = useState(0);
  const [finishError, setFinishError] = useState<string | null>(null);
  const complete = useCompleteOnboarding();
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // Move keyboard/screen-reader focus to the new step's heading (not on first load).
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  async function finish() {
    setFinishError(null);
    try {
      await complete.mutateAsync(); // success: cache says onboarded -> redirect home
    } catch (error) {
      const missing =
        error instanceof ApiError && error.code === 'BUSINESS_RULE' && !Array.isArray(error.details)
          ? error.details?.missing
          : undefined;
      if (Array.isArray(missing) && missing.includes('degreeProgram')) setStep(0);
      setFinishError(errorMessage(error));
    }
  }

  const current = STEPS[step] ?? STEPS[0];
  const back = (
    <Button variant="secondary" onClick={() => setStep((s) => s - 1)}>
      Back
    </Button>
  );

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <div>
        <p className="text-2xl font-semibold text-indigo-700">AI Tutor</p>
        <p className="text-slate-600">A few details so the tutor can fit your studies.</p>
      </div>

      <ol aria-label="Setup steps" className="grid grid-cols-4 gap-2 text-xs">
        {STEPS.map((s, index) => (
          <li
            key={s.title}
            aria-current={index === step ? 'step' : undefined}
            className={`border-t-4 pt-2 ${
              index === step
                ? 'border-indigo-600 font-semibold text-indigo-700'
                : index < step
                  ? 'border-indigo-300 text-slate-700'
                  : 'border-slate-200 text-slate-500'
            }`}
          >
            Step {index + 1}: {s.title}
          </li>
        ))}
      </ol>

      <Card className="space-y-6">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold outline-none">
          Step {step + 1} of {STEPS.length}: {current.title}
        </h1>
        {finishError && <Alert>{finishError}</Alert>}

        {step === 0 && (
          <ProfileStep
            profile={profile}
            submitLabel="Save and continue"
            onSaved={() => setStep(1)}
          />
        )}

        {!current.available && (
          <div className="space-y-6">
            <Alert tone="info">
              Coming in the next update: you will add your {current.title.toLowerCase()} here. You
              can skip this step for now.
            </Alert>
            <div className="flex justify-end gap-3">
              {back}
              <Button onClick={() => setStep((s) => s + 1)}>Continue</Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <PreferencesStep
            profile={profile}
            submitLabel="Finish setup"
            onSaved={() => void finish()}
            extraActions={back}
          />
        )}
      </Card>
    </main>
  );
}

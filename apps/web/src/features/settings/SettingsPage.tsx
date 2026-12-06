// Edit the profile and study preferences after onboarding (same forms as the wizard).
import { useState } from 'react';
import { useCurrentUser } from '../../app/auth';
import { Alert } from '../../components/ui/Alert';
import { Card } from '../../components/ui/Card';
import { PreferencesStep } from '../onboarding/PreferencesStep';
import { ProfileStep } from '../onboarding/ProfileStep';

export function SettingsPage() {
  const me = useCurrentUser();
  const [saved, setSaved] = useState<string | null>(null);
  const profile = me.data?.profile;
  if (!profile) return null; // the onboarding guard already loaded it

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>
      {saved && <Alert tone="success">{saved}</Alert>}
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">Profile</h2>
        <ProfileStep
          profile={profile}
          submitLabel="Save profile"
          onSaved={() => setSaved('Profile saved.')}
        />
      </Card>
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">Study preferences</h2>
        <PreferencesStep
          profile={profile}
          submitLabel="Save preferences"
          onSaved={() => setSaved('Study preferences saved.')}
        />
      </Card>
    </div>
  );
}

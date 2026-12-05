// Route guards. Navigation after login/logout happens HERE (not in the pages), so there
// is exactly one place that decides where a user belongs:
//   logged out          -> /login?returnTo=<where they were going>
//   logged in on /login -> returnTo (or the home page)
//   onboarding not done -> /onboarding
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { FullPageSpinner } from '../components/ui/Spinner';
import { errorMessage } from '../lib/errors';
import { useAuth, useCurrentUser } from './auth';

/**
 * Only same-site paths are allowed as a return target. Otherwise a crafted link like
 * /login?returnTo=https://evil.example would send the user to another site after login
 * (an "open redirect"). "//evil.example" is also another site, so it is refused too.
 */
export function safeReturnTo(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
    ? value
    : '/';
}

function ServerUnavailable() {
  const { retryRestore } = useAuth();
  return (
    <div className="mx-auto mt-24 max-w-md">
      <Card className="space-y-4">
        <Alert>Could not reach the server. Check that the API is running.</Alert>
        <Button onClick={retryRestore}>Try again</Button>
      </Card>
    </div>
  );
}

/** Pages that need a login. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'restoring') return <FullPageSpinner label="Loading your session…" />;
  if (status === 'unavailable') return <ServerUnavailable />;
  if (status === 'anonymous') {
    const returnTo = location.pathname + location.search;
    const target = returnTo === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(returnTo)}`;
    return <Navigate to={target} replace />;
  }
  return <Outlet />;
}

/** Login and register: only for logged-out users. */
export function PublicOnly() {
  const { status } = useAuth();
  const [params] = useSearchParams();
  if (status === 'restoring') return <FullPageSpinner label="Loading…" />;
  if (status === 'authenticated')
    return <Navigate to={safeReturnTo(params.get('returnTo'))} replace />;
  return <Outlet />;
}

/** The main app: only after onboarding is finished. */
export function RequireOnboarding() {
  const me = useCurrentUser();
  if (me.isPending) return <FullPageSpinner label="Loading your profile…" />;
  if (me.isError) {
    return (
      <div className="mx-auto mt-24 max-w-md space-y-4">
        <Alert>{errorMessage(me.error)}</Alert>
        <Button onClick={() => void me.refetch()}>Try again</Button>
      </div>
    );
  }
  if (!me.data.onboardingCompleted) return <Navigate to="/onboarding" replace />;
  return <Outlet />;
}

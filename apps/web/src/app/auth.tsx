// React side of the login session: is the user logged in, plus login/register/logout.
// The token itself lives in lib/authSession.ts; this component mirrors its state into
// React and restores the session once when the app starts (refresh cookie -> token).
import type { AuthSession, LoginRequest, RegisterRequest } from '@ai-tutor/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, unwrap } from '../lib/apiClient';
import {
  getAccessToken,
  onSessionChange,
  refreshAccessToken,
  setAccessToken,
} from '../lib/authSession';
import { queryKeys } from './queryClient';

/** restoring: checking the refresh cookie · unavailable: the API could not be reached. */
export type AuthStatus = 'restoring' | 'authenticated' | 'anonymous' | 'unavailable';

type AuthContextValue = {
  status: AuthStatus;
  login: (values: LoginRequest) => Promise<AuthSession>;
  register: (values: RegisterRequest) => Promise<AuthSession>;
  logout: () => Promise<void>;
  retryRestore: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>(() =>
    getAccessToken() ? 'authenticated' : 'restoring',
  );
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  // Follow the token: it can also end outside React (a failed refresh during a request).
  useEffect(
    () =>
      onSessionChange((token) => {
        setStatus(token ? 'authenticated' : 'anonymous');
        if (!token) queryClient.clear(); // never show one user's cached data to the next
      }),
    [queryClient],
  );

  // On start: a valid refresh cookie means the user is still logged in. (React's
  // StrictMode runs this twice in development; single-flight makes that one request.)
  useEffect(() => {
    if (getAccessToken()) return;
    let active = true;
    refreshAccessToken().then(
      (token) => active && setStatus(token ? 'authenticated' : 'anonymous'),
      () => active && setStatus('unavailable'),
    );
    return () => {
      active = false;
    };
  }, [restoreAttempt]);

  const startSession = useCallback(
    (session: AuthSession) => {
      queryClient.clear();
      setAccessToken(session.accessToken);
      return session;
    },
    [queryClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      login: async (body) => startSession(await unwrap(api.POST('/api/v1/auth/login', { body }))),
      register: async (body) =>
        startSession(await unwrap(api.POST('/api/v1/auth/register', { body }))),
      logout: async () => {
        try {
          await unwrap(api.POST('/api/v1/auth/logout'));
        } finally {
          setAccessToken(null); // end the session locally even if the request failed
        }
      },
      retryRestore: () => {
        setStatus('restoring');
        setRestoreAttempt((n) => n + 1);
      },
    }),
    [status, startSession],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}

export function useAuth(): AuthContextValue {
  const value = use(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** GET /auth/me: the user, profile and onboarding state (cached by TanStack Query). */
export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => unwrap(api.GET('/api/v1/auth/me')),
  });
}

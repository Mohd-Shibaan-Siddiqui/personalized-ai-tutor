/**
 * Every endpoint that requires login. Add new ones here as they are built: the
 * security test checks each returns 401 without a valid token, and the contract test
 * checks each is documented as requiring the bearer token.
 */
export const PROTECTED: { method: 'get' | 'put' | 'post' | 'delete'; path: string }[] = [
  { method: 'get', path: '/api/v1/auth/me' },
  { method: 'get', path: '/api/v1/profile' },
  { method: 'put', path: '/api/v1/profile' },
  { method: 'post', path: '/api/v1/profile/onboarding/complete' },
];

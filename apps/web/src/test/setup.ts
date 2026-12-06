import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { resetSessionForTests } from '../lib/authSession';
import { resetMockDb } from '../mocks/db';
import { server } from './server';

// 'error': a request without a handler fails the test instead of silently hanging.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockDb();
  resetSessionForTests();
});
afterAll(() => server.close());

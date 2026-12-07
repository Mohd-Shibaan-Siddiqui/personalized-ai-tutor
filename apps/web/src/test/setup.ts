import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { resetSessionForTests } from '../lib/authSession';
import { resetMockDb } from '../mocks/db';
import { server } from './server';

// jsdom has no layout engine, so it lacks ResizeObserver, which React Flow (the
// prerequisite graph) needs. A no-op is enough: tests check the text list next to the
// picture, and the drawing itself is checked in a real browser by the E2E test.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// 'error': a request without a handler fails the test instead of silently hanging.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockDb();
  resetSessionForTests();
});
afterAll(() => server.close());

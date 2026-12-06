// Vite dev server, build and unit-test config for the React app.
//
// The dev server PROXIES /api and /health to the Node API (localhost:4000), so the
// browser only ever talks to one origin (localhost:5173). That keeps the refresh
// cookie first-party and avoids CORS entirely (phase-1-plan P1-3). Production serves
// web and API from one origin too.
//
// `npm run dev:mock` (mode "mock") runs the whole UI against MSW mocks instead,
// with no backend needed (src/mocks).
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { msw } from 'msw/vite';
import { defineConfig } from 'vitest/config';

const API_TARGET = process.env.API_PROXY_TARGET ?? 'http://localhost:4000';

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    tailwindcss(),
    // Dev server only: serves mockServiceWorker.js for mock mode (src/mocks starts it).
    // Left out of `vite build`, so production never ships the mock worker.
    ...(command === 'serve' ? [msw({ mode: 'worker-only' })] : []),
  ],
  server: {
    port: 5173,
    strictPort: true, // WEB_ORIGIN in the API's .env must match this exact port
    proxy: {
      '/api': { target: API_TARGET },
      '/health': { target: API_TARGET },
    },
  },
  test: {
    // Unit tests only; e2e/ is Playwright's (npm run test:e2e).
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['src/test/setup.ts'],
    restoreMocks: true,
  },
}));

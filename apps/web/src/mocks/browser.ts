// Starts the mock API in the browser (mock mode only; see main.tsx).
import { setupWorker } from 'msw/browser';
import { handlers } from './handlers';

export async function startMockApi(): Promise<void> {
  await setupWorker(...handlers).start({
    onUnhandledFrame: 'bypass', // let Vite's own requests (modules, images) through
  });
  console.info('[mock API] running. Demo login: demo@student.local / demo-student-2026');
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from './app/providers';
import { createQueryClient } from './app/queryClient';
import { routes } from './app/routes';
import './index.css';

// Mock mode (`npm run dev:mock` or VITE_API_MOCK=true): MSW answers every API call in
// the browser, so the UI runs without the backend. Both conditions are replaced by
// constants at build time, so production bundles contain no mock code.
const useMocks = import.meta.env.MODE === 'mock' || import.meta.env.VITE_API_MOCK === 'true';

async function start() {
  if (useMocks) {
    const { startMockApi } = await import('./mocks/browser');
    await startMockApi();
  }
  const root = document.getElementById('root');
  if (!root) throw new Error('index.html is missing <div id="root">');
  createRoot(root).render(
    <StrictMode>
      <AppProviders client={createQueryClient()}>
        <RouterProvider router={createBrowserRouter(routes)} />
      </AppProviders>
    </StrictMode>,
  );
}

void start();

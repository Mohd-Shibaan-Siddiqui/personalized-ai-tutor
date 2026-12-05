import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { db, DEMO_STUDENT } from '../mocks/db';
import { renderApp } from '../test/renderApp';
import { safeReturnTo } from './guards';

function demoUserWithSession({ onboarded }: { onboarded: boolean }) {
  const user = db.findByEmail(DEMO_STUDENT.email)!;
  db.update((s) => {
    s.sessionUserId = user.id;
    user.profile.onboardingCompletedAt = onboarded ? '2026-12-01T10:00:00.000Z' : null;
  });
}

describe('safeReturnTo (open-redirect protection)', () => {
  it.each([
    ['/settings', '/settings'],
    ['/settings?tab=profile', '/settings?tab=profile'],
    [null, '/'],
    ['https://evil.example', '/'],
    ['//evil.example', '/'],
    ['/\\evil.example', '/'],
    ['javascript:alert(1)', '/'],
  ])('%s -> %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });
});

describe('route guards', () => {
  it('logged out: a protected page redirects to login with a return URL', async () => {
    const app = renderApp('/settings');
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(app.location()).toBe('/login?returnTo=%2Fsettings');
  });

  it('shows a loading state while the session is being restored', () => {
    renderApp('/');
    expect(screen.getByRole('status')).toHaveTextContent('Loading your session');
  });

  it('a valid refresh cookie restores the session (a reload stays logged in)', async () => {
    demoUserWithSession({ onboarded: true });
    const app = renderApp('/settings');
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(app.location()).toBe('/settings');
  });

  it('not onboarded yet: the app sends the user to onboarding', async () => {
    demoUserWithSession({ onboarded: false });
    const app = renderApp('/');
    expect(await screen.findByRole('heading', { name: /Step 1 of 4/ })).toBeInTheDocument();
    expect(app.location()).toBe('/onboarding');
  });

  it('already onboarded: /onboarding goes to the dashboard', async () => {
    demoUserWithSession({ onboarded: true });
    const app = renderApp('/onboarding');
    await waitFor(() => expect(app.location()).toBe('/'));
  });

  it('logged in: /login goes on to the returnTo page', async () => {
    demoUserWithSession({ onboarded: true });
    const app = renderApp('/login?returnTo=%2Fsettings');
    await waitFor(() => expect(app.location()).toBe('/settings'));
  });

  it('module links are disabled until their phase', async () => {
    demoUserWithSession({ onboarded: true });
    renderApp('/');
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(nav).toHaveTextContent('LearnPhase 4');
    expect(screen.queryByRole('link', { name: /Learn/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });
});

// The Phase 1 golden path in the UI: register -> onboarding -> dashboard -> logout.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getAccessToken } from '../../lib/authSession';
import { db } from '../../mocks/db';
import { renderApp } from '../../test/renderApp';

async function registerAsha(user: ReturnType<typeof userEvent.setup>) {
  const app = renderApp('/register');
  await user.type(await screen.findByLabelText('Full name'), 'Asha Rao');
  await user.type(screen.getByLabelText('Email'), 'Asha@Example.com');
  await user.type(screen.getByLabelText('Password'), 'correct horse battery');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await screen.findByRole('heading', { name: /Step 1 of 4: Your profile/ });
  return app;
}

describe('onboarding wizard', () => {
  it('register -> steps 1-4 (saving each) -> dashboard -> logout', async () => {
    const user = userEvent.setup();
    const app = await registerAsha(user);
    expect(app.location()).toBe('/onboarding');

    // Step 1: degree program is required; the time zone is pre-filled from the browser.
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText(/Enter your degree program/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Degree program'), 'B.Tech CSE');
    await user.type(screen.getByLabelText('College or university (optional)'), 'NIT Example');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));

    // Steps 2 and 3 are placeholders in Phase 1.
    expect(await screen.findByRole('heading', { name: /Step 2 of 4/ })).toHaveFocus();
    expect(screen.getByText(/Coming in the next update/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByRole('heading', { name: /Step 3 of 4/ });
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 4: preferences, including the cross-field rule.
    await screen.findByRole('heading', { name: /Step 4 of 4/ });
    await user.click(screen.getByLabelText(/Intermediate/));
    const daily = screen.getByLabelText('Daily limit (minutes)');
    await user.clear(daily);
    await user.type(daily, '30');
    await user.click(screen.getByRole('button', { name: 'Finish setup' }));
    expect(
      await screen.findByText('The daily limit must fit at least one study session'),
    ).toBeInTheDocument();
    await user.clear(daily);
    await user.type(daily, '180');
    await user.click(screen.getByRole('button', { name: 'Finish setup' }));

    // Done: dashboard, and the data was saved on the (mock) server.
    expect(await screen.findByRole('heading', { name: 'Welcome, Asha' })).toBeInTheDocument();
    expect(app.location()).toBe('/');
    const saved = db.findByEmail('asha@example.com')!.profile;
    expect(saved).toMatchObject({
      degreeProgram: 'B.Tech CSE',
      institution: 'NIT Example',
      defaultExplanationLevel: 'INTERMEDIATE',
      maxDailyStudyMinutes: 180,
    });
    expect(saved.onboardingCompletedAt).not.toBeNull();

    // Logout ends the session and returns to the login page.
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
    expect(getAccessToken()).toBeNull();
    expect(db.state.sessionUserId).toBeNull();
  });

  it('Back returns to the previous step', async () => {
    const user = userEvent.setup();
    await registerAsha(user);
    await user.type(screen.getByLabelText('Degree program'), 'B.Sc Physics');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: /Step 1 of 4/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Degree program')).toHaveValue('B.Sc Physics');
  });

  it('the step list marks the current step for screen readers', async () => {
    const user = userEvent.setup();
    await registerAsha(user);
    const steps = within(screen.getByRole('list', { name: 'Setup steps' })).getAllByRole(
      'listitem',
    );
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).not.toHaveAttribute('aria-current');
  });
});

// The Phase 1 golden path in the UI: register -> onboarding -> dashboard -> logout.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { getAccessToken } from '../../lib/authSession';
import { db } from '../../mocks/db';
import { currentAcademicYear } from '../../lib/time';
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
  // The whole wizard typed key by key: slower than the default 5 s limit.
  it(
    'register -> steps 1-4 (saving each) -> dashboard -> logout',
    { timeout: 20_000 },
    async () => {
      const user = userEvent.setup();
      const app = await registerAsha(user);
      expect(app.location()).toBe('/onboarding');

      // Step 1: degree program is required; the time zone is pre-filled from the browser.
      await user.click(screen.getByRole('button', { name: 'Save and continue' }));
      expect(await screen.findByText(/Enter your degree program/)).toBeInTheDocument();
      await user.type(screen.getByLabelText('Degree program'), 'B.Tech CSE');
      await user.type(screen.getByLabelText('College or university (optional)'), 'NIT Example');
      // Chosen explicitly: the default comes from the machine's zone, which differs in CI.
      await user.selectOptions(screen.getByLabelText('Time zone'), 'Asia/Kolkata');
      await user.click(screen.getByRole('button', { name: 'Save and continue' }));

      // Step 2: the course, then subjects. Continue stays disabled until a subject exists.
      expect(
        await screen.findByRole('heading', { name: /Step 2 of 4: Course and subjects/ }),
      ).toHaveFocus();
      await user.click(await screen.findByRole('button', { name: 'Save course' }));
      expect(await screen.findByText('Enter a name for the course')).toBeInTheDocument();
      await user.type(screen.getByLabelText('Course'), 'B.Tech CSE, Semester 5');
      await user.type(screen.getByLabelText('Semester'), '5');
      expect(screen.getByLabelText('Academic year')).toHaveValue(currentAcademicYear());
      await user.click(screen.getByRole('button', { name: 'Save course' }));

      expect(await screen.findByText(/Add at least one subject to continue/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
      await user.type(await screen.findByLabelText('Subject name'), 'Database Management Systems');
      await user.type(screen.getByLabelText('Code (optional)'), 'CS501');
      await user.selectOptions(
        screen.getByLabelText('How well do you know it?'),
        'Studied a little',
      );
      await user.click(screen.getByRole('button', { name: 'Add subject' }));
      const subjects = await screen.findByRole('list', { name: 'Subjects' });
      expect(within(subjects).getByText('Database Management Systems')).toBeInTheDocument();
      expect(screen.getByLabelText('Subject name')).toHaveValue(''); // ready for the next one

      // The server's duplicate-name answer (409) appears under the name field.
      await user.type(screen.getByLabelText('Subject name'), 'database management systems');
      await user.click(screen.getByRole('button', { name: 'Add subject' }));
      expect(
        await screen.findByText('A subject with this name already exists'),
      ).toBeInTheDocument();
      await user.clear(screen.getByLabelText('Subject name'));
      await user.type(screen.getByLabelText('Subject name'), 'Computer Networks');
      await user.click(screen.getByRole('button', { name: 'Add subject' }));
      await within(subjects).findByText('Computer Networks');
      await user.click(screen.getByRole('button', { name: 'Continue' }));

      // Step 3 (optional): an exam, entered in the student's time zone and stored in UTC.
      await screen.findByRole('heading', { name: /Step 3 of 4: Upcoming exams/ });
      const dbms = screen.getByRole('region', { name: 'Database Management Systems' });
      await user.type(within(dbms).getByLabelText('Exam title'), 'DBMS End-Semester');
      await user.type(within(dbms).getByLabelText('Date'), '2026-12-01');
      await user.clear(within(dbms).getByLabelText('Start time'));
      await user.type(within(dbms).getByLabelText('Start time'), '10:00');
      await user.type(within(dbms).getByLabelText('Total marks (optional)'), '70');
      await user.click(within(dbms).getByRole('button', { name: 'Add exam' }));
      expect(await within(dbms).findByText('DBMS End-Semester')).toBeInTheDocument();
      expect(
        within(dbms).getByText(/1 Dec,? 2026, 10:00 · 70 marks · Whole subject/),
      ).toBeInTheDocument();
      const user1 = db.findByEmail('asha@example.com')!;
      expect(db.state.exams.find((e) => e.userId === user1.id)).toMatchObject({
        startsAt: '2026-12-01T04:30:00.000Z', // 10:00 in Asia/Kolkata
        totalMarks: 70,
      });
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
    },
  );

  it('Back returns to the previous step', async () => {
    const user = userEvent.setup();
    await registerAsha(user);
    await user.type(screen.getByLabelText('Degree program'), 'B.Sc Physics');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: /Step 1 of 4/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Degree program')).toHaveValue('B.Sc Physics');
  });

  it('if the subject is gone when finishing, the server sends the student back to step 2', async () => {
    const user = userEvent.setup();
    await registerAsha(user);
    await user.type(screen.getByLabelText('Degree program'), 'B.Tech CSE');
    await user.click(screen.getByRole('button', { name: 'Save and continue' }));
    await user.type(await screen.findByLabelText('Course'), 'B.Tech CSE, Semester 5');
    await user.type(screen.getByLabelText('Semester'), '5');
    await user.click(screen.getByRole('button', { name: 'Save course' }));
    await user.type(await screen.findByLabelText('Subject name'), 'DBMS');
    await user.click(screen.getByRole('button', { name: 'Add subject' }));
    await screen.findByText('DBMS');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(await screen.findByRole('button', { name: 'Continue' })); // skip exams
    await screen.findByRole('heading', { name: /Step 4 of 4/ });

    db.state.subjects = []; // e.g. deleted in another tab meanwhile
    await user.click(screen.getByRole('button', { name: 'Finish setup' }));
    expect(await screen.findByRole('heading', { name: /Step 2 of 4/ })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Please finish the setup first.');
    expect(db.findByEmail('asha@example.com')!.profile.onboardingCompletedAt).toBeNull();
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

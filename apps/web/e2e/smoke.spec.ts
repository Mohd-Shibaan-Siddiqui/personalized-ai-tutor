// Golden-path smoke test (phase-1-plan § 12 and § 14, phase-2-plan § 10): the whole stack,
// in a real browser. register → onboarding (profile, course + subject, exam, preferences)
// → subject page: topics, a prerequisite, the graph → reload (still logged in, data kept)
// → logout → log in again.
import { expect, test, type Page } from '@playwright/test';

/** Uncaught exceptions in the page. (Console noise such as the expected 401 when the
 * app checks for a session at startup is not an error, so console logs aren't used.) */
function collectPageErrors(page: Page): Error[] {
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  return errors;
}

test('the stack is up: API, database and AI service (mock)', async ({ request }) => {
  // Goes through the web server's proxy, like the browser does.
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'ok', db: 'ok', ai: 'ok' });
});

test('a new student registers, onboards, stays logged in, logs out and back in', async ({
  page,
}) => {
  const pageErrors = collectPageErrors(page);
  // Unique per run: the test database keeps users until the API tests wipe it.
  const email = `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
  const password = 'e2e-correct-horse-42';

  await test.step('register', async () => {
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
    await page.getByLabel('Full name').fill('Asha Verma');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL('/onboarding');
  });

  await test.step('onboarding step 1: profile', async () => {
    await expect(page.getByRole('heading', { name: 'Step 1 of 4: Your profile' })).toBeVisible();
    await expect(page.getByLabel('Full name')).toHaveValue('Asha Verma');
    await expect(page.getByLabel('Time zone')).toHaveValue('Asia/Kolkata'); // detected
    await page.getByLabel('Degree program').fill('B.Tech Computer Science');
    await page.getByRole('button', { name: 'Save and continue' }).click();
  });

  await test.step('onboarding step 2: course and subject', async () => {
    await expect(page.getByRole('heading', { name: /Step 2 of 4/ })).toBeVisible();
    await page.getByLabel('Course').fill('B.Tech CSE, Semester 5');
    await page.getByLabel('Semester').fill('5');
    await page.getByRole('button', { name: 'Save course' }).click();
    await page.getByLabel('Subject name').fill('Database Management Systems');
    await page.getByLabel('Code (optional)').fill('CS501');
    await page.getByRole('button', { name: 'Add subject' }).click();
    await expect(page.getByRole('list', { name: 'Subjects' })).toContainText('CS501');
    await page.getByRole('button', { name: 'Continue' }).click();
  });

  await test.step('onboarding step 3: an exam in the student time zone', async () => {
    await expect(page.getByRole('heading', { name: /Step 3 of 4/ })).toBeVisible();
    await page.getByLabel('Exam title').fill('DBMS End-Semester');
    await page.getByLabel('Date').fill('2026-12-01');
    await page.getByLabel('Start time').fill('10:00');
    await page.getByRole('button', { name: 'Add exam' }).click();
    await expect(page.getByRole('list', { name: 'Exams' })).toContainText('10:00');
    await page.getByRole('button', { name: 'Continue' }).click();
  });

  await test.step('onboarding step 4: preferences, finish', async () => {
    await expect(
      page.getByRole('heading', { name: 'Step 4 of 4: Study preferences' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Finish setup' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Welcome, Asha' })).toBeVisible();
  });

  await test.step('subject page: topics, a prerequisite and the graph', async () => {
    await page.getByRole('link', { name: /Database Management Systems/ }).click();
    await expect(
      page.getByRole('heading', { name: /Database Management Systems/, level: 1 }),
    ).toBeVisible();
    await page.getByLabel('New unit title').fill('Relational Model');
    await page.getByRole('button', { name: 'Add unit' }).click();
    const unit = page.getByRole('region', { name: 'Unit 1: Relational Model' });
    for (const title of ['Keys', 'Normalization']) {
      await unit.getByLabel('New topic in unit 1').fill(title);
      await unit.getByRole('button', { name: 'Add topic' }).click();
      await expect(unit.getByText(title, { exact: true })).toBeVisible();
    }
    await unit.getByRole('button', { name: 'Details of Normalization' }).click();
    await unit.getByLabel('Topic to learn first').selectOption({ label: 'Keys' });
    await unit.getByRole('button', { name: 'Add prerequisite' }).click();
    await expect(unit.getByRole('list', { name: 'Prerequisites of Normalization' })).toContainText(
      'Keys',
    );

    await page.getByRole('tab', { name: 'Prerequisite graph' }).click();
    // React Flow draws both topics and one arrow between them, Keys left of Normalization.
    const graph = page.getByRole('group', { name: /Prerequisite graph/ });
    const keys = graph.locator('.react-flow__node', { hasText: 'Keys' });
    const normalization = graph.locator('.react-flow__node', { hasText: 'Normalization' });
    await expect(keys).toBeVisible();
    await expect(normalization).toBeVisible();
    await expect(graph.locator('.react-flow__edge')).toHaveCount(1);
    const [k, n] = [await keys.boundingBox(), await normalization.boundingBox()];
    expect(k!.x).toBeLessThan(n!.x);
    await normalization.click(); // → the Topics tab, with Normalization highlighted
    await expect(page.locator('[data-highlighted]')).toContainText('Normalization');
  });

  await test.step('reload: the session survives (refresh cookie, token kept in memory only)', async () => {
    await page.reload();
    // The tree came from the database, not from the page's memory.
    await expect(page.getByRole('region', { name: 'Unit 1: Relational Model' })).toContainText(
      'Normalization',
    );
    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome, Asha' })).toBeVisible();
    // The access token must not be stored where page scripts could steal it later.
    const stored = await page.evaluate(() =>
      JSON.stringify({ ...localStorage, ...sessionStorage }),
    );
    expect(stored).not.toMatch(/eyJ/); // JWTs start with "eyJ"
  });

  await test.step('log out: protected pages send you to the login page', async () => {
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL('/login');
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/login/);
    // ...and a reload doesn't bring the session back (the refresh token was revoked).
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Log in' })).toBeVisible();
  });

  await test.step('log in again: onboarding is done, so straight to the dashboard', async () => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByRole('heading', { name: 'Welcome, Asha' })).toBeVisible();
  });

  expect(pageErrors, 'uncaught errors in the page').toEqual([]);
});

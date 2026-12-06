// Golden-path smoke test (phase-1-plan § 12 and § 14): the whole stack, in a real browser.
// register → onboarding (steps 1–4) → reload (still logged in) → logout → log in again.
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

  await test.step('onboarding steps 2 and 3: placeholders until Phase 2', async () => {
    await expect(page.getByRole('heading', { name: /Step 2 of 4/ })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: /Step 3 of 4/ })).toBeVisible();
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

  await test.step('reload: the session survives (refresh cookie, token kept in memory only)', async () => {
    await page.reload();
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

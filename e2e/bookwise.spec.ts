import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
const password = 'BookWiseE2E123!';
async function signup(page: Page) {
  const slug = 'e2e-' + randomUUID().slice(0, 12);
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Demo Owner');
  await page.getByLabel('Email', { exact: true }).fill(slug + '@example.test');
  await page.getByLabel('Password (at least 10 characters)').fill(password);
  await page.getByLabel('Business name').fill('E2E Studio');
  await page.getByLabel('Booking address').fill(slug);
  await page.getByRole('button', { name: 'Create free account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to BookWise' })).toBeVisible();
  return slug;
}
async function setup(page: Page) {
  await page.getByRole('link', { name: 'Continue setup' }).click();
  await expect(page.getByText('No records yet.', { exact: true })).toBeVisible();
  await page.getByLabel('Service name', { exact: true }).fill('Consultation');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Consultation', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  const section = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Assign a service', exact: true }) })
    .last();
  await section.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(section.getByRole('status')).toContainText('Changes saved');
}
function bookingDate() {
  const date = new Date();
  date.setDate(date.getDate() + 5);
  while ([0, 6].includes(date.getDay())) date.setDate(date.getDate() + 1);
  return date.toLocaleDateString('en-CA');
}
async function prepareBooking(page: Page, slug: string, email: string) {
  await page.goto('/b/' + slug);
  await expect(page.getByRole('heading', { name: 'Choose a service' })).toBeVisible();
  await expect(page.getByLabel('Choose a service').locator('option')).toHaveCount(2);
  await page.getByLabel('Choose a service').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Continue to staff' }).click();
  await expect(page.getByRole('heading', { name: 'Choose your professional' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to date and time' }).click();
  await page.getByLabel('Choose a date').fill(bookingDate());
  const slots = page.getByRole('group', { name: 'Available times' }).getByRole('button');
  await expect(slots.first()).toBeVisible();
  await slots.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(slots.nth(1)).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Continue to details' }).click();
  await page.getByLabel('Full name').fill('Priya Sharma');
  await page.getByLabel('Email address', { exact: true }).fill(email);
  await page.getByRole('button', { name: 'Review booking' }).click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
}
test('business signup, onboarding, mobile public booking and real Mailpit email', async ({
  page,
  browser,
  request,
}) => {
  const landing = await page.goto('/');
  expect(landing?.headers()['referrer-policy']).toBe('no-referrer');
  expect(landing?.headers()['x-frame-options']).toBe('DENY');
  await expect(page.getByRole('link', { name: 'Sign up your business' })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const slug = await signup(page);
  await setup(page);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const guest = await context.newPage();
  const email = slug + '-guest@example.test';
  await prepareBooking(guest, slug, email);
  expect(
    await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await guest.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(guest.getByRole('heading', { name: 'You’re booked.' })).toBeVisible();
  await expect
    .poll(
      async () => {
        const response = await request.get('http://localhost:8025/api/v1/search', {
          params: { query: 'to:' + email },
        });
        expect(response.ok()).toBeTruthy();
        const body = (await response.json()) as { messages: { Subject: string }[] };
        return body.messages.some((m) => /confirm|booking|appointment/i.test(m.Subject));
      },
      { timeout: 45000 },
    )
    .toBe(true);
  await guest.getByRole('link', { name: 'Manage your booking' }).click();
  await expect(guest.getByRole('heading', { name: 'Your appointment' })).toBeVisible();
  expect(
    await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
  await context.close();
});
test('two independent browsers race for one slot: exactly one wins', async ({ page, browser }) => {
  const slug = await signup(page);
  await setup(page);
  const a = await browser.newContext(),
    b = await browser.newContext();
  const first = await a.newPage(),
    second = await b.newPage();
  await Promise.all([
    prepareBooking(first, slug, slug + '-a@example.test'),
    prepareBooking(second, slug, slug + '-b@example.test'),
  ]);
  const responses = [
    first.waitForResponse((r) => r.url().includes('appointment.publicBook')),
    second.waitForResponse((r) => r.url().includes('appointment.publicBook')),
  ];
  await Promise.all([
    first.getByRole('button', { name: 'Confirm booking' }).click(),
    second.getByRole('button', { name: 'Confirm booking' }).click(),
  ]);
  const results = await Promise.all(responses);
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
  const winner = results[0]!.status() === 200 ? first : second,
    loser = winner === first ? second : first;
  await expect(winner.getByRole('heading', { name: 'You’re booked.' })).toBeVisible();
  await expect(loser.getByRole('alert').filter({ hasText: /slot|available|taken/i })).toBeVisible();
  await a.close();
  await b.close();
});
test('upgrade FREE to PRO through the local simulated checkout and signed worker event', async ({
  page,
}) => {
  await signup(page);
  await page.getByRole('link', { name: 'Billing', exact: true }).click();
  await page.getByRole('button', { name: 'Try simulated PRO checkout' }).click();
  await expect(page.getByRole('heading', { name: 'BookWise PRO' })).toBeVisible();
  await page.getByRole('button', { name: 'Pay successfully' }).click();
  await expect(page.getByText('Payment simulated successfully.', { exact: false })).toBeVisible();
  await page.getByRole('link', { name: 'Return to billing' }).click();
  await expect(page.getByRole('heading', { name: /PRO/ })).toBeVisible({ timeout: 45000 });
});

test('seeded dashboard pages and customer portal remain usable in dark mode and on mobile', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('admin@lotus-wellness.demo');
  await page.getByLabel('Password', { exact: true }).fill('BookWiseDemo123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Appointments', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  for (const [path, heading] of [
    ['analytics', 'Business analytics'],
    ['invoices', 'Invoices'],
    ['billing', 'Billing & plans'],
    ['developers', 'Developers'],
    ['notifications', 'Notification delivery log'],
    ['setup', 'Business setup'],
  ]) {
    await page.goto('/app/' + path);
    await expect(page.getByRole('heading', { name: heading!, exact: true })).toBeVisible();
    await expect(page.locator('[role="status"]').filter({ hasText: /Loading/ })).toHaveCount(0);
    await expect(
      page.getByRole('alert').filter({ hasText: /could not|went wrong|unavailable/i }),
    ).toHaveCount(0);
    if (path === 'analytics') {
      await expect(page.getByRole('heading', { name: 'Paid revenue', exact: true })).toBeVisible();
      await page.screenshot({ path: 'work/phase9-analytics-dark.png', fullPage: true });
    }
  }
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill('customer@lotus-wellness.demo');
  await page.getByLabel('Password', { exact: true }).fill('BookWiseDemo123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(new URL(page.url()).origin).toBe('http://127.0.0.1:3100');
  await expect(page.getByText('No appointments in this period.', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('alert').filter({ hasText: /could not|failed|unavailable/i }),
  ).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Your appointments' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: 'work/phase9-customer-mobile.png', fullPage: true });
});

test('capture public redesign review screenshots', async ({ page }) => {
  await mkdir('docs/screenshots', { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('bookwise-theme', 'light');
    document.documentElement.dataset.theme = 'light';
  });
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'More time for the work you love.' }),
  ).toBeVisible();
  await page.screenshot({
    path: 'docs/screenshots/landing.png',
    fullPage: true,
    animations: 'disabled',
  });

  await page.goto('/b/lotus-wellness');
  await expect(page.getByLabel('Choose a service')).toBeVisible();
  await page.screenshot({
    path: 'docs/screenshots/booking-desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: 'docs/screenshots/booking-mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({
    path: 'docs/screenshots/booking-mobile-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByLabel('Choose a service').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Continue to staff' }).click();
  await page.getByRole('button', { name: 'Continue to date and time' }).click();
  await page.getByLabel('Choose a date').fill(bookingDate());
  const reviewSlots = page.getByRole('group', { name: 'Available times' }).getByRole('button');
  await expect(reviewSlots.first()).toBeVisible();
  await reviewSlots.first().click();
  await page.getByRole('button', { name: 'Continue to details' }).click();
  await page.getByLabel('Full name').fill('Priya Sharma');
  await page.getByLabel('Email address', { exact: true }).fill('priya@example.test');
  await page.getByRole('button', { name: 'Review booking' }).click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  await page.screenshot({
    path: 'docs/screenshots/booking-review.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('capture admin redesign review screenshots', async ({ page }) => {
  await mkdir('docs/screenshots', { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/login');
  await expect(page.getByLabel('Email', { exact: true })).toBeEnabled();
  await page.getByLabel('Email', { exact: true }).fill('admin@lotus-wellness.demo');
  await page.getByLabel('Password', { exact: true }).fill('BookWiseDemo123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Appointments', exact: true })).toBeVisible();
  await expect(page.getByLabel('Active business').locator('option').first()).toContainText(
    'Lotus Wellness',
    { timeout: 45000 },
  );
  const calendarDate = new Date();
  calendarDate.setDate(calendarDate.getDate() - 28);
  await page.getByLabel('Calendar date').fill(calendarDate.toLocaleDateString('en-CA'));
  await page.getByLabel('Calendar view').selectOption('7');
  await expect(page.locator('[role="status"]').filter({ hasText: /Loading/ })).toHaveCount(0, {
    timeout: 45000,
  });
  await expect(page.locator('main article').first()).toBeVisible();
  await page.getByRole('heading', { name: 'Appointments', exact: true }).click();
  await page.screenshot({
    path: 'docs/screenshots/calendar.png',
    fullPage: true,
    animations: 'disabled',
  });

  await page.goto('/app/billing');
  await expect(page.getByRole('heading', { name: 'Billing & plans', exact: true })).toBeVisible({
    timeout: 45000,
  });
  await expect(page.getByRole('heading', { name: 'Free', exact: true })).toBeVisible({
    timeout: 45000,
  });
  await expect(page.getByRole('heading', { name: 'Pro', exact: true })).toBeVisible();
  await expect(page.getByText('Loading history…', { exact: true })).toHaveCount(0, {
    timeout: 45000,
  });
  await page.screenshot({
    path: 'docs/screenshots/billing.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({
    path: 'docs/screenshots/billing-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Switch to light mode' }).click();

  await page.goto('/app/analytics');
  await expect(
    page.getByRole('heading', { name: 'Business analytics', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Paid revenue', exact: true })).toBeVisible({
    timeout: 45000,
  });
  await expect(page.locator('[role="status"]').filter({ hasText: /Loading/ })).toHaveCount(0, {
    timeout: 45000,
  });
  await page.screenshot({
    path: 'docs/screenshots/analytics.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({
    path: 'docs/screenshots/analytics-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
});

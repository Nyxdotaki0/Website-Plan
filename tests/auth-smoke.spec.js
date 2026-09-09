import { test, expect } from '@playwright/test';
const email = process.env.NULLVERSE_TEST_EMAIL;
const password = process.env.NULLVERSE_TEST_PASSWORD;

test('authenticated beta smoke test', async ({ page }) => {
  test.skip(!email || !password, 'Set NULLVERSE_TEST_EMAIL and NULLVERSE_TEST_PASSWORD for authenticated smoke tests.');
  await page.goto('/login.html');
  const emailInput = page.locator('input[type="email"]').first();
  const passwordInput = page.locator('input[type="password"]').first();
  await emailInput.fill(email);
  await passwordInput.fill(password);
  const submit = page.locator('button[type="submit"]').first();
  await submit.click();
  await page.waitForTimeout(1500);
  expect(page.url()).not.toContain('error');
});

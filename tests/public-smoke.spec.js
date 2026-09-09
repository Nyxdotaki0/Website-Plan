import { test, expect } from '@playwright/test';

for (const route of ['login.html','creator-gallery.html','literature.html','contact.html','terms.html','privacy.html']) {
  test(`${route} loads without a fatal browser error`, async ({ page }) => {
    const fatal = [];
    page.on('pageerror', e => fatal.push(e.message));
    const response = await page.goto(`/${route}`, { waitUntil: 'domcontentloaded' });
    expect(response?.status() || 200).toBeLessThan(500);
    await page.waitForTimeout(400);
    expect(fatal).toEqual([]);
  });
}

test('pages do not create obvious horizontal overflow', async ({ page }) => {
  await page.goto('/login.html', { waitUntil: 'domcontentloaded' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(4);
});

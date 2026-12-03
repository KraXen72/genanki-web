import { expect, test } from '@playwright/test';

// Audio is not part of these checks: recordings stream from Tatoeba at answer time.
test.beforeEach(async ({ page }) => {
  await page.route('https://audio.tatoeba.org/**', (route) => route.abort());
});

test('a new device chooses a level, reads a sentence, and keeps its progress', async ({ page }) => {
  await page.goto('./reader.html');
  const settings = page.getByRole('dialog');
  await expect(settings).toBeVisible();

  await settings.getByRole('radio', { name: '2' }).click();
  await settings.getByRole('button', { name: 'Close settings' }).first().click();
  await expect(page.getByText('Level 2')).toBeVisible();

  const sentence = page.locator('.reader-sentence');
  await expect(sentence).toBeVisible();
  await expect(sentence).not.toContainText('́');

  await page.getByRole('button', { name: 'Show answer' }).click();
  await expect(page.locator('.reader-latin').first()).toHaveText(/[a-zščžáéíóúý]/);
  await page.getByText('Translation').click();

  await page.getByRole('button', { name: 'Good' }).click();
  await expect(page.getByText('1 today')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show answer' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText('Level 2')).toBeVisible();
  await expect(page.getByText('1 today')).toBeVisible();
});

test('keyboard shortcuts reveal and answer', async ({ page }) => {
  await page.goto('./reader.html');
  await page.getByRole('dialog').getByRole('button', { name: 'Close settings' }).first().click();
  await expect(page.locator('.reader-sentence')).toBeVisible();

  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Again' })).toBeVisible();
  await page.keyboard.press('1');
  await expect(page.getByText('1 today')).toBeVisible();
});

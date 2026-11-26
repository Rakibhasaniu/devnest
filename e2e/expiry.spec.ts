import { test, expect } from '@playwright/test';
import { A, addItem, builder, cartItems, gotoApp, optionRow, setOption } from './helpers';

test('7. reservation expires after 5:00 server time -> read-only, Remove only, stock released (TC-15, D3)', async ({ page }) => {
  await page.clock.install();
  await gotoApp(page);
  await addItem(page, A);
  const item = cartItems(page).first();
  await expect(item.locator('.timer')).toHaveText(/^Held 4:[45]\d$/);

  await item.getByRole('button', { name: 'Edit' }).click();
  const b = builder(page);
  await expect(b.getByRole('heading', { name: /^Editing / })).toBeVisible();
  await setOption(page, 'Chicken Sausage', 2);

  await page.clock.fastForward('05:05');

  await expect(item.getByText('Expired — read-only')).toBeVisible();
  await expect(item.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(item.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(item.locator('.timer')).toHaveCount(0);

  await expect(b.getByText(/Reservation expired, stock released\. Your changes are kept/)).toBeVisible();
  await expect(optionRow(b, 'Chicken Sausage').locator('.count')).toHaveText('2');

  await expect
    .poll(async () => page.evaluate(async () => (await (await fetch('/api/stock')).json()).remaining.egg as number))
    .toBe(10);

  await b.getByRole('button', { name: 'Add as new item' }).click();
  await b.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(cartItems(page)).toHaveCount(2);

  await cartItems(page).filter({ hasText: 'Expired — read-only' }).getByRole('button', { name: 'Remove' }).click();
  await expect(cartItems(page)).toHaveCount(1);
  await expect(cartItems(page).first().locator('.timer')).toBeVisible();
});

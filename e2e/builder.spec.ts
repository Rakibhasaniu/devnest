import { test, expect } from '@playwright/test';
import { A, builder, configure, ddFor, gotoApp, optionRow, settlePrice } from './helpers';

test('1. menu renders from the mock API with "can add" counts; item A previews 380.00', async ({ page }) => {
  await gotoApp(page);
  const b = builder(page);
  for (const g of ['Bread', 'Eggs', 'Protein', 'Extras', 'Sauce']) await expect(b.locator('legend', { hasText: g })).toBeVisible();

  await expect(optionRow(b, 'Fried').locator('.can')).toHaveText('can add 10');
  await expect(optionRow(b, 'Omelette').locator('.can')).toHaveText('can add 5');
  await expect(optionRow(b, 'Croissant').locator('.can')).toHaveText(/can add [12]/);

  await configure(page, A);
  await expect(b.locator('ul.violations')).toHaveCount(0);
  await settlePrice(b);
  await expect(ddFor(b, /^Unit price$/)).toHaveText('৳380.00');
  await expect(b.getByRole('button', { name: 'Add to Cart' })).toBeEnabled();
});

test('2. invalid configs show violations and disable Add to Cart (TC-01/03/04)', async ({ page }) => {
  await gotoApp(page);
  const b = builder(page);
  const add = b.getByRole('button', { name: 'Add to Cart' });

  await expect(b.locator('ul.violations li').first()).toBeVisible();
  await expect(add).toBeDisabled();

  await configure(page, { Toast: 1, Fried: 1, 'Chicken Sausage': 1 });
  await expect(b.locator('ul.violations')).toContainText('Eggs total must be');
  await expect(add).toBeDisabled();

  await configure(page, { Fried: 2, Hollandaise: 1, Tofu: 1 });
  await expect(b.locator('ul.violations')).toContainText('Hollandaise requires Scrambled or Omelette');
  await expect(b.locator('ul.violations')).toContainText('Tofu cannot be combined with Chicken Sausage');
  await expect(add).toBeDisabled();

  await configure(page, { Hollandaise: 0, Tofu: 0, Toast: 0, Croissant: 1, 'Hash Brown': 1, Mushroom: 1, 'Baked Beans': 1 });
  await expect(b.locator('ul.violations')).toContainText('Extras max is 2 when Croissant is selected (you have 3)');
  await expect(add).toBeDisabled();

  await expect(b.locator('dt', { hasText: 'Unit price' })).toHaveCount(0);

  await configure(page, { 'Baked Beans': 0 });
  await expect(b.locator('ul.violations')).toHaveCount(0);
  await expect(add).toBeEnabled();
});

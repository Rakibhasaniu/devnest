import { test, expect, type Page } from '@playwright/test';
import { A, B, C, addItem, builder, cartItems, cartPanel, configure, ddFor, gotoApp, optionRow, ordersPanel, pay, setOption, settlePrice } from './helpers';

const stock = (page: Page) => page.evaluate(async () => (await (await fetch('/api/stock')).json()).remaining as Record<string, number>);

test('3. Add to Cart triple-click -> exactly one cart item, one reservation; countdown visible (TC-13)', async ({ page }) => {
  await gotoApp(page);
  await configure(page, A);
  const add = builder(page).getByRole('button', { name: 'Add to Cart' });
  await expect(add).toBeEnabled();
  await add.click({ clickCount: 3 });
  await expect(cartItems(page)).toHaveCount(1);
  await page.waitForTimeout(1000);
  await expect(cartItems(page)).toHaveCount(1);
  const s = await stock(page);
  expect(s.egg).toBe(8);
  expect(s.sausage).toBe(3);

  await expect(cartItems(page).first().locator('.timer')).toHaveText(/^Held 4:[45]\d$/);
});

test('4. B x1 + C x2 exhausts eggs; edit B respects own allocation; saved unit price 643.50', async ({ page }) => {
  await gotoApp(page);
  await addItem(page, B);
  await addItem(page, C, 2);
  const b = builder(page);
  for (const egg of ['Fried', 'Scrambled', 'Omelette']) {
    await expect(optionRow(b, egg).locator('.can')).toHaveText('out of stock');
    await expect(b.getByRole('button', { name: `add ${egg}`, exact: true })).toBeDisabled();
  }

  await cartItems(page).first().getByRole('button', { name: 'Edit' }).click();
  await expect(b.getByRole('heading', { name: /^Editing / })).toBeVisible();

  await setOption(page, 'Fried', 0);
  await setOption(page, 'Omelette', 3);
  await expect(b.getByRole('button', { name: 'add Fried', exact: true })).toBeDisabled();
  await expect(optionRow(b, 'Fried').locator('.can')).toHaveText('out of stock');

  await setOption(page, 'Omelette', 1);
  await setOption(page, 'Fried', 3);
  await expect(b.locator('ul.violations')).toHaveCount(0);
  await expect(b.locator('p.warn')).toHaveCount(0);
  await settlePrice(b);
  await expect(ddFor(b, /^Unit price$/)).toHaveText('৳643.50');
  await b.getByRole('button', { name: 'Save' }).click();
  await expect(b.getByRole('heading', { name: /^Editing / })).toHaveCount(0);
  await expect(cartItems(page).first()).toContainText('৳643.50 each');
  await expect(cartItems(page).first()).toContainText(/Omelette,.*Fried ×3/);

  await expect(optionRow(b, 'Fried').locator('.can')).toHaveText('can add 1');
});

test('5. "Fail next reserve" -> add fails, config kept, retry works, no phantom stock (TC-14)', async ({ page }) => {
  await gotoApp(page);
  const toggle = page.getByRole('checkbox', { name: /Fail next reserve/ });
  await toggle.click();
  await expect(toggle).toBeChecked();
  await configure(page, A);
  const b = builder(page);
  await b.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(b.locator('p.warn')).toBeVisible();
  await expect(cartPanel(page).getByText('Cart is empty.')).toBeVisible();

  await expect(optionRow(b, 'Scrambled').locator('.count')).toHaveText('2');
  await expect(optionRow(b, 'Toast').locator('.count')).toHaveText('1');

  await expect(toggle).not.toBeChecked();

  expect((await stock(page)).egg).toBe(10);
  expect((await stock(page)).sausage).toBe(4);

  await b.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(cartItems(page)).toHaveCount(1);
  expect((await stock(page)).egg).toBe(8);
});

test('6. Pay double-click -> one order ORD-1007; survives reload; Download orders.json (TC-16/17)', async ({ page }) => {
  await gotoApp(page);
  await expect(page.getByRole('heading', { name: 'Orders (6)' })).toBeVisible();
  await addItem(page, A);
  const cart = cartPanel(page);
  const payBtn = cart.getByRole('button', { name: 'Pay' });
  await expect(payBtn).toBeEnabled();
  await payBtn.dblclick();
  await expect(cart.getByText(/^Paid ORD-1007/)).toBeVisible();
  await expect(cart.getByText('Cart is empty.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Orders (7)' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByRole('heading', { name: 'Orders (7)' })).toBeVisible();
  await expect(ordersPanel(page).getByRole('cell', { name: 'ORD-1007' })).toBeVisible();
  await expect(ordersPanel(page).getByRole('cell', { name: 'ORD-1008' })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Orders (7)' })).toBeVisible();
  await expect(ordersPanel(page).getByRole('cell', { name: 'ORD-1007' })).toBeVisible();
  await expect(cartPanel(page).getByText('Cart is empty.')).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent('download'), ordersPanel(page).getByRole('button', { name: 'Download orders.json' }).click()]);
  expect(download.suggestedFilename()).toBe('orders.json');
  const fs = await import('node:fs/promises');
  const json = JSON.parse(await fs.readFile((await download.path())!, 'utf8'));
  expect(json.moneyUnit).toBe('poisha');
  expect(json.orders).toHaveLength(7);
  const last = json.orders.find((o: { id: string }) => o.id === 'ORD-1007');
  expect(last).toMatchObject({ source: 'checkout', moneyUnit: 'poisha', currency: 'BDT', paymentMethod: 'card' });
  expect(Number.isInteger(last.totals.payable)).toBe(true);
  expect(last.totals.payable % 100).toBe(0);
});

test('6b. pay with a settled cart preview matches the stored order payable', async ({ page }) => {
  await gotoApp(page);
  await addItem(page, A);
  const cart = cartPanel(page);
  await settlePrice(cart);
  const previewPayable = await ddFor(cart, /^Payable$/).textContent();
  await pay(page);
  await expect(cart.getByText(/^Paid ORD-1007/)).toContainText(previewPayable!.trim());
});

import { test, expect, type Page } from '@playwright/test';
import { A, C, addItem, builder, cartItems, cartPanel, configure, gotoApp, optionRow, setOption } from './helpers';

const CONFLICT = 'Your cart changed in another tab — reloaded. Nothing was overwritten.';
const cartState = (page: Page) =>
  page.evaluate(async () => {
    const r = (await (await fetch('/api/cart')).json()) as { items: { id: string; qty: number; config: Record<string, number> }[]; version: number };
    return { items: r.items, version: r.version };
  });

test('9-G1. refresh keeps the active cart item (reservation persisted)', async ({ page }) => {
  await gotoApp(page);
  await addItem(page, A);
  const before = await cartItems(page).first().locator('strong').textContent();
  await page.reload();
  await expect(cartItems(page)).toHaveCount(1);
  await expect(cartItems(page).first().locator('strong')).toHaveText(before!);
  await expect(cartItems(page).first().locator('.timer')).toHaveText(/^Held 4:[0-5]\d$/);

  expect(await page.evaluate(async () => (await (await fetch('/api/stock')).json()).remaining.egg)).toBe(8);
});

test('9-G3. unfinished new configuration survives refresh; cleared after add; coupon + payment survive', async ({ page }) => {
  await gotoApp(page);

  await configure(page, { Paratha: 1, Fried: 1, Mushroom: 1 }, 2);
  await cartPanel(page).getByRole('textbox').fill('MORNING15');
  await cartPanel(page).getByRole('combobox').selectOption('bkash');
  await page.reload();
  const b = builder(page);
  await expect(optionRow(b, 'Paratha').locator('.count')).toHaveText('1');
  await expect(optionRow(b, 'Fried').locator('.count')).toHaveText('1');
  await expect(optionRow(b, 'Mushroom').locator('.count')).toHaveText('1');
  await expect(b.getByRole('combobox')).toHaveValue('2');
  await expect(b.locator('ul.violations')).toContainText('Eggs total must be');
  await expect(cartPanel(page).getByRole('textbox')).toHaveValue('MORNING15');
  await expect(cartPanel(page).getByRole('combobox')).toHaveValue('bkash');

  await configure(page, { Fried: 2, Tofu: 1 }, 1);
  await b.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(cartItems(page)).toHaveCount(1);
  await page.reload();
  await expect(cartItems(page)).toHaveCount(1);
  await expect(optionRow(builder(page), 'Paratha').locator('.count')).toHaveText('0');
});

async function editInProgressSurvivesReload(page: Page) {
  await gotoApp(page);
  await addItem(page, { Paratha: 1, Fried: 2, Tofu: 1, Mushroom: 1 });
  await cartItems(page).first().getByRole('button', { name: 'Edit' }).click();
  await expect(builder(page).getByRole('heading', { name: /^Editing / })).toBeVisible();
  await setOption(page, 'Mushroom', 2);
  await page.reload();
  await expect(builder(page).getByRole('heading', { name: /^Editing / })).toBeVisible();
  await expect(optionRow(builder(page), 'Mushroom').locator('.count')).toHaveText('2');
}

test('9-G3b. edit-in-progress survives refresh (menu arrives first)', async ({ page }) => {

  await page.addInitScript(() => {
    const f = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input) === '/api/cart' && (!init || !init.method || init.method === 'GET')) await new Promise((r) => setTimeout(r, 400));
      return f(input, init);
    };
  });
  await editInProgressSurvivesReload(page);
});

test('9-G3c. edit-in-progress survives refresh (cart arrives before menu) (StrictMode double effect, fixed)', async ({ page }) => {

  await page.addInitScript(() => {
    const f = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input) === '/api/menu') await new Promise((r) => setTimeout(r, 400));
      return f(input, init);
    };
  });
  await editInProgressSurvivesReload(page);
});

test('9-G2. second tab acting on a stale cart -> conflict message, reload, nothing overwritten', async ({ page, context }) => {
  await gotoApp(page);
  await addItem(page, A);

  const page2 = await context.newPage();

  await page2.addInitScript(() => {
    const orig = window.addEventListener.bind(window);
    window.addEventListener = ((type: string, ...rest: unknown[]) => {
      if (type === 'storage') return;
      return (orig as (...a: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener;
  });
  await gotoApp(page2);
  await expect(cartItems(page2)).toHaveCount(1);

  await page.bringToFront();
  await addItem(page, C);
  const truth = await cartState(page);
  expect(truth.items).toHaveLength(2);

  await page2.bringToFront();
  await expect(cartItems(page2)).toHaveCount(1);
  await cartItems(page2).first().getByRole('button', { name: 'Remove' }).click();
  await expect(page2.getByRole('status')).toHaveText(new RegExp(CONFLICT));

  await expect(cartItems(page2)).toHaveCount(2);
  expect(await cartState(page2)).toEqual(truth);

  await page.bringToFront();
  await cartItems(page).nth(1).getByRole('button', { name: 'Remove' }).click();
  await expect(cartItems(page)).toHaveCount(1);
  const truth2 = await cartState(page);
  await page2.bringToFront();
  await configure(page2, { Toast: 1, Fried: 2, Tofu: 1 });
  await builder(page2).getByRole('button', { name: 'Add to Cart' }).click();
  await expect(page2.getByRole('status')).toHaveText(new RegExp(CONFLICT));
  expect(await cartState(page2)).toEqual(truth2);
  await expect(cartItems(page2)).toHaveCount(1);
  await expect(optionRow(builder(page2), 'Tofu').locator('.count')).toHaveText('1');

  await builder(page2).getByRole('button', { name: 'Add to Cart' }).click();
  await expect(cartItems(page2)).toHaveCount(2);
});

test('9-G2b. with the storage event, the other tab refreshes by itself', async ({ page, context }) => {
  await gotoApp(page);
  const page2 = await context.newPage();
  await gotoApp(page2);
  await addItem(page, A);
  await expect(cartItems(page2)).toHaveCount(1, { timeout: 3000 });
  await cartItems(page2).first().getByRole('button', { name: 'Remove' }).click();
  await expect(cartItems(page2)).toHaveCount(0);
  await expect(cartItems(page)).toHaveCount(0, { timeout: 3000 });
  await expect(page2.getByRole('status')).toHaveCount(0);
});

import { expect, type Locator, type Page } from '@playwright/test';

export const builder = (page: Page) => page.locator('section.panel').first();
export const cartPanel = (page: Page) => page.locator('section.panel', { has: page.getByRole('heading', { name: 'Cart', exact: true }) });
export const ordersPanel = (page: Page) => page.locator('section.panel', { has: page.getByRole('heading', { name: /^Orders \(\d+\)$/ }) });
export const chatPanel = (page: Page) => page.locator('section.panel', { has: page.getByRole('heading', { name: 'Sales assistant' }) });

export async function gotoApp(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await expect(page.getByRole('button', { name: 'add Toast', exact: true })).toBeVisible();
}

export const optionRow = (scope: Locator, name: string) =>
  scope.locator('div.option').filter({ has: scope.page().getByRole('button', { name: `add ${name}`, exact: true }) });

export async function setOption(page: Page, name: string, target: number) {
  const row = optionRow(builder(page), name);
  const count = row.locator('span.count');
  for (let i = 0; i < 10; i++) {
    const n = Number(await count.textContent());
    if (n === target) return;
    await row.getByRole('button', { name: `${n < target ? 'add' : 'remove'} ${name}`, exact: true }).click();
    await expect(count).not.toHaveText(String(n));
  }
  throw new Error(`could not set ${name} to ${target}`);
}

export async function configure(page: Page, cfg: Record<string, number>, qty = 1) {
  for (const [name, n] of Object.entries(cfg)) await setOption(page, name, n);
  await builder(page).getByRole('combobox').selectOption(String(qty));
}

export const ddFor = (scope: Locator, label: string | RegExp) =>
  scope.locator('dt', { hasText: label }).first().locator('xpath=following-sibling::dd[1]');

export async function settlePrice(scope: Locator, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  const retry = scope.getByRole('button', { name: 'Retry' });
  while (Date.now() < deadline) {
    if (await retry.isVisible()) {
      await retry.click();
      await scope.page().waitForTimeout(100);
      continue;
    }
    const busy = await scope.locator('[aria-busy="true"]').count();
    const pricing = await scope.getByText('Pricing…').count();
    const hasTotals = await scope.locator('dt', { hasText: 'Payable' }).count();
    if (!busy && !pricing && hasTotals) {

      await scope.page().waitForTimeout(400);
      if (!(await scope.locator('[aria-busy="true"]').count()) && !(await retry.isVisible()) && !(await scope.getByText('Pricing…').count()))
        return;
      continue;
    }
    await scope.page().waitForTimeout(100);
  }
  throw new Error('price preview did not settle');
}

export const A = { Toast: 1, Scrambled: 2, 'Chicken Sausage': 1, Ketchup: 1 };
export const B = { Croissant: 1, Omelette: 2, Fried: 2, 'Chicken Sausage': 1, 'Beef Bacon': 1, 'Hash Brown': 1, Mushroom: 1, Hollandaise: 1 };
export const C = { Paratha: 1, Fried: 2, Tofu: 1, Cheese: 2, 'Baked Beans': 1, Mushroom: 1, Chili: 1 };

export const cartItems = (page: Page) => cartPanel(page).locator('ul.cart > li');

export async function addItem(page: Page, cfg: Record<string, number>, qty = 1) {
  const before = await cartItems(page).count();
  await configure(page, cfg, qty);
  const btn = builder(page).getByRole('button', { name: 'Add to Cart' });
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(cartItems(page)).toHaveCount(before + 1);
}

export async function pay(page: Page) {
  const cart = cartPanel(page);
  const btn = cart.getByRole('button', { name: 'Pay' });
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(cart.getByText(/^Paid ORD-\d+/)).toBeVisible();
}

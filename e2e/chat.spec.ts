import { test, expect, type Page, type Route } from '@playwright/test';
import { A, addItem, chatPanel, gotoApp, pay } from './helpers';

interface Part {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: { result: unknown } };
}
interface GeminiBody {
  contents: { role: string; parts: Part[] }[];
}

const reply = (route: Route, parts: Part[]) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { role: 'model', parts } }] }) });

async function mockGemini(page: Page) {
  const seen: GeminiBody[] = [];

  await page.context().route('**/generativelanguage.googleapis.com/**', async (route) => {
    const body = route.request().postDataJSON() as GeminiBody;
    seen.push(body);
    const question = body.contents[0]!.parts[0]!.text ?? '';
    const last = body.contents[body.contents.length - 1]!;
    const fr = last.parts.find((p) => p.functionResponse)?.functionResponse;
    if (/customer/i.test(question)) return reply(route, [{ text: 'Your best customer is Karim, he ordered 5 times.' }]);
    if (!fr) return reply(route, [{ functionCall: { name: 'countOrders', args: {} } }]);
    const result = fr.response.result as { count: number };
    return reply(route, [{ text: `There are ${result.count} orders in total.` }]);
  });
  return seen;
}

async function ask(page: Page, q: string) {
  const chat = chatPanel(page);
  await chat.getByRole('textbox').fill(q);
  await chat.getByRole('button', { name: 'Ask' }).click();
  await expect(chat.getByRole('button', { name: 'Ask' })).toBeVisible();
}

test('8. assistant counts orders via a tool, sees a new checkout without reload, refuses to invent customers (TC-18/20, D5)', async ({ page }) => {
  const seen = await mockGemini(page);
  await gotoApp(page);
  const chat = chatPanel(page);

  await ask(page, 'How many orders?');
  await expect(chat.getByText('There are 6 orders in total.')).toBeVisible();
  await expect(chat.locator('.source')).toContainText('countOrders({})');
  await expect(chat.locator('.source')).toContainText('"count":6');

  expect(seen[0]!.contents[0]!.parts[0]!.text).toBe('How many orders?');

  await addItem(page, A);
  await pay(page);
  await expect(page.getByRole('heading', { name: 'Orders (7)' })).toBeVisible();

  await ask(page, 'How many orders?');
  await expect(chat.getByText('There are 7 orders in total.')).toBeVisible();

  await ask(page, 'Who is our best customer?');
  await expect(chat.getByText("Sorry, I can't answer that from the order data.")).toBeVisible();
  await expect(page.getByText(/Karim/)).toHaveCount(0);
});

test('8b. assistant error states are shown (invalid key)', async ({ page }) => {
  let hit = 0;
  await page.context().route('**/generativelanguage.googleapis.com/**', (route) => {
    hit++;
    return route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 400, message: 'API key not valid (mocked).', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }),
    });
  });
  await gotoApp(page);
  await ask(page, 'How many orders?');
  await expect(chatPanel(page).getByText(/Gemini API key rejected: API key not valid \(mocked\)/)).toBeVisible();
  expect(hit).toBe(1);
});

# Smart Order Builder

A breakfast configurator with a rules engine, shared ingredient stock, an integer-money pricing engine, reservations, checkout, and a Gemini sales assistant. There is no real backend: the server is a mock running inside the browser through MSW.

Read [DECISIONS.md](DECISIONS.md) for the reasoning, [ANSWERS.md](ANSWERS.md) for Q1–Q8, and [GLOSSARY.md](GLOSSARY.md) for the words used in the code. [AI_USAGE.md](AI_USAGE.md) explains how I used AI tools.

## Setup

```bash
npm install
cp .env.example .env.local   # then paste your Gemini key into VITE_GEMINI_API_KEY
npm run dev                  # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm test` | All tests (Vitest + React Testing Library), TC-01…TC-20 |
| `npm run e2e` | Browser tests (Playwright, Chromium) through the real UI; Gemini is mocked with `context.route`. First run: `npx playwright install chromium` |
| `npm run answers` | Prints the answers to Q1–Q8 from the engines |
| `npm run typecheck` | Strict TypeScript |
| `npm run build` | Production build |

The app works without a Gemini key. Only the chat panel shows a "missing key" message.

## Architecture

```
src/
  domain/      pure engines, no React, no I/O; shared by the mock server, the UI and the tests
    validate.ts   rules engine
    stock.ts      ingredient usage, remaining stock, shortages, "can still add"
    pricing.ts    priceCart, integer poisha
  server/      the mock backend
    fixtures/     menu.json (Appendix A) and orders.seed.json (Appendix B)
    shopServer.ts state + business rules: reservations, idempotency, expiry, checkout, orders
    handlers.ts   MSW routes around ShopServer; adds latency, /price failures, clock skew
    browser.ts    starts the MSW worker with localStorage persistence
  client/      API client, server clock offset, debounced price preview hook
  components/  Builder, Cart, Orders, ChatPanel
  assistant/   stats functions (tools), Gemini function-calling client
```

**Data flow.** The UI never imports the fixtures. It loads the menu (groups, options, rules, ingredients, promotions) from `GET /api/menu` and renders whatever comes back. No option id, name or limit is written in a component or an engine. The only place they appear is `fixtures/` and the tests.

**ShopServer vs MSW.** All server logic lives in a plain class, `ShopServer`, with an injected clock (`now()`) and storage. MSW handlers only translate HTTP to method calls and add the simulated latency and failures. That keeps TC-13…17 testable with a fake clock, without timers or HTTP.

### Rules engine (`validate`)
`validate(config, groups, rules)` walks every group (total, step, max, maxDistinct, maxPerOption), then every cross-group rule. It collects violations rather than returning early. `overrideLimit` replaces the group's max while its option is selected. If several overrides are active, the smallest max wins.

### Stock
An option's `uses` maps ingredient → units. `usageOf(config, qty)` multiplies by the cart item quantity. Remaining stock = stock − every active reservation − sold stock. When editing, the item's own allocation is passed in as `ownAllocation` and treated as available to itself. That is the net-difference rule, so an item is never double-counted. `shortages()` returns every missing ingredient, and `formatShortages()` builds "Short: 2 egg, 2 cheese".

### Pricing
`priceCart(cart, menu, promos, serverTime)` follows the six steps in the brief, in order. Money is integer poisha. Percentages use integer half-up division `floor((2n + d) / 2d)`, so no float ever touches money (see C1). The coupon's time window is checked in the promotion's time zone (Asia/Dhaka) with `Intl`, from the server time passed in. The browser clock is never used.

**Price preview:** `usePricePreview` debounces by 300 ms, aborts the previous request, and also checks a request id, so a late response can never overwrite a newer configuration's price. On failure it keeps the configuration and offers Retry.

### Cart, reservations, checkout
- **Add to Cart** sends an idempotency key. The server stores key → item, so three clicks make one item and one reservation.
- **Reserving** works on a copy of the stock and commits only if every ingredient fits. A failure (including the injected "fail next reserve" fault) leaves no partial reservation.
- **Reservations** last 5 minutes of server time. The client computes `offset = serverTime − Date.now()` from every response, and countdowns use `Date.now() + offset`. The mock clock is 90 s ahead. The server sweeps expired items on every request: it releases their stock and marks them read-only.
- **Edit** is one `PUT` that swaps the old allocation for the new one atomically. The edited item keeps its original expiry, so re-saving can't hold stock forever. If an add's key is replayed after its item was removed or expired, the server answers 410 rather than bringing the item back.
- **Pay** sends an idempotency key. The server creates the order id and `createdAt`, prices the cart at that moment, turns the reserved stock into sold stock and empties the cart. Orders and sold stock persist in localStorage. On first start the six seed orders are loaded and priced at their own `createdAt`.

### Sales assistant
The model never sees raw orders and never does arithmetic. Gemini gets a list of function declarations (`countOrders`, `totalRevenue`, `bestSellingOption`, `revenueByPaymentMethod`, `averageOrderValue`, `couponUsage`, `ordersOnDate`, `explainUnavailable`). It picks one, my code runs it over the current orders, and the model only phrases the result. If the model answers without calling a tool, the answer is replaced with a fixed "can't answer from this data" message (D5). Each answer shows the tool and its raw result underneath.

## Part G (bonus)

Done after A–F were green and tested.

- **One cart per browser, shared by every tab.** The cart is saved in the same storage as orders and sold stock. ShopServer re-reads it before every operation and writes it back in the same synchronous call. Storage plays the part of the database, and the server is still the only thing that decides.
- **A refresh keeps only valid reservations.** After a reload the client just asks `GET /api/cart`. The server's expiry sweep (on server time) has already released anything past `expiresAt`, so nothing about the cart is trusted from client memory.
- **Version number.** The cart carries `cartVersion`, which every real write (add, edit, remove, checkout) increments. Every write sends `expectedVersion`. If it is stale, the server answers 409 `CART_VERSION_CONFLICT` with the current cart and changes nothing. The tab reloads its cart and stock and says "Your cart changed in another tab — reloaded. Nothing was overwritten." The configuration being built is kept. An expiry does not bump the version: it follows from `expiresAt`, which every tab already knows, and a write to an expired item is refused with 410 anyway. An idempotent replay returns its stored result before the version check, so a double-click never turns into a conflict. Tabs also listen to the `storage` event and refetch, so most conflicts are avoided before they happen.
- **An unfinished configuration survives a refresh.** The config, quantity, the item being edited, the coupon and the payment method are saved in sessionStorage under `smart-order-builder/draft/v1` (wrapped in try/catch, so a blocked storage just means no draft). If the item being edited is no longer active after the refresh, the config comes back as a new configuration, the same rule as D3.
- **The draft is per tab** (sessionStorage), so two tabs building different breakfasts don't overwrite each other.
- **Known limit:** a write sent with a stale version to an item that has already expired gets 409 (a version conflict) rather than 410. The tab reloads, and the D3 "expired" message appears after that reload.

## Trade-offs
- **One mock server instance per tab, shared storage.** With MSW, each tab runs its own ShopServer. All state (orders, sold stock, cart, cart version) lives in localStorage and is re-read and written back inside one synchronous call per request, so tabs behave like clients of one server (see Part G). A real backend would need a database transaction here; localStorage has no locking across tabs, so this is only as atomic as one synchronous JavaScript call.
- **Price locked at Pay (D2).** The cart shows a live preview. The real price is whatever the server computes at Pay.
- **No backend validation beyond the mock.** The engines are pure, so a real backend could reuse them as they are.

## Unfinished
- MSW handlers have no HTTP-level unit tests of their own. They are exercised end-to-end by the Playwright suite (`e2e/`), and the logic underneath is unit-tested through `ShopServer`.

## Time spent
_TODO: fill in actual hours._

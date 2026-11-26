# Tickets

Status legend: TODO / DOING / REVIEW / DONE. Owner: CODER, TESTER, REVIEWER, CEO.

Already DONE (CEO): `src/domain/validate.ts` (TC-01..04), `src/domain/pricing.ts` (TC-05..07), `src/domain/stock.ts` (TC-08..11), fixtures in `src/server/fixtures/`, `GLOSSARY.md`.

Settled decisions (from grilling, do not re-litigate):
- D1: server rejects atomically with 409 + full shortage list; old reservation untouched; client keeps typed config, shows "Short: ...", refetches stock.
- D2: unit price (steps 1-3) is time-independent; cart discount is decided by the SERVER at Pay using server time. Cart shows live preview + warning coupon is time-limited.
- D3: reservation expires mid-edit -> item read-only, builder keeps unsaved config as a draft, message "Reservation expired, stock released. Your changes are kept — add them as a new item?"; adding = fresh reservation.
- D4: server creates order id + createdAt; client sends an idempotency key generated once per checkout attempt; Pay disabled while pending; server returns same order for repeated key.
- D5: assistant has `explainUnavailable(topic)` tool + code guard: if the model replies without calling any tool, its text is discarded and a fixed "can't answer from order data" reply is shown.
- D6: stored orders use integer poisha, top-level `moneyUnit: "poisha"`, coupon `{ code, applied, reason }`.
- Revenue = sum of `payable` (VAT incl., rounded whole BDT).
- Everything from Appendix A comes from the mock API; no hardcoded option ids/names/limits in components or engines.

---

## T1 — ShopServer core (CODER) — TC-13..17
Status: DONE
File: `src/server/shopServer.ts`, test `src/server/shopServer.test.ts`.
Pure-ish class, no MSW, no `Date.now()` directly:
```ts
new ShopServer({ menu: Menu, seed: SeedFile, now: () => number /* server clock ms */, storage?: KeyValueStorage, faults?: { failNextReserve?: boolean } })
getMenu(): { menu, serverTime }
getStock(): { remaining: Remaining, serverTime }      // after sweeping expired
getCart(): { items: CartItem[], serverTime }
addItem({ idempotencyKey, config, qty }): Result<CartItem>     // validate() + shortages() + atomic reserve; same key -> same item, no 2nd reservation
editItem(id, { config, qty }): Result<CartItem>               // atomic swap, net difference; rejects expired items
removeItem(id): Result<{ id }>
price({ lines, couponCode }): { breakdown: CartBreakdown, serverTime }
checkout({ idempotencyKey, paymentMethod, couponCode }): Result<StoredOrder>  // atomic; reserved -> sold; cart empties; same key -> same order
getOrders(): { orders: StoredOrder[], serverTime }
```
`Result<T> = { ok: true, data: T, serverTime } | { ok: false, status: 400|404|409|410|500, error: { code, message, violations?, shortages? }, serverTime }`.
CartItem: `{ id, config, qty, allocation, unitPrice, reservedAt, expiresAt, status: 'active'|'expired' }` (ISO strings for times; `expiresAt = reservedAt + 5 min` of SERVER time).
Expiry: lazy sweep on every call — expired items release allocation and become `expired` (kept in cart, read-only).
Reserve fault (TC-14): when `faults.failNextReserve` is set, the reserve path throws after allocating part of the ingredients on a working copy; nothing is committed; returns 500.
Persistence: orders + sold stock in `storage` (default in-memory; browser passes localStorage adapter) under one key; cart in memory.
Seed: on first start (storage empty) load seed orders and price each with `priceCart` at its `createdAt`; seed orders do NOT consume stock.
StoredOrder shape (D6):
```json
{ "id": "ORD-1001", "source": "seed"|"checkout", "createdAt": "ISO", "timeZone": "Asia/Dhaka",
  "paymentMethod": "card"|"bkash"|"cash", "currency": "BDT", "moneyUnit": "poisha",
  "lines": [{ "qty": 1, "options": {"toast":1}, "unitSubtotal": 0, "extrasDeal": 0, "combo": 0, "unitPrice": 0, "lineTotal": 0 }],
  "coupon": null | { "code": "MORNING15", "applied": true, "reason": "..." },
  "totals": { "subtotal": 0, "discount": null | { "id": "C2", "label": "...", "amount": 0 }, "discountedSubtotal": 0, "vat": 0, "payableExact": 0, "payable": 0 } }
```
New order ids: `ORD-<n>` continuing after the highest existing number.
Tests: TC-13 (3 adds same key -> 1 item, stock reduced once), TC-14, TC-15 (advance injected clock past 5:00; stock released; edit rejected 410; remove works), TC-16 (2 checkouts same key -> 1 order; cart empty; remaining stock not restored), TC-17 (new ShopServer on same storage still has orders; `JSON.parse(JSON.stringify(orders))` matches shape), plus D1 conflict (409 lists shortages, old reservation untouched).

## T2 — MSW + API client + server clock (CODER)
Status: DONE
- `src/server/handlers.ts`: MSW handlers over one ShopServer; server clock = `Date.now() + 90_000`. Routes under `/api`: GET menu, stock, cart, orders; POST cart/items, PUT cart/items/:id, DELETE cart/items/:id, POST price, POST checkout. Every response JSON carries `serverTime`. `/price` has 200–1500 ms latency and 15% failure (503); other routes small latency (50–150 ms). Settings overridable for tests.
- `src/server/browser.ts`: `setupWorker`, localStorage storage adapter.
- `src/client/api.ts`: typed fetch wrapper; every response updates the server clock offset.
- `src/client/serverClock.ts`: `offset = serverTime - Date.now()`; `serverNow()`; React hook `useServerNow(intervalMs)`.

## T3 — usePricePreview (CODER) — TC-12
Status: DONE
`src/client/usePricePreview.ts`: `usePricePreview(request | null)` -> `{ status: 'idle'|'loading'|'ok'|'error', breakdown?, error?, retry() }`. Debounce 300 ms; AbortController on each new request; request-id check so an older response never overwrites a newer one. RTL test `src/client/usePricePreview.test.tsx` with out-of-order resolution (TC-12) and failure -> retry.

## T4 — UI (CODER)
Status: DONE
`src/App.tsx`, `src/main.tsx`, `src/components/*`. Plain, clean, responsive.
- Builder: groups/options from menu, +/- per option, "can add N" from `canAddPerOption`, disabled at 0; qty 1–3; violations list; shortages message; async price preview with full breakdown + Retry; Add to Cart (idempotency key per attempt, disabled while violations/pending); edit mode = Save (PUT) using own allocation; D1/D3 messages.
- Cart: items with countdown from `useServerNow` vs `expiresAt`; expired -> read-only badge, Remove only; Edit loads into builder; coupon input; payment method select (card/bkash/cash); cart total preview via /price; Pay (idempotency key, disabled while pending).
- Orders: list with payable + Download orders.json (Blob of `{ moneyUnit, orders }`).
- Dev toolbar: "Fail next reserve" toggle (for TC-14 demo).

## T5 — Sales assistant (CODER) — TC-18..20
Status: DONE
- `src/assistant/stats.ts`: pure fns over `StoredOrder[]`: `countOrders({date?})`, `totalRevenue({date?})`, `bestSellingOption()` (units = line qty × option qty, returns name + units + ties), `revenueByPaymentMethod()`, `averageOrderValue()`, `couponUsage()` (entered, applied, list of not-applied with reasons), `ordersOnDate({date: 'YYYY-MM-DD' Asia/Dhaka})`. Money returned in BDT strings AND poisha.
- `src/assistant/tools.ts`: Gemini functionDeclarations + dispatcher (name -> fn), plus `explainUnavailable({topic})` returning available order fields.
- `src/assistant/gemini.ts`: REST `generateContent` with tools via fetch; model from `VITE_GEMINI_MODEL` default `gemini-flash-latest`; key from `VITE_GEMINI_API_KEY`. Loop: model -> functionCall -> run tool on CURRENT orders -> functionResponse -> model text. D5 guard. Typed errors: missing key, invalid key (400/401/403 API_KEY_INVALID), quota (429), network.
- `src/components/ChatPanel.tsx`: shows answer + "source: fn(args) -> result" line.
- Tests: `stats.test.ts` vs seed (values computed independently by TESTER), `assistant.test.ts` mocking fetch: TC-18 (count differs by 1 after a checkout, same orders source), TC-19 (bot number == stats fn), TC-20 (no tool call -> fixed reply, no invented name).

## T6 — ANSWERS.md (TESTER)
`src/test/answers.test.ts` prints Q1–Q8 using domain engines + ShopServer; `npm run answers`. Write ANSWERS.md with command + output, step-by-step working for Q3 and Q8. Independently hand-check numbers.

## T7 — Review (REVIEWER)
Review each CODER ticket against this file + Section 9; report findings; no style nits.

## T8 — DECISIONS.md + README (CEO)

---

## T9 — Bonus G (CODER) — after A–F green
Status: DONE
Decisions (CEO):
- **One cart per browser, shared by all tabs.** The cart (items, add-item idempotency keys, nextItemNo) moves into the persisted state next to orders/sold, so a refresh or a second tab sees the same cart. Server remains the source of truth; storage is the "database".
- **G1 Refresh keeps only still-valid reservations.** On load, ShopServer reads the persisted cart and the normal lazy sweep expires anything past `expiresAt` (server time). Client simply calls GET /api/cart after start; nothing cart-related is trusted from client memory.
- **G2 Version number.** Persisted state gets `cartVersion: number`, incremented on every real cart write (add, edit, remove, checkout); an expiry sweep does NOT bump it (expiry is deterministic from expiresAt, and writes to expired items get 410). Every cart write request carries `expectedVersion`; mismatch -> 409 `CART_VERSION_CONFLICT` with the current cart + version, and NOTHING is changed. GET /api/cart returns `version`. Client: on conflict, reload cart + stock, show "Your cart changed in another tab — reloaded. Nothing was overwritten." and keep the builder's configuration. Idempotent replays (same key, already done) return the stored result regardless of version. Checkout also requires expectedVersion. Tabs also listen to the `storage` event and refetch cart/stock (nice-to-have, cheap).
- **G3 Unfinished configuration survives refresh.** Client stores `{ config, qty, editingItemId, couponCode, paymentMethod }` in localStorage (try/catch, key `smart-order-builder/draft/v1`), restores on load. If `editingItemId` is no longer an active cart item after restore, drop edit mode and keep the config as a new configuration (same rule as D3). Cleared after a successful add/save.
Tests: ShopServer: G1 (new server instance on same storage sees active item; past expiry it is expired + stock released), G2 (stale expectedVersion -> 409, state unchanged; idempotent replay ok). Client: draft save/restore unit test (pure helpers), RTL optional.
Docs: README "Part G" section (CEO).

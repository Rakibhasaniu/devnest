# DECISIONS

Checkpoints first (answered before building that part), then decision points D1–D6.

## C1 — Why 679.50 as a float is risky, and the VAT of 75.48 by hand

679.50 itself happens to be exact in binary (it is 679 + 1/2). The trouble starts as soon as we do percentage maths on it. 5% is `0.05`, which binary floating point cannot store exactly, so `1509.50 * 0.05` in JavaScript is `75.47500000000000852651`, not `75.475`. Here the error lands just above the half, so `Math.round(x * 100) / 100` gives 75.48 and the test passes, but only by luck. The same pattern goes the other way for other numbers, e.g. `(1.005).toFixed(2)` returns `"1.00"`. Half-up rounding decides exactly on the `.xx5` boundary, which is where floats are least reliable. A 1-poisha difference in VAT then changes the payable after rounding to whole BDT. Adding many line totals also drifts (`0.1 + 0.2 = 0.30000000000000004`).

So every amount is an integer number of poisha, and percentages are done with integers only:
`round_half_up(n / d) = floor((2n + d) / (2d))`.

TC-06 by hand, in poisha:
- Subtotal: B 67,950 + C 2 × 49,000 = 165,950
- C1 = 10,000. C2 = 15% × 165,950 = 24,892.5, capped at 15,000. So C2 (150.00) wins.
- Discounted subtotal = 165,950 − 15,000 = 150,950
- VAT = 5% × 150,950 = 754,750 / 100 = 7,547.5 poisha. Half-up gives **7,548 = 75.48 BDT**. With the integer formula: floor((2 × 754,750 + 100) / 200) = floor(1,509,600 / 200) = floor(7,548) = 7,548.
- Payable = 150,950 + 7,548 = 158,498 = 1,584.98. Half-up to whole BDT gives **1,585**.

## C2 — Questions the bot supports and the function that answers each

All tools are pure functions over the current `StoredOrder[]` (`src/assistant/stats.ts`). Money is returned in poisha and as a formatted BDT string. Dates are `YYYY-MM-DD` in Asia/Dhaka.

| Question | Tool | Inputs | Output |
|---|---|---|---|
| How many orders? (optionally on a date) | `countOrders` | `{ date?: string }` | `{ count }` |
| Total revenue? (optionally on a date) | `totalRevenue` | `{ date?: string }` | `{ revenuePoisha, revenueBDT, orderCount, includesVat: true }` |
| Best-selling option (by units)? | `bestSellingOption` | `{}` | `{ best: [{ optionId, name, units }], ranking }`. Ties are all listed |
| Revenue by payment method? | `revenueByPaymentMethod` | `{}` | `[{ method, revenuePoisha, revenueBDT, orders }]` |
| Average order value? | `averageOrderValue` | `{}` | `{ averagePoisha, averageBDT, orderCount }` |
| How many orders actually got the coupon? | `couponUsage` | `{}` | `{ entered, applied, notApplied: [{ id, reason }] }` |
| Orders on a given date? | `ordersOnDate` | `{ date: string }` | `{ date, count, orders: [{ id, payableBDT, paymentMethod }] }` |
| Anything the data cannot answer (customers, staff, profit, stock cost…) | `explainUnavailable` | `{ topic: string }` | `{ answerable: false, reason, availableFields }` |

## D1 — Two tabs, tab B takes the last eggs while tab A is editing

The server is the only judge of stock. Tab A's Save is one atomic swap call. The server checks the new allocation against what is free plus what this item already holds. If eggs are now short, it rejects the whole swap with 409 and the full shortage list. Tab A's existing reservation stays exactly as it was, so the cart item is not damaged. In tab A, the configuration the user typed stays in the builder. The screen shows "Short: 1 egg", and stock is refetched, so the "can add" counts drop to the real numbers. The user loses nothing they typed. They can reduce eggs and save again, or cancel the edit and keep the old item.

## D2 — When is a price locked?

The unit price (steps 1–3: options, extras deal, combo) does not depend on time, so it is the same whenever it is computed. Only the cart discount depends on time, because MORNING15 stops at 11:00. I lock the price **at checkout**: the server prices the whole cart with its own clock at the moment of Pay, and that breakdown is stored in the order. Before Pay, the cart shows a live preview from `/price` and warns that the coupon is time-limited. That is exactly what TC-06/TC-07 describe: the same cart with the coupon entered gets C2 at 10:59:59 and C1 at 11:00:00. Locking at Add to cart would have let someone add at 10:55 and pay at 11:20 with the coupon, which the rule forbids. Seed orders follow the same rule: each is priced at its own `createdAt`.

## D3 — Reservation expires while the item is being edited

The countdown runs on server time. When it hits zero, the cart refetches, the server confirms the item expired and released its stock, and the item becomes read-only (Remove only). I do not throw away the user's unsaved edit. The builder keeps it as a normal configuration and says: "Reservation expired, stock released. Your changes are kept. Add them as a new item?" Adding makes a fresh reservation against current stock, so it can fail with a normal shortage message if someone else took the stock meanwhile. I never quietly save onto an expired item, because the server refuses edits on expired items (410).

## D4 — Who creates the order id and timestamp; double-click on Pay

The server creates both. The browser clock is 90 seconds behind the server here and can be anything in real life, and the timestamp decides whether the coupon applies. Ids continue the server's sequence (`ORD-1007`, …), so they can't collide across tabs. For double-clicks: when the user opens checkout, the browser generates one idempotency key per Pay attempt. The server remembers key → order and returns the same order for a repeated key, without touching stock again. The button is also disabled while the request is in flight, but that is only cosmetic: the server key is the real guarantee, because it also covers retries and a second tab.

## D5 — "Who is our best customer?"

Orders store no customer, so the honest answer is "I can't know that from this data". Two layers make sure the bot can't invent a name. First, there is a tool `explainUnavailable(topic)` that returns which fields orders actually have, and the system prompt tells the model to call it for anything outside the data. Second, there is a code guard: if the model replies without calling any tool, I discard its text and show a fixed reply that lists what I can answer. So every sentence the user sees is either a phrasing of a tool result or a fixed message. Each answer also shows the tool name and its raw result underneath, so staff can check the number themselves.

## D6 — Shape of a stored order

```json
{
  "id": "ORD-1007",
  "source": "checkout",
  "createdAt": "2026-11-26T04:59:59.000Z",
  "timeZone": "Asia/Dhaka",
  "paymentMethod": "card",
  "currency": "BDT",
  "moneyUnit": "poisha",
  "lines": [
    { "qty": 1, "options": { "croissant": 1, "omelette": 2, "fried": 2, "sausage": 1, "bacon": 1, "hashbrown": 1, "mushroom": 1, "hollandaise": 1 },
      "unitSubtotal": 75500, "extrasDeal": 0, "combo": 7550, "unitPrice": 67950, "lineTotal": 67950 },
    { "qty": 2, "options": { "paratha": 1, "fried": 2, "tofu": 1, "cheese": 2, "beans": 1, "mushroom": 1, "chili": 1 },
      "unitSubtotal": 51500, "extrasDeal": 2500, "combo": 0, "unitPrice": 49000, "lineTotal": 98000 }
  ],
  "coupon": { "code": "MORNING15", "applied": false, "reason": "MORNING15 is only valid before 11:00 (Asia/Dhaka)" },
  "totals": {
    "subtotal": 165950,
    "discount": { "id": "C1", "label": "100 BDT off orders of 1,200+", "amount": 10000 },
    "discountedSubtotal": 155950, "vat": 7798, "payableExact": 163748, "payable": 163700
  }
}
```

- **Money unit:** integer poisha everywhere, declared once in `moneyUnit`. Integers survive JSON exactly. `payable` is already rounded to whole BDT, so it is always a multiple of 100.
- **Options:** I store option ids (the same as the seed) and the per-unit breakdown, so an order can be re-checked against the engine later even if menu prices change.
- **Coupon entered but not applied:** `coupon` is `null` when nothing was entered. Otherwise it is `{ code, applied, reason }`, and `reason` says why it didn't apply: too late, unknown code, or valid but C1 was larger. That is what makes Q8 answerable from the data alone.
- **`source`:** `seed` or `checkout`, so I can tell imported history from real sales.
- **`createdAt`:** an ISO instant set by the server. `timeZone` records which zone the coupon rule was judged in.

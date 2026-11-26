# How I used AI on this task

The brief allows AI tools as long as I can explain, debug and change every line. This is how I actually worked, so you know which parts came from me, which from the tools, and how I checked the result.

## Toolchain (in order)

1. **Brainstorming** — Claude and Google AI Studio (understand the brief, edge cases, Gemini/function calling).
2. **Spec-driven build** — Cursor and Antigravity, guided by Matt Pocock's engineering skills (grill, domain model, TDD).
3. **Implementation** — same IDEs plus **OpenCode** for ticket-sized coding and tests where it fit the workflow.

## 1. Brainstorming (Claude + Google AI Studio)

Before any code, I read the brief and talked it through with Claude and Google AI Studio. I wanted to understand the hard parts: why money must be integer poisha, how the net-difference stock rule works when editing, what "stale price response" means in practice, and why the server clock offset matters. I also used Google AI Studio to create the Gemini key and to try out function calling.

## 2. Spec-driven design (Cursor + Antigravity, Matt Pocock skills)

After brainstorming, I moved into Cursor and Antigravity and kept everything spec-driven. I used Matt Pocock's engineering skills to turn the brief into a spec before building:

- **Grilling (`grill-with-docs`).** the open design questions as a decision tree, one round at a time, each with a recommended answer. I made the calls. That round settled D1–D6 in [DECISIONS.md](DECISIONS.md): price locked at Pay, the server owns order id and time, a 409 that keeps typed work, what happens when a reservation expires mid-edit, the "best customer" guard, and the stored order shape.
- **Domain modeling.** The agreed words went into [GLOSSARY.md](GLOSSARY.md) (Configuration vs Cart item vs Reservation vs Order, Payable vs Revenue), so code, tests and docs use the same language.
- **TDD (`tdd`).** We agreed on the test seams first: `validate`, the stock functions, `priceCart`, the `ShopServer` core with an injected clock, the `usePricePreview` hook, and the assistant stats and tools. Tests are written against those public functions, with expected values taken from Section 9 of the brief, not recomputed by the code.

## 3. Tickets

The spec was split into tickets with fixed interfaces and the settled decisions copied in, so no agent could drift from them: [docs/tickets/TICKETS.md](docs/tickets/TICKETS.md).

| Ticket | Scope |
|---|---|
| T1 | ShopServer core: reservations, idempotency, expiry, checkout (TC-13..17) |
| T2 | MSW handlers, API client, server clock offset |
| T3 | Debounced price preview, stale responses ignored (TC-12) |
| T4 | UI: builder, cart, orders, download |
| T5 | Sales assistant: stats tools + Gemini function calling (TC-18..20) |
| T6 | ANSWERS.md computed by code |
| T7 | Review |
| T8 | README + DECISIONS |
| T9 | Bonus Part G |

## 4. Agent team (Cursor, Antigravity, OpenCode)

Tickets from [docs/tickets/TICKETS.md](docs/tickets/TICKETS.md) were implemented with AI agents in **Cursor**, **Antigravity**, and **OpenCode**, each scoped to one job:

- **Coordinator (Cursor / Antigravity).** Wrote the tickets, wrote the first three pure engines test-first (rules, stock, pricing; TC-01..11), triaged review findings and fixed the domain ones, and kept the README and DECISIONS drafts in sync with the code.
- **Coder (Cursor, Antigravity, OpenCode).** Implemented T1–T5 and T9 against the ticket contracts, test-first.
- **Tester.** Built ANSWERS.md. It computed Q1–Q8 with the engines and hand-checked every number from Appendix A, with the instruction to stop and report if code and hand calculation disagreed. They agreed.
- **Reviewer** (read-only, Cursor). Reviewed the work twice, looking for real bugs rather than style.
- **E2E tester.** Wrote Playwright tests that click through the real UI in Chromium, with Gemini mocked.

## 5. What the checks caught

This was the most useful part. Bugs found by the reviewer and the browser tests, all fixed with a failing test first:

- Negative or fractional option quantities passed validation, so `paratha: -1` could cancel out another bread.
- An idempotency key could bring back an item that had been removed, if a duplicate request arrived late.
- Re-saving an edit restarted the 5-minute hold, so stock could be held forever.
- Corrupt localStorage made Pay fail permanently.
- Two tabs could overwrite each other's orders.
- Write responses didn't return the cart version, so a fast second click showed a false "changed in another tab" warning.
- Out-of-order cart refreshes could restore an older cart.
- React StrictMode ran an effect twice and overwrote a restored edit (found only in the real browser).
- "Short: 1 egg" was unreachable in the UI, because the button was simply disabled with no reason shown.
- Gemini was overloaded (503) when I first tested my real key, so I added a retry and a clear error message.

## 6. What I did myself

- Read the brief and made every decision in D1–D6 and the glossary.
- Chose the process: brainstorm (Claude, Google AI Studio), then spec-driven design in Cursor and Antigravity (Matt Pocock skills), then tickets, then Cursor / Antigravity / OpenCode agents with review and browser tests.
- Created the Gemini key and tested it against the real API.
- Checked the app in the browser and read the code 



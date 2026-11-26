# Answers (Q1–Q8)

Every number below was **computed by running code**, not typed in by hand:

```
npm run answers
```

This runs `src/test/answers.test.ts`. It uses only the pure domain engines: `validate`, `priceUnit`/`priceCart`, `usageOf`/`remainingStock`/`shortages`. It prints each answer, and each test also asserts a value I worked out separately by hand from the menu (Appendix A). The engine and the hand calculation agree on all eight.

Money is integer poisha inside the engine. Here it is shown as BDT with 2 decimals. Times are Asia/Dhaka.

Configurations used:
- **A** = Toast 1, Scrambled 2, Sausage 1, Ketchup 1 → unit 380.00
- **B** = Croissant 1, Omelette 2, Fried 2, Sausage 1, Bacon 1, Hash Brown 1, Mushroom 1, Hollandaise 1 → unit 679.50
- **C** = Paratha 1, Fried 2, Tofu 1, Cheese 2, Beans 1, Mushroom 1, Chili 1 → unit 490.00

---

## Q1. Max units of C from an empty cart

**Answer: 2 units. Cheese limits it.** The 3rd unit is blocked with "Short: 2 cheese".

```
=== Q1 ===
  per unit of C: {"paratha":1,"egg":2,"tofu":1,"mushroom":1,"beans":1,"cheese":2}
  paratha: 10/1 = 10
  egg: 10/2 = 5
  tofu: 5/1 = 5
  mushroom: 6/1 = 6
  beans: 8/1 = 8
  cheese: 4/2 = 2
  max units of C: 2
  unit 3 blocked by: cheese (missing 2)
```

Working: each C uses 2 cheese, and there are only 4 in stock, so 4 / 2 = 2. Every other ingredient allows at least 5. Two units fit in a single cart line (qty 1–3), for example C x2. Chili and Ketchup use no stocked ingredient, so they are unlimited.

## Q2. Cheapest valid configuration

**Answer: 360.00 BDT**, from Toast 1 + Fried 2 + Tofu 1. Adding the free Ketchup gives the same price.

```
=== Q2 ===
  combinations checked: 1368570
  cheapest unit price: 360.00 BDT
  config: {"toast":1,"fried":2,"tofu":1}
  config: {"toast":1,"fried":2,"tofu":1,"ketchup":1}
```

Working: the search lists every quantity vector for each group that is possible on its own (min, step, max-distinct, per-option caps, and the largest max any override could allow). It then combines the groups, runs `validate()` with all rules, and prices each valid result with `priceUnit()`. Hand check: base 250 + Toast 0 + Fried x2 60 + Tofu 50 = 360. The only way to get money back is the combo (10%), and it needs 4 egg units and 2 proteins. The cheapest combo build is Toast, Fried x4, Tofu x2: 250 + 120 + 100 = 470, which is 423 after 10% off. That is still more than 360. The extras deal only makes some extras free, so adding extras can never lower the price.

## Q3. A x3 with MORNING15, at 10:30 and at 11:30

**Answer: 10:30 → payable 1,040.00. 11:30 → payable 1,197.00.**

```
=== Q3 ===
  -- 10:30 --
  line 1: unit 380.00 BDT x 3 = 1,140.00 BDT
  subtotal            1,140.00 BDT
  eligible discounts  C2 150.00 BDT
  chosen discount     C2 -150.00 BDT
  coupon              MORNING15: Applied
  after discount      990.00 BDT
  VAT 5%              49.50 BDT
  exact               1,039.50 BDT
  payable             1,040.00 BDT
  -- 11:30 --
  line 1: unit 380.00 BDT x 3 = 1,140.00 BDT
  subtotal            1,140.00 BDT
  eligible discounts  none
  chosen discount     none
  coupon              MORNING15: MORNING15 is only valid before 11:00 (Asia/Dhaka)
  after discount      1,140.00 BDT
  VAT 5%              57.00 BDT
  exact               1,197.00 BDT
  payable             1,197.00 BDT
```

Working:
1. Unit price of A: base 250 + Toast 0 + Scrambled 2 x 35 = 70 + Sausage 60 + Ketchup 0 = **380.00**. There are no extras, so no extras deal. There are only 2 egg units, so no combo.
2. Lines: 380.00 x 3 = **1,140.00** subtotal.
3. Cart discounts (only one can apply):
   - C1 (100 off at 1,200+): 1,140 < 1,200, so it is **not eligible**.
   - C2 at 10:30: the time is before 11:00, so it is valid. 15% of 1,140.00 = 171.00, capped at 150.00, so the discount is **150.00**.
   - C2 at 11:30: the time is not before 11:00, so the coupon is **rejected**. No discount applies.
4. 10:30: 1,140.00 − 150.00 = 990.00. VAT 5% = 49.50. Total 1,039.50, rounded half-up to whole BDT = **1,040.00**.
5. 11:30: 1,140.00. VAT 5% = 57.00. Total 1,197.00, already whole = **1,197.00**.

## Q4. Cart after TC-10, at 11:30

**Answer: 1,600.00.** The result is the same whether MORNING15 is entered or not: at 11:30 the coupon is rejected either way, and C1 applies.

```
=== Q4 ===
  -- MORNING15 entered --
  line 1: unit 643.50 BDT x 1 = 643.50 BDT
  line 2: unit 490.00 BDT x 2 = 980.00 BDT
  subtotal            1,623.50 BDT
  eligible discounts  C1 100.00 BDT
  chosen discount     C1 -100.00 BDT
  coupon              MORNING15: MORNING15 is only valid before 11:00 (Asia/Dhaka)
  after discount      1,523.50 BDT
  VAT 5%              76.18 BDT
  exact               1,599.68 BDT
  payable             1,600.00 BDT
  -- no coupon --
  (identical lines, C1 -100.00, VAT 76.18, payable 1,600.00 BDT)
```

Working:
- Edited B is Croissant 1, Omelette 1, Fried 3, Sausage 1, Bacon 1, Hash Brown 1, Mushroom 1, Hollandaise 1. Its unit subtotal is 250 + 60 + 70 + 90 + 60 + 90 + 40 + 30 + 25 = 715.00. It has only 2 extras, so no extras deal. It has 4 egg units and 2 proteins, so the combo gives 10% off: 71.50. Unit price = **643.50**.
- C: 250 + 20 + 60 + 50 + 70 + 25 + 30 + 10 = 515.00. It has 4 extras, so 1 is free (the cheapest, Beans 25.00), giving **490.00**. It has only 2 egg units, so no combo. Two units = 980.00.
- Subtotal is 1,623.50, which is at least 1,200, so C1 = 100.00. The result is 1,523.50. VAT 5% = 76.175, rounded half-up to 76.18. Total 1,599.68, rounded to **1,600.00**.

## Q5. Payable per seed order and total revenue

**Answer: total revenue = 4,995.00 BDT.**

```
=== Q5 ===
  ORD-1001 2026-11-20T09:15:00+06:00 subtotal 380.00 BDT discount C2 -57.00 BDT VAT 16.15 BDT payable 339.00 BDT
  ORD-1002 2026-11-20T12:40:00+06:00 subtotal 679.50 BDT discount none VAT 33.98 BDT payable 713.00 BDT
  ORD-1003 2026-11-21T10:05:00+06:00 subtotal 1,360.00 BDT discount C2 -150.00 BDT VAT 60.50 BDT payable 1,271.00 BDT
  ORD-1004 2026-11-21T19:30:00+06:00 subtotal 550.00 BDT discount none VAT 27.50 BDT payable 578.00 BDT
  ORD-1005 2026-11-22T08:50:00+06:00 subtotal 970.00 BDT discount C2 -145.50 BDT VAT 41.23 BDT payable 866.00 BDT
  ORD-1006 2026-11-22T13:10:00+06:00 subtotal 1,169.50 BDT discount none VAT 58.48 BDT payable 1,228.00 BDT
  TOTAL revenue 4,995.00 BDT
```

Working: each order is priced with `priceCart` at its own `createdAt`, using its own `couponCode`. Revenue is the sum of the payables: 339 + 713 + 1,271 + 578 + 866 + 1,228 = 4,995.

Two of the unit prices need a closer look:
- ORD-1004 (Toast, Omelette 2, Bacon, Hash Brown, Beans, Mushroom): 575.00, minus the free Beans from the 3-extras deal = 550.00. Omelette x2 counts as **2 egg units**, so there is no combo.
- ORD-1005: Paratha, Scrambled 2, Sausage 2, Hollandaise gives 485.00 per unit, and x2 = 970.00.

## Q6. Best-selling option (units = line qty × option qty)

**Answer: Fried eggs, 10 units.**

```
=== Q6 ===
  1. fried 10
  2. scrambled 8
  3. sausage 8
  4. omelette 6
  5. cheese 6
  6. mushroom 5
  7. paratha 4
  8. hollandaise 4
  9. toast 3
  10. croissant 3
  11. bacon 3
  12. tofu 3
  13. hashbrown 3
  14. beans 3
  15. ketchup 2
  16. chili 2
```

Working for Fried: ORD-1002 has 2. ORD-1003 has C x2, so 2 x 2 = 4. ORD-1006 has 2 in the B line and 2 in the second line. Total 2 + 4 + 2 + 2 = 10. Options with equal units are listed in menu order.

## Q7. Payment method with the most revenue

**Answer: card, 2,145.00 BDT.**

```
=== Q7 ===
  card 2,145.00 BDT
  bkash 1,579.00 BDT
  cash 1,271.00 BDT
```

Working: card = 1001 + 1004 + 1006 = 339 + 578 + 1,228 = 2,145. bkash = 1002 + 1005 = 713 + 866 = 1,579. cash = 1003 = 1,271. The three add up to 4,995, which matches Q5.

## Q8. How many seed orders actually received MORNING15

**Answer: 3 orders (ORD-1001, ORD-1003, ORD-1005).** ORD-1006 entered the code but did not get it.

```
=== Q8 ===
  ORD-1001 2026-11-20T09:15:00+06:00 subtotal 380.00 BDT eligible [C2 57.00 BDT] -> C2; coupon: Applied
  ORD-1003 2026-11-21T10:05:00+06:00 subtotal 1,360.00 BDT eligible [C1 100.00 BDT, C2 150.00 BDT] -> C2; coupon: Applied
  ORD-1005 2026-11-22T08:50:00+06:00 subtotal 970.00 BDT eligible [C2 145.50 BDT] -> C2; coupon: Applied
  ORD-1006 2026-11-22T13:10:00+06:00 subtotal 1,169.50 BDT eligible [] -> none; coupon: MORNING15 is only valid before 11:00 (Asia/Dhaka)
  received MORNING15: 3 (ORD-1001, ORD-1003, ORD-1005)
```

Working. Four orders have `couponCode = MORNING15`: 1001, 1003, 1005 and 1006. For each one:

1. **ORD-1001**, 09:15. This is before 11:00, so the coupon is valid. Subtotal 380.00: 15% = 57.00, under the 150 cap. C1 is not eligible (380 < 1,200). **C2 applied, −57.00.**
2. **ORD-1003**, 10:05. The coupon is valid. Subtotal = C x2 (980.00) + A (380.00) = 1,360.00. C2: 15% = 204.00, capped at **150.00**. C1 is also eligible (1,360 ≥ 1,200) at **100.00**. Only one cart discount can apply, and the larger wins, so **C2 applied, −150.00.**
3. **ORD-1005**, 08:50. The coupon is valid. Subtotal 970.00: 15% = 145.50, under the cap. C1 is not eligible. **C2 applied, −145.50.**
4. **ORD-1006**, 13:10. This is **after 11:00**, so the coupon is rejected ("only valid before 11:00"). C1 does not apply either. The subtotal is B (679.50) + Croissant/Fried 2/Tofu/Cheese 2 (490.00: 2 extras, so no deal, and 2 egg units, so no combo) = 1,169.50, which is under 1,200. **No discount at all.** It pays 1,169.50 + VAT 58.48 = 1,227.98, rounded to 1,228.00.

No order with the code lost it because C1 was larger. In ORD-1003, the only order where both were eligible, C2 (150) beat C1 (100).

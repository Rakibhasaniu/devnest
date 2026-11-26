# Smart Order Builder

A breakfast shop where staff build custom breakfasts, reserve shared ingredient stock, pay, and ask a sales assistant about past orders.

## Building

**Menu**:
The product, its option groups, cross-group rules, ingredients and promotions, as served by the server.
_Avoid_: Fixture, catalog

**Configuration**:
The selection of options (option -> quantity) for one breakfast that has not been saved to the cart yet.
_Avoid_: Draft, build, selection

**Violation**:
One reason a configuration breaks a group limit or a cross-group rule.
_Avoid_: Error, validation error

## Stock

**Ingredient**:
A stocked thing options consume (egg, cheese). Some options consume none and are unlimited.

**Reservation**:
The ingredients a cart item holds for 5 minutes of server time; the ingredient map is its allocation.
_Avoid_: Hold, lock

**Shortage**:
An ingredient and the exact number of units missing for a requested change.

**Sold stock**:
Ingredients turned permanent by Pay; never released again.

## Cart and orders

**Cart item**:
A configuration with a quantity of 1-3 that owns one reservation.
_Avoid_: Line (in the cart), product

**Expired cart item**:
A cart item whose reservation passed its expiry; it can be removed but not edited.

**Order**:
The single record Pay creates from all active cart items, with its totals fixed at the server time of Pay.
_Avoid_: Purchase, transaction, sale

**Order line**:
One configuration and its quantity inside an order.

## Money

**Poisha**:
The only money unit stored or computed; 100 poisha = 1 BDT.

**Payable**:
Discounted subtotal plus VAT, rounded half-up to whole BDT; what the customer pays.
_Avoid_: Total, grand total

**Revenue**:
The sum of payable over orders (VAT included).
_Avoid_: Sales, turnover

**Cart discount**:
The one discount applied to a cart subtotal: the threshold discount (C1) or the coupon (C2), whichever is larger.

**Coupon**:
A code entered at checkout; it may be entered but not applied (too late, or beaten by C1).

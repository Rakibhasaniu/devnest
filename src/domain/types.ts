/** All money values are integer poisha (1 BDT = 100 poisha). */
export type Poisha = number;

/** Selected option id -> quantity. Options with qty 0 may be omitted. */
export type Config = Record<string, number>;

export interface Option {
  id: string;
  name: string;
  price: Poisha;
  /** ingredient id -> units consumed per 1 option unit. Empty = unlimited. */
  uses: Record<string, number>;
}

export interface Group {
  id: string;
  name: string;
  min: number;
  max?: number;
  step?: number;
  maxDistinct?: number;
  maxPerOption?: number;
  options: Option[];
}

export type Rule =
  | { id: string; type: 'requires'; option: string; anyOf: string[] }
  | { id: string; type: 'excludes'; option: string; options: string[] }
  | { id: string; type: 'overrideLimit'; option: string; groupId: string; max: number };

export interface Ingredient {
  id: string;
  name: string;
  /** null = unlimited */
  stock: number | null;
}

export interface CartDiscountThreshold {
  id: string;
  type: 'threshold';
  label: string;
  amount: Poisha;
  minSubtotal: Poisha;
}
export interface CartDiscountCoupon {
  id: string;
  type: 'coupon';
  label: string;
  code: string;
  percent: number;
  cap: Poisha;
  timeZone: string;
  /** "HH:MM" local time in timeZone; valid only strictly before it */
  validBefore: string;
}
export type CartDiscount = CartDiscountThreshold | CartDiscountCoupon;

export interface Promotions {
  extrasDeal: { id: string; label: string; groupId: string; every: number };
  combo: { id: string; label: string; percent: number; conditions: { groupId: string; minUnits: number }[] };
  cartDiscounts: CartDiscount[];
  /** On equal amounts, the discount listed first wins. */
  tieBreak: string[];
  vatPercent: number;
}

export interface Menu {
  product: { id: string; name: string; basePrice: Poisha };
  currency: string;
  moneyUnit: 'poisha';
  groups: Group[];
  rules: Rule[];
  ingredients: Ingredient[];
  promotions: Promotions;
}

export interface Violation {
  code: 'min' | 'max' | 'step' | 'range' | 'maxDistinct' | 'maxPerOption' | 'requires' | 'excludes' | 'unknownOption';
  groupId?: string;
  ruleId?: string;
  message: string;
}

import menuJson from '../server/fixtures/menu.json';
import seedJson from '../server/fixtures/orders.seed.json';
import type { Menu } from '../domain/types';

export const menu = menuJson as Menu;
export const seed = seedJson;

/** Acceptance-test configurations from Section 9. */
export const A = { toast: 1, scrambled: 2, sausage: 1, ketchup: 1 };
export const B = { croissant: 1, omelette: 2, fried: 2, sausage: 1, bacon: 1, hashbrown: 1, mushroom: 1, hollandaise: 1 };
export const C = { paratha: 1, fried: 2, tofu: 1, cheese: 2, beans: 1, mushroom: 1, chili: 1 };

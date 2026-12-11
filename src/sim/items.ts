// Item definitions, inventory maths and loot tables.
//
// Weights are kilograms and every capacity check goes through `carriedWeight`
// so the HUD, the sim and the tests can never disagree about how heavy a bag is.

export type ItemCat =
  | "food"
  | "drink"
  | "med"
  | "weapon"
  | "tool"
  | "material"
  | "light"
  | "misc";

export type WeaponKind = "blunt" | "blade" | "gun";

export interface WeaponDef {
  kind: WeaponKind;
  dmg: number;
  reach: number; // in tile units
  arc: number; // radians half-arc
  windup: number; // seconds
  recover: number; // seconds
  stamina: number;
  noise: number; // tiles of noise per swing / shot
  cond: number; // max condition
  twoHanded?: boolean;
  ammo?: string;
  mag?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  cat: ItemCat;
  w: number;
  stack: boolean;
  desc?: string;
  /** food: hunger restored (0..1 of the need), thirst restored */
  food?: number;
  thirst?: number;
  /** med */
  heal?: number;
  stopsBleed?: boolean;
  curesInfection?: number;
  /** light: radius in tiles, and battery burn per minute */
  light?: { radius: number; cone: number; burn: number };
  weapon?: WeaponDef;
  /** crafting material value / barricade strength */
  tag?: string;
  color?: string;
}

const W = (kind: WeaponKind, o: Partial<WeaponDef> & { dmg: number; reach: number; cond: number }): WeaponDef => ({
  kind,
  arc: 0.85,
  windup: 0.22,
  recover: 0.42,
  stamina: 0.08,
  noise: 4,
  ...o,
});

export const ITEMS: Record<string, ItemDef> = {};
function def(d: ItemDef) {
  ITEMS[d.id] = d;
}

// ── food & drink ──────────────────────────────────────────────────────────────
def({ id: "beans", name: "Can of beans", cat: "food", w: 0.4, stack: true, food: 0.34, desc: "Cold, salty, still good." });
def({ id: "soup", name: "Can of soup", cat: "food", w: 0.42, stack: true, food: 0.3, thirst: 0.1 });
def({ id: "cereal", name: "Cereal box", cat: "food", w: 0.5, stack: true, food: 0.3 });
def({ id: "chips", name: "Bag of chips", cat: "food", w: 0.2, stack: true, food: 0.12, thirst: -0.05 });
def({ id: "bread", name: "Stale bread", cat: "food", w: 0.3, stack: true, food: 0.2 });
def({ id: "apple", name: "Apple", cat: "food", w: 0.15, stack: true, food: 0.12, thirst: 0.06 });
def({ id: "berries", name: "Wild berries", cat: "food", w: 0.1, stack: true, food: 0.08, thirst: 0.05 });
def({ id: "cooked", name: "Cooked meal", cat: "food", w: 0.4, stack: true, food: 0.5, desc: "Hot food. A small mercy." });
def({ id: "water", name: "Water bottle", cat: "drink", w: 0.6, stack: false, thirst: 0.55, desc: "Clean water. Refill at a sink or a rain collector." });
def({ id: "water_dirty", name: "Tainted water", cat: "drink", w: 0.6, stack: false, thirst: 0.55, desc: "Boil it at a fire, or risk the fever." });
def({ id: "soda", name: "Soda can", cat: "drink", w: 0.35, stack: true, thirst: 0.35, food: 0.06 });
def({ id: "whiskey", name: "Whiskey", cat: "drink", w: 0.8, stack: false, thirst: -0.05, heal: 3, desc: "Burns. Steadies the hands." });

// ── medical ──────────────────────────────────────────────────────────────────
def({ id: "bandage", name: "Bandage", cat: "med", w: 0.05, stack: true, stopsBleed: true, heal: 4 });
def({ id: "rags", name: "Ripped sheets", cat: "med", w: 0.04, stack: true, stopsBleed: true, heal: 2 });
def({ id: "pills", name: "Painkillers", cat: "med", w: 0.05, stack: true, heal: 6 });
def({ id: "antibiotics", name: "Antibiotics", cat: "med", w: 0.05, stack: true, curesInfection: 0.35, heal: 5, desc: "Slows the fever. Not a cure." });
def({ id: "disinfect", name: "Disinfectant", cat: "med", w: 0.3, stack: false, curesInfection: 0.15 });

// ── weapons ──────────────────────────────────────────────────────────────────
def({
  id: "crowbar", name: "Crowbar", cat: "weapon", w: 1.6, stack: false, color: "#8a5a4a",
  weapon: W("blunt", { dmg: 17, reach: 1.15, cond: 90, noise: 6, windup: 0.26, recover: 0.46 }),
  desc: "Heavy, honest. Pries doors too.",
});
def({
  id: "axe", name: "Fire axe", cat: "weapon", w: 2.4, stack: false, color: "#a8552f",
  weapon: W("blade", { dmg: 30, reach: 1.2, arc: 0.7, cond: 70, noise: 7, windup: 0.34, recover: 0.62, stamina: 0.12, twoHanded: true }),
});
def({
  id: "bat", name: "Baseball bat", cat: "weapon", w: 1.3, stack: false, color: "#b08a55",
  weapon: W("blunt", { dmg: 19, reach: 1.25, cond: 55, noise: 6 }),
});
def({
  id: "knife", name: "Kitchen knife", cat: "weapon", w: 0.4, stack: false, color: "#b9bcc0",
  weapon: W("blade", { dmg: 11, reach: 0.8, arc: 0.6, cond: 40, noise: 2, windup: 0.12, recover: 0.28, stamina: 0.05 }),
});
def({
  id: "hammer", name: "Hammer", cat: "weapon", w: 0.9, stack: false, color: "#8f8f95",
  weapon: W("blunt", { dmg: 12, reach: 0.9, cond: 60, noise: 5, windup: 0.18, recover: 0.34 }),
  tag: "hammer", desc: "Builds barricades and fires.",
});
def({
  id: "pistol", name: "Pistol", cat: "weapon", w: 1.0, stack: false, color: "#5a5a60",
  weapon: W("gun", { dmg: 46, reach: 9, arc: 0.05, cond: 60, noise: 34, windup: 0.06, recover: 0.3, stamina: 0.02, ammo: "ammo9", mag: 12 }),
  desc: "Loud. Everything in the block will hear it.",
});
def({
  id: "ammo9", name: "9mm rounds", cat: "misc", w: 0.012, stack: true,
});
def({
  id: "shotgun", name: "Shotgun", cat: "weapon", w: 3.2, stack: false, color: "#5d4a3a",
  weapon: W("gun", { dmg: 95, reach: 5.5, arc: 0.22, cond: 50, noise: 44, windup: 0.14, recover: 0.85, stamina: 0.06, ammo: "shells", mag: 6, twoHanded: true }),
});
def({ id: "shells", name: "Shotgun shells", cat: "misc", w: 0.03, stack: true });
def({
  id: "spear", name: "Wood spear", cat: "weapon", w: 1.4, stack: false, color: "#a58a5f",
  weapon: W("blade", { dmg: 13, reach: 1.65, arc: 0.55, cond: 34, noise: 3, windup: 0.3, recover: 0.5, stamina: 0.07, twoHanded: true }),
  desc: "Reach. Keeps the teeth away from you.",
});
def({
  id: "nailbat", name: "Nail bat", cat: "weapon", w: 1.7, stack: false, color: "#b08a55",
  weapon: W("blunt", { dmg: 27, reach: 1.25, arc: 0.8, cond: 70, noise: 7, windup: 0.3, recover: 0.55, stamina: 0.11, twoHanded: true }),
  desc: "Carpentry, reconsidered.",
});

// ── tools, light, materials ──────────────────────────────────────────────────
def({ id: "flashlight", name: "Flashlight", cat: "light", w: 0.4, stack: false, light: { radius: 9, cone: 0.5, burn: 0.06 }, tag: "light" });
def({ id: "lighter", name: "Lighter", cat: "tool", w: 0.05, stack: false, tag: "fire" });
def({ id: "plank", name: "Wooden plank", cat: "material", w: 0.9, stack: true, tag: "plank" });
def({ id: "nails", name: "Nails", cat: "material", w: 0.02, stack: true, tag: "nail" });
def({ id: "sheet", name: "Bedsheet", cat: "material", w: 0.3, stack: true, tag: "sheet" });
def({ id: "scrap", name: "Scrap metal", cat: "material", w: 0.5, stack: true, tag: "scrap" });
def({ id: "can", name: "Empty can", cat: "material", w: 0.05, stack: true, tag: "can", desc: "A rain collector needs cans and a sheet." });
def({ id: "matches", name: "Matches", cat: "tool", w: 0.03, stack: true, tag: "fire" });
def({ id: "battery", name: "Battery", cat: "misc", w: 0.08, stack: true, desc: "Recharges a flashlight." });
def({ id: "note", name: "Hand-written note", cat: "misc", w: 0.02, stack: false });
def({ id: "key", name: "Rusted key", cat: "misc", w: 0.02, stack: false });
def({ id: "cigs", name: "Cigarettes", cat: "misc", w: 0.05, stack: true });
def({ id: "seeds", name: "Seed packet", cat: "misc", w: 0.04, stack: true });

export function itemName(id: string): string {
  return ITEMS[id]?.name ?? id;
}
export function itemW(id: string): number {
  return ITEMS[id]?.w ?? 0;
}

export interface Stack {
  id: string;
  n: number;
  /** 0..1 remaining durability for weapons/light */
  cond?: number;
  /** flashlight charge 0..1 */
  charge?: number;
}

export const BAG_BASE = 8.5; // kg carried before any bag
export const BAG_KG = 4.5;

export function carriedWeight(inv: Stack[]): number {
  let w = 0;
  for (const s of inv) w += itemW(s.id) * s.n;
  return w;
}

export function capacity(s: { inv: Stack[]; bagKg: number }): number {
  return BAG_BASE + s.bagKg;
}

export function countItem(inv: Stack[], id: string): number {
  let n = 0;
  for (const s of inv) if (s.id === id) n += s.n;
  return n;
}

export function addItem(inv: Stack[], id: string, n = 1): boolean {
  const d = ITEMS[id];
  if (!d) return false;
  if (d.stack) {
    const found = inv.find((s) => s.id === id);
    if (found) {
      found.n += n;
      return true;
    }
    inv.push({ id, n });
    return true;
  }
  // non-stackables each get their own stack, with per-item state
  for (let i = 0; i < n; i++) {
    const s: Stack = { id, n: 1 };
    if (d.weapon) s.cond = 1;
    if (d.light) s.charge = 1;
    inv.push(s);
  }
  return true;
}

/** Remove up to n of an id; returns how many were actually removed. */
export function removeItem(inv: Stack[], id: string, n = 1): number {
  let left = n;
  for (let i = inv.length - 1; i >= 0 && left > 0; i--) {
    const s = inv[i] as Stack;
    if (s.id !== id) continue;
    const take = Math.min(s.n, left);
    s.n -= take;
    left -= take;
    if (s.n <= 0) inv.splice(i, 1);
  }
  return n - left;
}

export function findStack(inv: Stack[], id: string): Stack | undefined {
  return inv.find((s) => s.id === id);
}

export function equippedWeapon(inv: Stack[], handId: string | null): Stack | null {
  if (!handId) return null;
  return inv.find((s) => s.id === handId) ?? null;
}

// ── loot tables ──────────────────────────────────────────────────────────────
export type ContainerKind =
  | "crate"
  | "cabinet"
  | "fridge"
  | "shelf"
  | "desk"
  | "trunk"
  | "locker"
  | "closet"
  | "nightstand"
  | "counter"
  | "dumpster"
  | "corpse"
  | "mailbox";

interface LootEntry {
  id: string;
  min: number;
  max: number;
  p: number;
}

const LOOT: Record<ContainerKind, LootEntry[]> = {
  fridge: [
    { id: "soda", min: 1, max: 3, p: 0.5 },
    { id: "water", min: 1, max: 1, p: 0.25 },
    { id: "apple", min: 1, max: 3, p: 0.4 },
    { id: "bread", min: 1, max: 1, p: 0.25 },
    { id: "beans", min: 1, max: 2, p: 0.2 },
  ],
  cabinet: [
    { id: "beans", min: 1, max: 2, p: 0.42 },
    { id: "soup", min: 1, max: 2, p: 0.3 },
    { id: "cereal", min: 1, max: 1, p: 0.3 },
    { id: "chips", min: 1, max: 2, p: 0.28 },
    { id: "cooked", min: 1, max: 1, p: 0.06 },
    { id: "can", min: 1, max: 2, p: 0.3 },
    { id: "whiskey", min: 1, max: 1, p: 0.14 },
    { id: "matches", min: 1, max: 1, p: 0.18 },
    { id: "pills", min: 1, max: 2, p: 0.16 },
  ],
  crate: [
    { id: "plank", min: 1, max: 3, p: 0.5 },
    { id: "nails", min: 4, max: 12, p: 0.4 },
    { id: "scrap", min: 1, max: 2, p: 0.35 },
    { id: "sheet", min: 1, max: 2, p: 0.2 },
    { id: "hammer", min: 1, max: 1, p: 0.12 },
    { id: "lighter", min: 1, max: 1, p: 0.14 },
  ],
  shelf: [
    { id: "beans", min: 1, max: 3, p: 0.35 },
    { id: "cereal", min: 1, max: 2, p: 0.3 },
    { id: "soda", min: 1, max: 3, p: 0.3 },
    { id: "battery", min: 1, max: 2, p: 0.25 },
    { id: "nails", min: 4, max: 10, p: 0.2 },
    { id: "cigs", min: 1, max: 2, p: 0.18 },
    { id: "pills", min: 1, max: 1, p: 0.14 },
  ],
  desk: [
    { id: "pills", min: 1, max: 2, p: 0.25 },
    { id: "cigs", min: 1, max: 1, p: 0.2 },
    { id: "note", min: 1, max: 1, p: 0.34 },
    { id: "battery", min: 1, max: 2, p: 0.2 },
    { id: "knife", min: 1, max: 1, p: 0.16 },
    { id: "matches", min: 1, max: 1, p: 0.16 },
  ],
  trunk: [
    { id: "plank", min: 1, max: 2, p: 0.35 },
    { id: "scrap", min: 1, max: 3, p: 0.3 },
    { id: "bat", min: 1, max: 1, p: 0.16 },
    { id: "crowbar", min: 1, max: 1, p: 0.14 },
    { id: "ammo9", min: 6, max: 18, p: 0.12 },
    { id: "bandage", min: 1, max: 2, p: 0.25 },
    { id: "water", min: 1, max: 1, p: 0.2 },
  ],
  locker: [
    { id: "bandage", min: 1, max: 3, p: 0.4 },
    { id: "pills", min: 1, max: 2, p: 0.3 },
    { id: "antibiotics", min: 1, max: 1, p: 0.12 },
    { id: "disinfect", min: 1, max: 1, p: 0.16 },
    { id: "sheet", min: 1, max: 2, p: 0.3 },
    { id: "flashlight", min: 1, max: 1, p: 0.1 },
  ],
  closet: [
    { id: "sheet", min: 1, max: 3, p: 0.4 },
    { id: "rags", min: 2, max: 5, p: 0.3 },
    { id: "bat", min: 1, max: 1, p: 0.12 },
    { id: "hammer", min: 1, max: 1, p: 0.1 },
    { id: "pills", min: 1, max: 1, p: 0.14 },
  ],
  nightstand: [
    { id: "note", min: 1, max: 1, p: 0.4 },
    { id: "pills", min: 1, max: 1, p: 0.3 },
    { id: "battery", min: 1, max: 2, p: 0.25 },
    { id: "cigs", min: 1, max: 1, p: 0.2 },
    { id: "knife", min: 1, max: 1, p: 0.1 },
    { id: "ammo9", min: 4, max: 10, p: 0.1 },
  ],
  counter: [
    { id: "knife", min: 1, max: 1, p: 0.35 },
    { id: "can", min: 1, max: 2, p: 0.3 },
    { id: "beans", min: 1, max: 1, p: 0.25 },
    { id: "matches", min: 1, max: 1, p: 0.2 },
    { id: "whiskey", min: 1, max: 1, p: 0.12 },
  ],
  dumpster: [
    { id: "rags", min: 2, max: 6, p: 0.4 },
    { id: "scrap", min: 1, max: 2, p: 0.35 },
    { id: "can", min: 1, max: 3, p: 0.4 },
    { id: "plank", min: 1, max: 2, p: 0.2 },
    { id: "bandage", min: 1, max: 2, p: 0.16 },
  ],
  corpse: [
    { id: "rags", min: 1, max: 3, p: 0.4 },
    { id: "pills", min: 1, max: 1, p: 0.15 },
    { id: "note", min: 1, max: 1, p: 0.2 },
    { id: "ammo9", min: 3, max: 9, p: 0.12 },
    { id: "whiskey", min: 1, max: 1, p: 0.1 },
  ],
  mailbox: [
    { id: "note", min: 1, max: 1, p: 0.3 },
    { id: "key", min: 1, max: 1, p: 0.08 },
    { id: "cigs", min: 1, max: 1, p: 0.1 },
  ],
};

export function rollLoot(rng: () => number, kind: ContainerKind, richness = 1): Stack[] {
  const out: Stack[] = [];
  const table = LOOT[kind];
  for (const e of table) {
    if (rng() > e.p * richness) continue;
    const n = e.min + Math.floor(rng() * (e.max - e.min + 1));
    if (n <= 0) continue;
    addItem(out, e.id, n);
  }
  return out;
}

/** Weapon durability: returns condition 0..1 after wear. */
export function wearWeapon(s: Stack): void {
  const d = ITEMS[s.id];
  if (!d?.weapon) return;
  const cond = s.cond ?? 1;
  s.cond = Math.max(0, cond - 1 / d.weapon.cond);
}

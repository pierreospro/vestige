// Crafting, structure placement and barricades.
//
// Every recipe gate returns a human-readable reason, and the build menu prints
// that exact string — the UI cannot promise something the sim will refuse.

import { clamp, dist } from "../core/util";
import { addItem, countItem, ITEMS, removeItem, type Stack } from "./items";
import { addXp, notice, type GameState, type Structure, type StructureKind } from "./state";
import { blockedAt, idx, openingAt, rebuildWallIndex, tileAt, T, TILE, type Building, type Opening, type WallSeg, type World } from "./world";

export interface Recipe {
  id: string;
  name: string;
  desc: string;
  cost: Record<string, number>;
  tools?: string[];
  fire?: boolean;
  /** item produced into the bag */
  outItem?: string;
  outN?: number;
  /** structure placed in the world */
  outStructure?: StructureKind;
  /** seconds of work */
  time: number;
  skill?: "craft";
}

export const RECIPES: Recipe[] = [
  { id: "campfire", name: "Campfire", desc: "Warmth, light, cooking. Place it and light it.", cost: { plank: 4, scrap: 2 }, tools: ["lighter"], outStructure: "campfire", time: 3 },
  { id: "collector", name: "Rain collector", desc: "Catches rain. Drink or boil what it holds.", cost: { plank: 3, sheet: 2, can: 3 }, outStructure: "collector", time: 4 },
  { id: "cot", name: "Bedroll", desc: "Sleep anywhere. Better than the floor.", cost: { sheet: 2, plank: 1 }, outStructure: "cot", time: 3 },
  { id: "stash", name: "Storage crate", desc: "A place to leave what you cannot carry.", cost: { plank: 5 }, outStructure: "stash", time: 3 },
  { id: "spikes", name: "Spike trap", desc: "Tears the feet of anything that crosses it.", cost: { plank: 2, scrap: 4 }, outStructure: "spikes", time: 3 },
  { id: "wall", name: "Wooden wall", desc: "A solid tile of planks. Blocks a doorway for good.", cost: { plank: 6, nails: 8 }, tools: ["hammer"], outStructure: "wall", time: 5 },
  { id: "barricade", name: "Board up", desc: "Nail planks over the nearest door or window.", cost: { plank: 2, nails: 4 }, tools: ["hammer"], time: 3 },
  { id: "torch", name: "Torch", desc: "A rag on a stick. Light that burns down.", cost: { plank: 1, sheet: 1 }, tools: ["lighter"], outItem: "torch", outN: 1, time: 1 },
  { id: "spear", name: "Wood spear", desc: "Long reach, poor damage. Keeps them off you.", cost: { plank: 2 }, tools: ["knife"], outItem: "spear", outN: 1, time: 2 },
  { id: "nailbat", name: "Nail bat", desc: "A bat with teeth.", cost: { nails: 10 }, tools: ["bat", "hammer"], outItem: "nailbat", outN: 1, time: 3 },
  { id: "bandages", name: "Rip bandages", desc: "One sheet becomes four bandages.", cost: { sheet: 1 }, outItem: "bandage", outN: 4, time: 1 },
  { id: "purify", name: "Boil water", desc: "Makes tainted water safe. Needs a lit fire.", cost: {}, fire: true, outItem: "water", outN: 1, time: 3 },
  { id: "cook", name: "Cook a meal", desc: "Hot food lifts the spirit as much as the body.", cost: {}, fire: true, outItem: "cooked", outN: 1, time: 4 },
];

export function recipeById(id: string): Recipe | undefined {
  return RECIPES.find((r) => r.id === id);
}

export function litFireNear(s: GameState, x: number, y: number, range = TILE * 2.4): Structure | null {
  for (const st of s.structures) if (st.kind === "campfire" && st.lit && dist(st.x, st.y, x, y) < range) return st;
  return null;
}

/** Why a recipe cannot be used right now, or "" when it can. */
export function gateReason(s: GameState, w: World, r: Recipe): string {
  const p = s.player;
  for (const [id, n] of Object.entries(r.cost)) {
    const have = countItem(p.inv, id);
    if (have < n) return `Need ${n}× ${ITEMS[id]?.name ?? id} (have ${have})`;
  }
  for (const t of r.tools ?? []) {
    if (countItem(p.inv, t) <= 0) return `Need a ${ITEMS[t]?.name ?? t}`;
  }
  if (r.fire && !litFireNear(s, p.x, p.y)) return "Need a lit campfire nearby";
  if (r.outStructure) {
    const spot = placeSpot(s, w);
    if (!spot) return "No room to place it here";
  }
  if (r.id === "barricade") {
    const b = barricadeTarget(s, w);
    if (!b) return "Stand next to a door or window";
    if (b.op.o.barricade >= 4) return "That is already boarded shut";
  }
  if (r.id === "purify" && countItem(p.inv, "water_dirty") <= 0) return "No tainted water to boil";
  if (r.id === "cook" && countItem(p.inv, "beans") + countItem(p.inv, "soup") <= 0) return "Nothing to cook";
  return "";
}

/** The structure the player would place at their feet. */
export function placeSpot(s: GameState, w: World): { tx: number; ty: number } | null {
  const p = s.player;
  const cand: Array<[number, number]> = [
    [Math.round(p.x / TILE), Math.round(p.y / TILE)],
    [Math.floor(p.x / TILE), Math.floor(p.y / TILE)],
    [Math.floor(p.x / TILE) + 1, Math.floor(p.y / TILE)],
    [Math.floor(p.x / TILE), Math.floor(p.y / TILE) + 1],
    [Math.floor(p.x / TILE) - 1, Math.floor(p.y / TILE)],
    [Math.floor(p.x / TILE), Math.floor(p.y / TILE) - 1],
  ];
  for (const [tx, ty] of cand) {
    if (tx < 2 || ty < 2) continue;
    if (blockedAt(w, tx * TILE + TILE / 2, ty * TILE + TILE / 2, 9)) continue;
    const t = tileAt(w, tx, ty);
    if (t === T.Water) continue;
    // do not stack structures on one tile
    if (s.structures.some((st) => st.tx === tx && st.ty === ty)) continue;
    return { tx, ty };
  }
  return null;
}

function newId(s: GameState): number {
  return s.structures.reduce((m, st) => Math.max(m, st.id), 0) + 1;
}

export function placeStructure(s: GameState, w: World, kind: StructureKind, tx: number, ty: number): Structure | null {
  const st: Structure = {
    id: newId(s),
    kind,
    x: tx * TILE + TILE / 2,
    y: ty * TILE + TILE / 2,
    tx,
    ty,
    hp: kind === "wall" ? 260 : kind === "spikes" ? 120 : 80,
    fuel: kind === "campfire" ? 90 : 0,
    water: 0,
    lit: kind === "campfire",
    items: kind === "stash" ? [] : undefined,
  };
  if (kind === "campfire") {
    w.lights.push({ x: st.x, y: st.y, r: 6.5, color: "#ffab5e", i: 0.9, flicker: 0.5, on: true });
    st.id = newId(s);
  }
  if (kind === "wall" || kind === "campfire" || kind === "collector" || kind === "stash") w.blocked[idx(tx, ty)] = 1;
  s.structures.push(st);
  return st;
}

/** Nearest door/window the player could board up. */
export interface BarricadeTarget {
  tx: number;
  ty: number;
  op: { seg: WallSeg; o: Opening; b: Building };
}

export function barricadeTarget(s: GameState, w: World): BarricadeTarget | null {
  const p = s.player;
  const ptx = Math.floor(p.x / TILE);
  const pty = Math.floor(p.y / TILE);
  let best: BarricadeTarget | null = null;
  let bestScore = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = ptx + dx;
      const ty = pty + dy;
      const op = openingAt(w, tx, ty);
      if (!op) continue;
      const ox = tx * TILE + TILE / 2;
      const oy = ty * TILE + TILE / 2;
      const d = Math.hypot(ox - p.x, oy - p.y);
      // prefer what the player is looking at, then proximity
      const facing = Math.cos(p.dir) * (ox - p.x) + Math.sin(p.dir) * (oy - p.y);
      const score = d - facing * 0.8;
      if (score < bestScore) {
        bestScore = score;
        best = { tx, ty, op };
      }
    }
  }
  return best;
}

export interface CraftResult {
  ok: boolean;
  reason?: string;
}

export function craft(s: GameState, w: World, id: string): CraftResult {
  const r = recipeById(id);
  if (!r) return { ok: false, reason: "Unknown recipe" };
  const why = gateReason(s, w, r);
  if (why) return { ok: false, reason: why };
  const p = s.player;

  // barricading resolves against the opening, not the bag
  if (r.id === "barricade") {
    const t = barricadeTarget(s, w);
    if (!t) return { ok: false, reason: "Stand next to a door or window" };
    for (const [iid, n] of Object.entries(r.cost)) removeItem(p.inv, iid, n);
    t.op.o.barricade = Math.min(4, t.op.o.barricade + 1);
    t.op.o.hp = 45 + t.op.o.barricade * 30;
    t.op.o.curtain = false;
    w.blocked[idx(t.tx, t.ty)] = 1;
    rebuildWallIndex(w);
    notice(s, `Boarded: ${t.op.b.name}, ${t.op.o.kind}. (${t.op.o.barricade}/4)`, "good");
    s.stats.crafted++;
    addXp(s, "craft", 6);
    return { ok: true };
  }

  // purify/cook consume inputs
  if (r.id === "purify") removeItem(p.inv, "water_dirty", 1);
  if (r.id === "cook") {
    if (countItem(p.inv, "beans") > 0) removeItem(p.inv, "beans", 1);
    else removeItem(p.inv, "soup", 1);
  }
  for (const [iid, n] of Object.entries(r.cost)) removeItem(p.inv, iid, n);

  if (r.outStructure) {
    const spot = placeSpot(s, w);
    if (!spot) return { ok: false, reason: "No room to place it here" };
    const st = placeStructure(s, w, r.outStructure, spot.tx, spot.ty);
    notice(s, `${r.name} built.`, "good");
    if (r.outStructure === "campfire" && st) {
      // a campfire needs a light and heat: fuel burns down over hours
      st.lit = true;
      notice(s, "The fire catches. It will not last forever.", "good");
    }
  }
  if (r.outItem) {
    addItem(p.inv, r.outItem, r.outN ?? 1);
    if (r.outItem === "water") notice(s, "Water boiled clean.", "good");
    else if (r.outItem === "cooked") notice(s, "Something warm, at last.", "good");
    else notice(s, `Made ${r.outN ?? 1}× ${ITEMS[r.outItem]?.name ?? r.outItem}.`, "good");
  }
  s.stats.crafted++;
  addXp(s, "craft", r.outStructure ? 8 : 5);
  return { ok: true };
}

export function updateStructures(s: GameState, w: World, dtMin: number): void {
  for (const st of s.structures) {
    if (st.kind === "campfire" && st.lit) {
      st.fuel -= dtMin;
      if (st.fuel <= 0) {
        st.lit = false;
        st.fuel = 0;
        notice(s, "The campfire gutters out.", "warn");
      }
      const light = w.lights.find((l) => Math.abs(l.x - st.x) < 1 && Math.abs(l.y - st.y) < 1);
      if (light) light.on = st.lit;
    }
    if (st.kind === "collector" && (s.weather.kind === "rain" || s.weather.kind === "storm")) {
      st.water = clamp(st.water + 0.0009 * dtMin * s.weather.intensity, 0, 1);
    }
  }
}

/** Spikes hurt bodies crossing them; walls lose hp to bodies at them. */
export function structureDamage(s: GameState, w: World, dt: number): void {
  for (const st of s.structures) {
    if (st.kind !== "spikes" || st.hp <= 0) continue;
    for (const z of s.zombies) {
      if (z.state === "dead" || z.state === "down") continue;
      if (dist(z.x, z.y, st.x, st.y) > 16) continue;
      z.hp -= 12 * dt;
      z.crippled = Math.max(z.crippled, 4);
      st.hp -= 2 * dt;
      if (z.hp <= 0) {
        z.state = "dead";
        s.kills++;
        w.decals.push({ x: z.x, y: z.y, kind: "blood", r: 12, a: 0.5, rot: 0 });
      }
    }
    if (st.hp <= 0) notice(s, "A spike trap has been trampled flat.", "warn");
  }
  s.structures = s.structures.filter((st) => st.hp > 0);
}

/** Refill a bottle at a sink, well or collector. */
export function fillWater(s: GameState, w: World, source: { x: number; y: number; st?: Structure }): boolean {
  const p = s.player;
  const bottle = p.inv.find((i) => i.id === "water" && i.n > 0) ?? p.inv.find((i) => i.id === "water_dirty");
  if (source.st) {
    if (source.st.water < 0.15) {
      notice(s, "The collector is nearly dry.", "warn");
      return false;
    }
    source.st.water = clamp(source.st.water - 0.15, 0, 1);
  }
  if (!bottle) {
    notice(s, "You need a bottle to carry water.", "warn");
    return false;
  }
  // swapping a clean bottle for dirty water is a real decision, so ask the sim
  removeItem(p.inv, bottle.id, 1);
  addItem(p.inv, "water_dirty", 1);
  notice(s, "Filled with untreated water. Boil it before drinking.", "info");
  void w;
  return true;
}
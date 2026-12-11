// World interaction: what is under the player's reach, and what pressing E does.
//
// `findInteraction` is the single source of truth for the "E — ..." prompt, so
// the label the player reads and the action that runs are decided in one place.

import { clamp, dist } from "../core/util";
import { addItem, capacity, carriedWeight, itemW, ITEMS, type Stack } from "./items";
import { addXp, notice, type GameState, type Structure } from "./state";
import { blockedAt, idx, openingAt, PROP_DEFS, TILE, type Prop, type World } from "./world";
import { fillWater, litFireNear } from "./craft";

export type InteractionKind = "container" | "water" | "bed" | "fire" | "collector" | "stash" | "corpse" | "door";

export interface Interaction {
  kind: InteractionKind;
  label: string;
  hint: string;
  x: number;
  y: number;
  prop?: Prop;
  st?: Structure;
}

const REACH = TILE * 1.35;

export function findInteraction(s: GameState, w: World): Interaction | null {
  const p = s.player;
  let best: Interaction | null = null;
  let bestD = REACH;

  const consider = (i: Interaction) => {
    const d = dist(i.x, i.y, p.x, p.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  };

  for (const prop of w.props) {
    const d = dist(prop.x, prop.y, p.x, p.y);
    if (d > REACH) continue;
    const def = PROP_DEFS[prop.kind];
    if (prop.container && !prop.container.searched) {
      consider({ kind: "container", label: `Search ${def.name.toLowerCase()}`, hint: "E", x: prop.x, y: prop.y, prop });
    } else if (prop.container && prop.container.items.length > 0) {
      consider({ kind: "container", label: `Open ${def.name.toLowerCase()}`, hint: "E", x: prop.x, y: prop.y, prop });
    }
    if (def.water) consider({ kind: "water", label: `Fill bottle at ${def.name.toLowerCase()}`, hint: "E", x: prop.x, y: prop.y, prop });
    if (prop.kind === "bed") consider({ kind: "bed", label: "Sleep", hint: "E", x: prop.x, y: prop.y, prop });
  }

  for (const st of s.structures) {
    const d = dist(st.x, st.y, p.x, p.y);
    if (d > REACH + 8) continue;
    if (st.kind === "campfire") {
      if (!st.lit) consider({ kind: "fire", label: "Light campfire", hint: "E", x: st.x, y: st.y, st });
      else consider({ kind: "fire", label: "Warm your hands", hint: "E", x: st.x, y: st.y, st });
    }
    if (st.kind === "collector") consider({ kind: "collector", label: `Fill bottle (${Math.round(st.water * 100)}%)`, hint: "E", x: st.x, y: st.y, st });
    if (st.kind === "stash") consider({ kind: "stash", label: "Open crate", hint: "E", x: st.x, y: st.y, st });
    if (st.kind === "cot") consider({ kind: "bed", label: "Sleep on bedroll", hint: "E", x: st.x, y: st.y, st });
  }

  // doors and windows the player is facing: barricade prompt is handled by the
  // build menu, but a closed door can be opened
  const ftx = Math.floor((p.x + Math.cos(p.dir) * TILE * 0.8) / TILE);
  const fty = Math.floor((p.y + Math.sin(p.dir) * TILE * 0.8) / TILE);
  const op = openingAt(w, ftx, fty);
  if (op && op.o.kind === "door") {
    const walkable = !blockedAt(w, ftx * TILE + TILE / 2, fty * TILE + TILE / 2, 6);
    consider({ kind: "door", label: walkable ? "Close door" : "Open door", hint: "E", x: ftx * TILE + TILE / 2, y: fty * TILE + TILE / 2 });
  }
  return best;
}

/** What the interaction opened, for the UI panel. */
export interface OpenLoot {
  title: string;
  items: Stack[];
  prop?: Prop;
  st?: Structure;
  searched: boolean;
}

export function interact(s: GameState, w: World, i: Interaction): OpenLoot | null {
  const p = s.player;
  switch (i.kind) {
    case "container": {
      const prop = i.prop as Prop;
      const c = prop.container;
      if (!c) return null;
      const def = PROP_DEFS[prop.kind];
      if (!c.searched) {
        c.searched = true;
        s.stats.looted++;
        addXp(s, "craft", 0.5);
        if (c.items.length === 0) notice(s, `The ${def.name.toLowerCase()} is empty.`, "info");
      }
      return { title: def.name, items: c.items, prop, searched: c.searched };
    }
    case "stash": {
      const st = i.st as Structure;
      st.items ??= [];
      return { title: "Storage crate", items: st.items, st, searched: true };
    }
    case "water": {
      fillWater(s, w, { x: i.x, y: i.y });
      return null;
    }
    case "collector": {
      const st = i.st as Structure;
      fillWater(s, w, { x: i.x, y: i.y, st });
      return null;
    }
    case "fire": {
      const st = i.st as Structure;
      if (!st.lit) {
        if (!p.inv.some((it) => ITEMS[it.id]?.tag === "fire")) {
          notice(s, "You need a lighter or matches.", "warn");
          return null;
        }
        st.lit = true;
        st.fuel = Math.max(st.fuel, 60);
        const light = w.lights.find((l) => Math.abs(l.x - st.x) < 1 && Math.abs(l.y - st.y) < 1);
        if (light) light.on = true;
        notice(s, "The fire catches. Stay warm.", "good");
      } else {
        p.cold = clamp(p.cold - 0.25, 0, 1);
        p.wet = clamp(p.wet - 0.3, 0, 1);
        p.morale = clamp(p.morale + 0.04, 0, 1);
        notice(s, "You hold your hands over the flames for a moment.", "info");
      }
      return null;
    }
    case "bed": {
      p.asleep = true;
      notice(s, "You close your eyes. The house settles.", "info");
      return null;
    }
    case "door": {
      const ftx = Math.floor((p.x + Math.cos(p.dir) * TILE * 0.8) / TILE);
      const fty = Math.floor((p.y + Math.sin(p.dir) * TILE * 0.8) / TILE);
      const ix = idx(ftx, fty);
      const isBlocked = (w.blocked[ix] as number) > 0;
      if (isBlocked && openingAt(w, ftx, fty)?.o.barricade) {
        notice(s, "It is boarded shut. Tear the boards off from the build menu.", "warn");
        return null;
      }
      w.blocked[ix] = isBlocked ? 0 : 1;
      notice(s, isBlocked ? "The door swings open." : "The door closes.", "info");
      s.noise.push({ x: i.x, y: i.y, r: 90, s: 0.25 });
      return null;
    }
    default:
      return null;
  }
}

/** Move a stack from a container into the bag, respecting weight. */
export function takeItem(s: GameState, from: Stack[], stack: Stack, n = 1): boolean {
  const p = s.player;
  const def = ITEMS[stack.id];
  if (!def) return false;
  const amount = Math.min(n, stack.n);
  const weight = itemW(stack.id) * amount;
  if (carriedWeight(p.inv) + weight > capacity(p)) {
    notice(s, "Too heavy. Drop something first.", "warn");
    return false;
  }
  const taken = Math.min(amount, stack.n);
  addItem(p.inv, stack.id, taken);
  // keep durability for non-stackables
  if (!def.stack) {
    const added = p.inv.find((i) => i.id === stack.id && i.cond === undefined) ?? p.inv[p.inv.length - 1];
    if (added) {
      if (stack.cond !== undefined) added.cond = stack.cond;
      if (stack.charge !== undefined) added.charge = stack.charge;
    }
  }
  stack.n -= taken;
  if (stack.n <= 0) from.splice(from.indexOf(stack), 1);
  return true;
}

export function takeAll(s: GameState, from: Stack[]): void {
  for (const st of [...from]) takeItem(s, from, st, st.n);
}

export function dropItem(s: GameState, stack: Stack, n = 1): void {
  const p = s.player;
  const amount = Math.min(n, stack.n);
  stack.n -= amount;
  if (stack.n <= 0) p.inv.splice(p.inv.indexOf(stack), 1);
  if (p.handId === stack.id && !p.inv.some((i) => i.id === stack.id)) p.handId = null;
  notice(s, `Dropped ${amount}× ${ITEMS[stack.id]?.name ?? stack.id}.`, "info");
}

/** Campfire cooking prompt convenience. */
export function hasFire(s: GameState): boolean {
  return litFireNear(s, s.player.x, s.player.y) !== null;
}

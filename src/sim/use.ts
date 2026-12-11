// Using things: food, medicine, weapons in hand, lights.

import { clamp } from "../core/util";
import { countItem, ITEMS, removeItem, type Stack } from "./items";
import { addXp, notice, type GameState } from "./state";

export type UseResult = "used" | "equipped" | "unequipped" | "none";

/** Equip / unequip a weapon, tool or light. */
export function equip(s: GameState, id: string): UseResult {
  const p = s.player;
  const def = ITEMS[id];
  if (!def) return "none";
  if (def.light) {
    if (p.lightId === id) {
      p.lightId = null;
      notice(s, `${def.name} off.`, "info");
      return "unequipped";
    }
    const st = p.inv.find((i) => i.id === id);
    if (st && (st.charge ?? 1) <= 0) {
      notice(s, `${def.name} is dead. Need a battery.`, "warn");
      return "none";
    }
    p.lightId = id;
    notice(s, `${def.name} on.`, "info");
    return "equipped";
  }
  if (def.weapon || def.tag === "hammer" || def.cat === "weapon") {
    if (p.handId === id) {
      p.handId = null;
      notice(s, "Empty hands.", "info");
      return "unequipped";
    }
    p.handId = id;
    return "equipped";
  }
  return "none";
}

/** Eat, drink, bandage, swallow pills. Returns false when nothing was consumed. */
export function useItem(s: GameState, stack: Stack, idx: number): boolean {
  const p = s.player;
  const def = ITEMS[stack.id];
  if (!def || p.dead) return false;

  if (def.food !== undefined || def.thirst !== undefined) {
    if (def.id === "water_dirty") {
      removeItem(p.inv, stack.id, 1);
      p.thirst = clamp(p.thirst - 0.5, 0, 1);
      if (Math.random() < 0.34) {
        p.fever = clamp(p.fever + 0.25, 0, 1);
        p.hp = clamp(p.hp - 8, 0, p.maxHp);
        notice(s, "The water was bad. Your stomach turns.", "bad");
      } else notice(s, "You drink. It tastes of rust.", "info");
      return true;
    }
    removeItem(p.inv, stack.id, 1);
    if (def.food) p.hunger = clamp(p.hunger - def.food, 0, 1);
    if (def.thirst) p.thirst = clamp(p.thirst - def.thirst, 0, 1);
    if (def.cat === "food") p.morale = clamp(p.morale + (def.id === "cooked" ? 0.12 : 0.03), 0, 1);
    if (def.id === "cooked") p.fatigue = clamp(p.fatigue - 0.03, 0, 1);
    notice(s, def.cat === "drink" ? "You drink." : `You eat the ${def.name.toLowerCase()}.`, "good");
    addXp(s, "fitness", 0.1);
    return true;
  }

  if (def.stopsBleed) {
    if (p.bleeding <= 0) {
      notice(s, "Nothing to bandage.", "info");
      return false;
    }
    removeItem(p.inv, stack.id, 1);
    p.bleeding = 0;
    p.pain = clamp(p.pain - 0.2, 0, 1);
    p.hp = clamp(p.hp + (def.heal ?? 0), 0, p.maxHp);
    notice(s, "Pressure, then a knot. The bleeding stops.", "good");
    addXp(s, "fitness", 0.6);
    return true;
  }

  if (def.curesInfection !== undefined) {
    removeItem(p.inv, stack.id, 1);
    p.infection = clamp(p.infection - def.curesInfection, 0, 1);
    p.fever = clamp(p.fever - def.curesInfection * 0.8, 0, 1);
    p.hp = clamp(p.hp + (def.heal ?? 0), 0, p.maxHp);
    notice(s, p.infection > 0.02 ? "The fever eases. Not the cause." : "The fever breaks. You are clean.", "good");
    return true;
  }

  if (def.heal) {
    removeItem(p.inv, stack.id, 1);
    p.hp = clamp(p.hp + def.heal, 0, p.maxHp);
    p.pain = clamp(p.pain - 0.35, 0, 1);
    if (def.id === "pills") notice(s, "The ache dulls.", "good");
    else if (def.id === "whiskey") {
      p.morale = clamp(p.morale + 0.12, 0, 1);
      p.panic = clamp(p.panic - 0.2, 0, 1);
      notice(s, "Warmth spreads. The street gets quieter.", "info");
    }
    void idx;
    return true;
  }

  if (def.light) {
    return equip(s, def.id) !== "none";
  }
  if (def.id === "battery") {
    const torch = p.inv.find((i) => i.id === "flashlight" || i.id === "torch");
    if (!torch) {
      notice(s, "Nothing to put the battery in.", "warn");
      return false;
    }
    removeItem(p.inv, "battery", 1);
    torch.charge = 1;
    notice(s, "Fresh battery. The beam is steady again.", "good");
    return true;
  }
  if (def.id === "note") {
    notice(s, "The note is unreadable. You put it back.", "info");
    return false;
  }
  notice(s, "You cannot think of a use for that.", "info");
  return false;
}

/** Charge a burning torch / flashlight over time. */
export function tickLight(s: GameState, dtMin: number): void {
  const p = s.player;
  if (!p.lightId) return;
  const st = p.inv.find((i) => i.id === p.lightId);
  const def = ITEMS[p.lightId];
  if (!st || !def?.light) {
    p.lightId = null;
    return;
  }
  st.charge = clamp((st.charge ?? 1) - def.light.burn * dtMin, 0, 1);
  if (st.charge <= 0) {
    p.lightId = null;
    notice(s, `The ${def.name.toLowerCase()} dies.`, "warn");
  }
}

/** Quick "eat something" from the wheel: first edible in the bag. */
export function eatBest(s: GameState): boolean {
  const p = s.player;
  const edible = p.inv.filter((i) => {
    const d = ITEMS[i.id];
    return d && (d.cat === "food" || d.cat === "drink") && d.food !== undefined;
  });
  if (edible.length === 0) return false;
  const best = edible.sort((a, b) => p.hunger > 0.3 ? 1 : -1)[0] as Stack;
  return useItem(s, best, p.inv.indexOf(best));
}

/** Drink the best safe liquid in the bag. */
export function drinkBest(s: GameState): boolean {
  const p = s.player;
  if (countItem(p.inv, "water") > 0) return useItem(s, p.inv.find((i) => i.id === "water") as Stack, 0);
  if (countItem(p.inv, "soda") > 0) return useItem(s, p.inv.find((i) => i.id === "soda") as Stack, 0);
  if (countItem(p.inv, "water_dirty") > 0) return useItem(s, p.inv.find((i) => i.id === "water_dirty") as Stack, 0);
  return false;
}

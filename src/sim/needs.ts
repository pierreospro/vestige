// Needs, body temperature, infection, weather and the day/night curve.
// Time inside the sim is in *minutes*: `dt` from the frame loop is scaled by
// TIME_SCALE before it reaches this file, so a real second is one in-game minute.

import { clamp, lerp } from "../core/util";
import { moodles, notice, type GameState, type Player } from "./state";
import { buildingAt, TILE, type World } from "./world";

export const TIME_SCALE = 1; // in-game minutes per real second (a day = 24 real minutes)
export const SLEEP_SCALE = 40; // sleeping fast-forwards 40× (a night passes in ~25 s)

export function hourOf(s: GameState): number {
  return (s.clock % 1440) / 60;
}

/** 0 = broad daylight, 1 = deep night. Drives sight, spawns and the grade. */
export function nightFactor(s: GameState): number {
  const h = hourOf(s);
  if (h >= 7.5 && h <= 18.5) return 0;
  if (h > 18.5 && h < 21.5) return (h - 18.5) / 3;
  if (h >= 21.5 || h < 4.5) return 1;
  if (h >= 4.5 && h < 7.5) return 1 - (h - 4.5) / 3;
  return 0;
}

export function isRaining(s: GameState): boolean {
  return s.weather.kind === "rain" || s.weather.kind === "storm";
}

export function updateWeather(s: GameState, w: World, dt: number): void {
  s.weather.timer -= dt;
  if (s.weather.timer > 0) {
    // intensity breathes so rain never looks like a static overlay
    if (isRaining(s)) s.weather.intensity = clamp(0.55 + Math.sin(s.survived * 0.02) * 0.35, 0.2, 1);
    return;
  }
  const roll = Math.random();
  const next: GameState["weather"]["kind"] =
    roll < 0.35 ? "clear" : roll < 0.62 ? "overcast" : roll < 0.82 ? "rain" : roll < 0.93 ? "fog" : "storm";
  s.weather.kind = next;
  s.weather.next = next === "clear" ? "overcast" : "clear";
  s.weather.intensity = next === "clear" ? 0.1 : next === "storm" ? 0.9 : 0.5;
  s.weather.timer = 70 + Math.random() * 140;
  notice(s, next === "rain" ? "Rain begins to fall." : next === "storm" ? "A storm rolls in from the west." : next === "fog" ? "Fog settles over the street." : next === "clear" ? "The clouds thin." : "Grey light. Grey sky.", "info");
  // rain charges collectors and douses open fires
  if (isRaining(s)) {
    for (const st of s.structures) if (st.kind === "collector") st.water = clamp(st.water + 0.02, 0, 1);
  }
  void w;
}

/** Effective speed multiplier from hunger / thirst / fatigue / pain / cold. */
export function moveMul(p: Player): number {
  let m = 1;
  if (p.hunger > 0.75) m -= (p.hunger - 0.75) * 1.0;
  if (p.thirst > 0.75) m -= (p.thirst - 0.75) * 1.1;
  if (p.fatigue > 0.6) m -= (p.fatigue - 0.6) * 0.9;
  if (p.pain > 0.5) m -= (p.pain - 0.5) * 0.5;
  if (p.cold > 0.7) m -= (p.cold - 0.7) * 0.4;
  return clamp(m, 0.42, 1.15);
}

export function updateNeeds(s: GameState, w: World, dt: number): void {
  const p = s.player;
  if (p.dead) return;
  const h = dt / 60; // hours
  const night = nightFactor(s);
  const b = buildingAt(w, p.x, p.y);
  const indoors = b !== null;
  const nearFire = s.structures.some((st) => st.kind === "campfire" && st.lit && Math.hypot(st.x - p.x, st.y - p.y) < TILE * 3.2);

  // hunger / thirst
  p.hunger = clamp(p.hunger + 0.042 * h, 0, 1);
  p.thirst = clamp(p.thirst + 0.058 * h + (p.cold > 0.6 ? 0.01 : 0), 0, 1);

  // sleep debt
  if (p.asleep) {
    p.fatigue = clamp(p.fatigue - 0.4 * h, 0, 1);
    p.hp = clamp(p.hp + 1.2 * h, 0, p.maxHp);
    p.hunger = clamp(p.hunger + 0.02 * h, 0, 1);
    p.thirst = clamp(p.thirst + 0.03 * h, 0, 1);
  } else {
    p.fatigue = clamp(p.fatigue + 0.036 * h * (p.sprinting ? 1.25 : 1), 0, 1);
  }

  // wetness: rain soaks you, being indoors is dry, a fire dries you out
  const rain = isRaining(s) && !indoors ? s.weather.intensity : 0;
  if (rain > 0) p.wet = clamp(p.wet + 0.5 * h * rain, 0, 1);
  else if (nearFire) p.wet = clamp(p.wet - 0.55 * h, 0, 1);
  else if (indoors) p.wet = clamp(p.wet - 0.18 * h, 0, 1);
  else p.wet = clamp(p.wet - 0.07 * h, 0, 1);

  // body temperature: night + wet + rain push it down, fire + indoors hold it
  const exposure = (indoors ? 0.25 : 1) * (0.35 + night * 0.9) + p.wet * 0.6;
  const warmth = nearFire ? 1.5 : indoors && b?.lit ? 0.35 : 0;
  p.cold = clamp(p.cold + (exposure - warmth - 0.42) * 0.22 * h, 0, 1);

  // panic reacts to visible bodies, calms with distance and light
  let closest = Infinity;
  for (const z of s.zombies) {
    if (z.state === "dead" || z.state === "down") continue;
    const d = Math.hypot(z.x - p.x, z.y - p.y);
    if (d < 300 && d < closest) closest = d;
  }
  const fear = closest < 300 ? (1 - closest / 300) * 0.9 : 0;
  const target = clamp(fear + (night > 0.7 && !indoors ? 0.2 : 0) - (p.lightId ? 0.1 : 0), 0, 1);
  p.panic = clamp(lerp(p.panic, target, 0.5 * h + 0.02), 0, 1);
  if (p.panic > 0.55) p.stamina = clamp(p.stamina - 2.5 * h, 0, 100);

  // pain eases over time
  p.pain = clamp(p.pain - 0.12 * h, 0, 1);

  // bleeding drains hp until bandaged
  if (p.bleeding > 0) {
    p.hp = clamp(p.hp - (1.8 + p.bleeding * 5) * h, 0, p.maxHp);
    p.pain = clamp(p.pain + 0.15 * h, 0, 1);
  }

  // infection: a bite is a clock. Fever climbs, then the body gives out.
  if (p.infection > 0) {
    p.infection = clamp(p.infection + 0.018 * h, 0, 1);
    const f = clamp((p.infection - 0.12) * 1.6, 0, 1);
    p.fever = clamp(p.fever + (f - p.fever) * 0.5 * h, 0, 1);
    if (p.infection > 0.55) p.hp = clamp(p.hp - (0.6 + p.fever * 2.2) * h, 0, p.maxHp);
    p.fatigue = clamp(p.fatigue + 0.12 * h, 0, 1);
  }

  // starvation / dehydration damage
  if (p.hunger > 0.94) p.hp = clamp(p.hp - 1.2 * h, 0, p.maxHp);
  if (p.thirst > 0.94) p.hp = clamp(p.hp - 1.8 * h, 0, p.maxHp);
  if (p.cold > 0.9) p.hp = clamp(p.hp - 0.9 * h, 0, p.maxHp);

  // morale: the STILL layer. Quiet + fed + warm + notes read = steady.
  const drained = p.hunger * 0.35 + p.thirst * 0.35 + p.fatigue * 0.2 + p.cold * 0.3 + p.panic * 0.35;
  const fed = nearFire ? 0.1 : 0;
  p.morale = clamp(p.morale + (fed + 0.05 - drained * 0.16 - p.infection * 0.1) * h * 0.6, 0, 1);

  if (p.hp <= 0) {
    p.dead = true;
    p.killer = p.infection > 0.5 ? "the fever" : p.bleeding > 0 ? "blood loss" : p.thirst > 0.9 ? "thirst" : p.hunger > 0.9 ? "hunger" : "the cold";
  }
}

/** The moodle strip, exposed for the HUD and for tests. */
export function currentMoodles(s: GameState) {
  return moodles(s);
}

/** Rest quality: a real bed beats a cot beats the floor. */
export function sleepQuality(s: GameState, w: World): number {
  const p = s.player;
  const b = buildingAt(w, p.x, p.y);
  let q = 0.55;
  for (const prop of w.props) {
    if (prop.kind === "bed" && Math.hypot(prop.x - p.x, prop.y - p.y) < TILE * 1.6) q = 1;
  }
  for (const st of s.structures) {
    if (st.kind === "cot" && Math.hypot(st.x - p.x, st.y - p.y) < TILE * 1.6) q = Math.max(q, 0.8);
  }
  if (!b) q *= 0.6; // sleeping rough
  if (s.weather.kind === "rain" && !b) q *= 0.5;
  return q;
}

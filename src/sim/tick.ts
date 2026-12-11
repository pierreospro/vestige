// The master tick. One function, called once per frame with real seconds.
//
// Order matters: input → bodies → attacks → world systems → clock. Everything
// that reads `player` in the same frame sees the post-move position.

import { clamp, dist } from "../core/util";
import { attack, shove } from "./combat";
import { structureDamage, updateStructures } from "./craft";
import { moveMul, SLEEP_SCALE, TIME_SCALE, updateNeeds, updateWeather } from "./needs";
import { notice, type GameState } from "./state";
import { tickLight } from "./use";
import { buildingAt, blockedAt, TILE, type World } from "./world";
import { managePopulation, stepZombies, zombieAttackStructure } from "./zombies";

export interface FrameInput {
  /** movement axes, -1..1 (screen-relative, already rotated to world) */
  mx: number;
  my: number;
  /** aim point in world px */
  aimX: number;
  aimY: number;
  sprint: boolean;
  sneak: boolean;
  attack: boolean;
  shove: boolean;
}

export const WALK_SPEED = 86;
export const SPRINT_SPEED = 158;
export const SNEAK_SPEED = 44;

export function step(s: GameState, w: World, input: FrameInput | null, dtReal: number): void {
  const p = s.player;
  if (p.dead) return;
  const sleeping = p.asleep;
  const dtMin = dtReal * TIME_SCALE * (sleeping ? SLEEP_SCALE : 1);
  s.playtime += dtReal;

  // ── clock
  s.clock += dtMin;
  s.survived += dtMin;
  while (s.clock >= 1440) {
    s.clock -= 1440;
    s.day += 1;
    s.stats.days = s.day;
    notice(s, `Day ${s.day}. The town is still here.`, "info");
    s.pressure = clamp(s.pressure + 0.05, 0, 1);
  }

  // ── movement
  let mx = 0;
  let my = 0;
  if (input && !sleeping) {
    mx = input.mx;
    my = input.my;
  }
  const mag = Math.hypot(mx, my);
  if (mag > 1) {
    mx /= mag;
    my /= mag;
  }
  p.sneaking = !!input?.sneak && !sleeping;
  p.sprinting = !!input?.sprint && mag > 0.1 && p.stamina > 4 && !sleeping;
  const base = p.sneaking ? SNEAK_SPEED : p.sprinting ? SPRINT_SPEED : WALK_SPEED;
  const speed = base * moveMul(p);
  p.vx = mx * speed;
  p.vy = my * speed;

  if (mag > 0.01) {
    const nx = p.x + p.vx * dtReal;
    const ny = p.y + p.vy * dtReal;
    if (!blockedAt(w, nx, p.y, 8)) p.x = nx;
    if (!blockedAt(w, p.x, ny, 8)) p.y = ny;
    // step noise: sprinting is loud, sneaking is silent
    const nr = p.sprinting ? 190 : p.sneaking ? 26 : 86;
    p.noiseRadius = nr;
    if (!p.sneaking && Math.random() < dtReal * (p.sprinting ? 4 : 1.4)) {
      s.noise.push({ x: p.x, y: p.y, r: nr, s: p.sprinting ? 0.45 : 0.14, ttl: 0.25 });
    }
    if (p.sprinting) {
      p.stamina = clamp(p.stamina - 7.5 * dtReal, 0, 100);
    }
  } else {
    p.noiseRadius = 0;
  }
  if (!p.sprinting) p.stamina = clamp(p.stamina + (mag > 0.01 ? 5.5 : 11) * dtReal, 0, 100);
  if (p.fatigue > 0.85) p.stamina = clamp(p.stamina - 3 * dtReal, 0, 100);

  // ── aim
  if (input) {
    const a = Math.atan2(input.aimY - p.y, input.aimX - p.x);
    if (mag < 0.01) p.dir = a;
    else p.dir = a;
  }

  // ── attack
  p.attackCooldown = Math.max(0, p.attackCooldown - dtReal);
  p.swing = Math.max(0, p.swing - dtReal * 3.2);
  if (input && !sleeping) {
    if (input.attack && p.attackCooldown <= 0 && p.stamina > 6) {
      attack(s, w, p.dir);
    }
    if (input.shove && p.attackCooldown <= 0) {
      shove(s, w);
    }
  }

  // ── bodies
  stepZombies(s, w, dtReal);
  for (const z of s.zombies) zombieAttackStructure(s, w, z, dtReal);

  // ── world systems
  updateStructures(s, w, dtMin);
  structureDamage(s, w, dtReal);
  updateNeeds(s, w, dtMin);
  updateWeather(s, w, dtMin);
  tickLight(s, dtMin);
  managePopulation(s, w, dtReal);

  // ── noise + pressure
  for (const n of s.noise) n.ttl = (n.ttl ?? 0) - dtReal;
  s.noise = s.noise.filter((n) => (n.ttl ?? 0) > 0);
  s.pressure = clamp(s.pressure - 0.0006 * dtMin, 0, 1);

  // ── inside-building bookkeeping (drives the roof cutaway)
  const b = buildingAt(w, p.x, p.y);
  p.inside = b ? b.id : -1;

  // ── sleeping: wake on danger or at dawn
  if (sleeping) {
    const threat = s.zombies.some((z) => z.state !== "dead" && dist(z.x, z.y, p.x, p.y) < TILE * 2.6);
    const dawn = s.clock > 6 * 60 && s.clock < 8 * 60;
    if (threat || p.fatigue < 0.12 || p.hp < p.maxHp * 0.35 || dawn) {
      p.asleep = false;
      notice(s, threat ? "Something is at the door. You are awake." : dawn ? "Grey light in the window. Morning." : "You wake, stiff and cold.", threat ? "bad" : "info");
      p.fatigue = clamp(p.fatigue - 0.1, 0, 1);
    }
  }

  if (p.hp <= 0) p.dead = true;
}

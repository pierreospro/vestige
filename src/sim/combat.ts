// Melee, firearms and the damage model.
//
// Combat resolves against the *sim* state only, so the whole thing is testable
// without a canvas: call `attack(state, world, aim)` and read the result.

import { clamp, dist, TAU } from "../core/util";
import { ITEMS, wearWeapon, type Stack } from "./items";
import { addXp, notice, skillMul, fatigueMul, type GameState, type Zombie } from "./state";
import { blockedAt, losBlocked, TILE, type World } from "./world";

export interface HitResult {
  hit: boolean;
  killed: boolean;
  dmg: number;
  target: Zombie | null;
  headshot: boolean;
  noise: number;
}

const arcOf = (d: number) => Math.acos(clamp(d, -1, 1));

/** Nearest living body inside a melee arc. */
export function meleeTarget(s: GameState, p: { x: number; y: number; dir: number }, reachPx: number, arc: number): Zombie | null {
  let best: Zombie | null = null;
  let bestScore = Infinity;
  for (const z of s.zombies) {
    if (z.state === "dead") continue;
    const d = dist(z.x, z.y, p.x, p.y);
    if (d > reachPx + 12) continue;
    const a = Math.atan2(z.y - p.y, z.x - p.x);
    let da = Math.abs(a - p.dir);
    while (da > Math.PI) da = Math.abs(da - TAU);
    // a body at your feet can always be hit, regardless of facing
    if (da > arc && d > 18) continue;
    const score = d + da * 22;
    if (score < bestScore) {
      bestScore = score;
      best = z;
    }
  }
  return best;
}

function skillFor(kind: "blunt" | "blade" | "gun"): "blunt" | "blade" | "firearm" {
  return kind === "gun" ? "firearm" : kind;
}

export function attack(s: GameState, w: World, aim: number): HitResult {
  const p = s.player;
  const res: HitResult = { hit: false, killed: false, dmg: 0, target: null, headshot: false, noise: 0 };
  if (p.dead || p.attackCooldown > 0) return res;
  const stack = p.inv.find((i) => i.id === p.handId);
  const def = stack ? ITEMS[stack.id] : undefined;
  const wd = def?.weapon;
  p.dir = aim;
  p.swingDir = aim;

  // bare hands
  const reachTiles = wd ? wd.reach : 0.95;
  const arc = wd ? wd.arc : 0.7;
  const reachPx = reachTiles * TILE;
  const windup = wd ? wd.windup : 0.2;
  const recover = wd ? wd.recover : 0.45;
  p.attackCooldown = windup + recover;
  p.swing = 1;
  const staminCost = wd ? wd.stamina * 100 : 5;
  p.stamina = clamp(p.stamina - staminCost / (1 + s.skills.fitness * 0.05), 0, 100);

  if (wd?.kind === "gun") {
    const mag = wd.mag ?? 6;
    const ammoId = wd.ammo ?? "";
    const ammo = p.inv.find((i) => i.id === ammoId);
    if (!ammo || ammo.n <= 0) {
      notice(s, "Click. Empty magazine.", "warn");
      res.noise = 0;
      return res;
    }
    ammo.n -= 1;
    if (ammo.n <= 0) p.inv.splice(p.inv.indexOf(ammo), 1);
    wearWeapon(stack as Stack);
    const noise = wd.noise * TILE;
    s.noise.push({ x: p.x, y: p.y, r: noise, s: 1 });
    makeNoise(s, w, p.x, p.y, noise);
    res.noise = noise;
    // raycaster: nearest body close to the aim line
    let target: Zombie | null = null;
    let bestD = Infinity;
    for (const z of s.zombies) {
      if (z.state === "dead") continue;
      const dx = z.x - p.x;
      const dy = z.y - p.y;
      const along = dx * Math.cos(aim) + dy * Math.sin(aim);
      if (along < 0 || along > wd.reach * TILE) continue;
      const perp = Math.abs(-dx * Math.sin(aim) + dy * Math.cos(aim));
      if (perp > (wd.kind === "gun" ? 14 + along * 0.02 : 10)) continue;
      if (losBlocked(w, p.x, p.y, z.x, z.y)) continue;
      if (along < bestD) {
        bestD = along;
        target = z;
      }
    }
    if (target) {
      const head = Math.random() < 0.4;
      const base = wd.dmg * (head ? 2.1 : 1) * skillMul(s.skills.firearm) * (0.85 + Math.random() * 0.3);
      damageZombie(s, w, target, base, head);
      res.hit = true;
      res.dmg = base;
      res.target = target;
      res.headshot = head;
      res.killed = target.state === "dead";
      addXp(s, "firearm", 8);
      p.panic = clamp(p.panic + 0.15, 0, 1);
      p.morale = clamp(p.morale - 0.02, 0, 1);
    }
    // a gunshot pulls everything nearby
    s.pressure = clamp(s.pressure + 0.22, 0, 1);
    return res;
  }

  const target = meleeTarget(s, p, reachPx, arc);
  const noise = (wd?.noise ?? 3) * TILE * 0.5;
  res.noise = noise;
  s.noise.push({ x: p.x, y: p.y, r: noise + 40, s: 0.5 });

  if (!target) {
    addXp(s, "fitness", 0.2);
    return res;
  }

  const kind = wd?.kind ?? "blunt";
  const skill = skillFor(kind);
  const crit = Math.random() < 0.18 + s.skills[skill === "firearm" ? "blunt" : skill] * 0.012;
  const head = Math.random() < 0.28;
  const base = (wd ? wd.dmg : 7) * (crit ? 1.6 : 1) * (head ? 1.5 : 1) * skillMul(s.skills[skill === "firearm" ? "blunt" : skill]) * fatigueMul(p);
  if (stack && wd) wearWeapon(stack);

  damageZombie(s, w, target, base, head);
  res.hit = true;
  res.dmg = base;
  res.target = target;
  res.headshot = head;
  res.killed = target.state === "dead";
  addXp(s, skill === "firearm" ? "firearm" : skill, 3.2);
  addXp(s, "fitness", 0.4);
  if (res.killed) {
    addXp(s, skill === "firearm" ? "firearm" : skill, 4);
    p.morale = clamp(p.morale - 0.02, 0, 1);
  }
  return res;
}

export function damageZombie(s: GameState, w: World, z: Zombie, dmg: number, head: boolean): void {
  z.hp -= dmg;
  z.flash = 1;
  z.gore = clamp(z.gore + dmg / 120, 0, 1);
  // blood on the ground behind the body
  for (let i = 0; i < 3; i++) {
    w.decals.push({
      x: z.x + (Math.random() - 0.5) * 18,
      y: z.y + (Math.random() - 0.5) * 14,
      kind: "blood",
      r: 3 + Math.random() * 7,
      a: 0.3 + Math.random() * 0.4,
      rot: Math.random() * TAU,
    });
  }
  // knockback
  const a = Math.atan2(z.y - s.player.y, z.x - s.player.x);
  const push = head ? 4 : 9;
  if (!blockedAt(w, z.x + Math.cos(a) * push, z.y + Math.sin(a) * push, 8)) {
    z.x += Math.cos(a) * push;
    z.y += Math.sin(a) * push;
  }
  if (z.hp <= 0) {
    z.state = "dead";
    z.downT = 0;
    s.kills += 1;
    s.pressure = clamp(s.pressure + 0.02, 0, 1);
    for (let i = 0; i < 5; i++) {
      w.decals.push({
        x: z.x + (Math.random() - 0.5) * 30,
        y: z.y + (Math.random() - 0.5) * 22,
        kind: "blood",
        r: 6 + Math.random() * 14,
        a: 0.35 + Math.random() * 0.35,
        rot: Math.random() * TAU,
      });
    }
  } else if (z.hp < z.maxHp * 0.3 && z.crippled <= 0 && Math.random() < 0.35) {
    z.crippled = 6; // crawls, slower, still dangerous
  }
}

/** Push a body off you. Costs stamina, opens a gap, does no damage. */
export function shove(s: GameState, w: World): boolean {
  const p = s.player;
  if (p.dead || p.attackCooldown > 0 || p.stamina < 12) return false;
  const target = meleeTarget(s, p, TILE * 1.1, 0.9);
  p.attackCooldown = 0.5;
  p.swing = 0.6;
  p.swingDir = p.dir;
  p.stamina = clamp(p.stamina - 9, 0, 100);
  if (!target) return false;
  const a = Math.atan2(target.y - p.y, target.x - p.x);
  const push = TILE * 0.75;
  if (!blockedAt(w, target.x + Math.cos(a) * push, target.y + Math.sin(a) * push, 8)) {
    target.x += Math.cos(a) * push;
    target.y += Math.sin(a) * push;
  }
  target.state = "down";
  target.downT = 1.7;
  target.think = 0.3;
  s.noise.push({ x: p.x, y: p.y, r: 80, s: 0.3 });
  addXp(s, "fitness", 0.6);
  return true;
}

/** Zombie damage to the player. A bite is always an infection. */
export function zombieHitPlayer(s: GameState, w: World, z: Zombie): void {
  const p = s.player;
  if (p.dead) return;
  const roll = Math.random();
  let dmg = 6 + Math.random() * 4;
  let bite = false;
  let scratch = false;
  if (roll < 0.12) {
    dmg = 15 + Math.random() * 7;
    bite = true;
  } else if (roll < 0.42) {
    dmg = 9 + Math.random() * 5;
    scratch = true;
  }
  dmg *= 1 - Math.min(0.35, s.skills.fitness * 0.03);
  p.hp = clamp(p.hp - dmg, 0, p.maxHp);
  p.pain = clamp(p.pain + dmg / 60, 0, 1);
  p.panic = clamp(p.panic + 0.28, 0, 1);
  p.morale = clamp(p.morale - 0.05, 0, 1);
  if (bite) {
    p.infection = Math.max(p.infection, 0.02);
    p.bleeding = clamp(p.bleeding + 0.5, 0, 1);
    s.stats.bites += 1;
    notice(s, "It sinks its teeth in. You feel it in your blood.", "bad");
  } else if (scratch) {
    p.bleeding = clamp(p.bleeding + 0.3, 0, 1);
    if (Math.random() < 0.09) {
      p.infection = Math.max(p.infection, 0.02);
      notice(s, "Ragged nails open your arm. It burns.", "warn");
    } else {
      notice(s, "Fingernails rake your arm.", "warn");
    }
  }
  // blood spatter on the ground
  w.decals.push({ x: p.x + (Math.random() - 0.5) * 16, y: p.y + (Math.random() - 0.5) * 12, kind: "blood", r: 3 + Math.random() * 6, a: 0.35, rot: Math.random() * TAU });
  if (p.hp <= 0) {
    p.dead = true;
    p.killer = "the infected";
  }
  s.noise.push({ x: p.x, y: p.y, r: 90, s: 0.4 });
}

/** Noise propagates to bodies: sets their last known position. */
export function makeNoise(s: GameState, w: World, x: number, y: number, r: number): void {
  for (const z of s.zombies) {
    if (z.state === "dead") continue;
    const d = dist(z.x, z.y, x, y);
    if (d > r) continue;
    z.lx = x + (Math.random() - 0.5) * 26;
    z.ly = y + (Math.random() - 0.5) * 26;
    if (z.state !== "chase") {
      z.state = "chase";
      z.target = 0;
      z.think = 0.2 + Math.random() * 0.3;
    }
  }
  void w;
}

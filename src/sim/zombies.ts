// Infected: spawning, perception, pathing and attack.
//
// They are dumb on purpose — no pathfinding graph. Each one steers toward its
// last known contact point and slides along geometry, which produces the
// Project-Zomboid "they pile up against the walls" behaviour for free.

import { mulberry32, randRange, type Rng } from "../core/rng";
import { angleDiff, approachAngle, clamp, dist, TAU } from "../core/util";
import type { Zombie, GameState } from "./state";
import { blockedAt, buildingAt, idx, losBlocked, openingAt, TILE, WORLD_PX, type World } from "./world";
import { nightFactor } from "./needs";
import { zombieHitPlayer } from "./combat";

export const Z_SPEED_WALK = 22; // px/s at speed 1
export const Z_SPEED_RUN = 62;
export const Z_ATTACK_RANGE = 22;
export const Z_HEAR_MIN = 150;

let rng: Rng = mulberry32(1);

export function seedZombieRng(seed: number): void {
  rng = mulberry32(seed);
}

function zrand(): number {
  return rng();
}

export function makeZombie(w: World, s: GameState, x: number, y: number, opts: { runner?: boolean; hp?: number } = {}): Zombie {
  const runner = opts.runner ?? zrand() < 0.14;
  const variant = Math.floor(zrand() * 3);
  return {
    id: s.nextZ++,
    x,
    y,
    vx: 0,
    vy: 0,
    hp: opts.hp ?? 70 + Math.floor(zrand() * 30),
    maxHp: 100,
    speed: runner ? 0.82 : 0.34 + zrand() * 0.22,
    state: zrand() < 0.55 ? "wander" : "idle",
    dir: zrand() * TAU,
    think: zrand() * 1.4,
    target: -1,
    lx: x,
    ly: y,
    crippled: 0,
    flash: 0,
    gore: zrand() * 0.35,
    variant,
    atk: 0,
    gx: x,
    gy: y,
    b: -1,
    inside: false,
    downT: 0,
  };
}

/** Can this body see / hear the player right now? */
function perceives(w: World, s: GameState, z: Zombie, dt: number): boolean {
  const p = s.player;
  const d = dist(z.x, z.y, p.x, p.y);
  // vision: cone in front, shortened by night, blocked by walls
  const night = nightFactor(s);
  const sight = (p.sneaking ? 90 : 200) * (1 - night * 0.62) * (p.hp <= 0 ? 0 : 1);
  if (d < sight) {
    const a = Math.atan2(p.y - z.y, p.x - z.x);
    const inCone = Math.abs(angleDiff(z.dir, a)) < 1.15 || d < TILE * 2.2;
    if (inCone && !losBlocked(w, z.x, z.y, p.x, p.y)) {
      // sneaking behind them still gets noticed at very close range
      if (!p.sneaking || d < TILE * 1.6) return true;
    }
  }
  // hearing: the loudest noise in range wins
  let heard = 0;
  for (const n of s.noise) {
    const d2 = dist(n.x, n.y, z.x, z.y);
    if (d2 < n.r && d2 < Z_HEAR_MIN * 2) heard = Math.max(heard, n.s * (1 - d2 / (n.r + 1)));
  }
  if (p.sprinting && d < 260) heard = Math.max(heard, 0.5);
  if (p.sneaking) heard *= 0.45;
  if (heard > 0.12) {
    z.lx = p.x;
    z.ly = p.y;
    return true;
  }
  return false;
}

function moveBody(w: World, z: Zombie, nx: number, ny: number): void {
  // slide against walls on each axis independently, so they follow geometry
  if (!blockedAt(w, nx, z.y, 8)) z.x = nx;
  if (!blockedAt(w, z.x, ny, 8)) z.y = ny;
}

export function stepZombies(s: GameState, w: World, dt: number): void {
  const p = s.player;
  for (const z of s.zombies) {
    if (z.state === "dead") continue;
    z.flash = Math.max(0, z.flash - dt * 2.2);
    z.think -= dt;

    if (z.state === "down") {
      z.downT -= dt;
      if (z.downT <= 0) z.state = "idle";
      continue;
    }

    const dPlayer = dist(z.x, z.y, p.x, p.y);

    // ── perception, on a slow tick: cheap and reads as human reaction time
    if (z.think <= 0) {
      z.think = 0.22 + zrand() * 0.28;
      const sees = !p.dead && perceives(w, s, z, dt);
      if (sees) {
        z.state = "chase";
        z.target = 1;
        z.lx = p.x;
        z.ly = p.y;
      } else if (z.state === "chase") {
        // lose interest after a while, then drift back to wandering
        z.target = 0;
        if (zrand() < 0.25) z.state = "wander";
      } else if (z.state === "idle" && zrand() < 0.5) {
        z.state = "wander";
        z.gx = z.x + randRange(zrand, -90, 90);
        z.gy = z.y + randRange(zrand, -90, 90);
      } else if (z.state === "wander" && zrand() < 0.35) {
        z.gx = z.x + randRange(zrand, -120, 120);
        z.gy = z.y + randRange(zrand, -120, 120);
      }
    }

    // ── steering
    let tx = z.x;
    let ty = z.y;
    let speed = Z_SPEED_WALK * (0.55 + z.speed);
    if (z.state === "chase") {
      // last known position, refreshed while visible
      if (!losBlocked(w, z.x, z.y, p.x, p.y) && dist(z.x, z.y, p.x, p.y) < 240) {
        z.lx = p.x;
        z.ly = p.y;
      }
      tx = z.lx;
      ty = z.ly;
      speed = Z_SPEED_RUN * z.speed * (z.crippled > 0 ? 0.42 : 1);
    } else if (z.state === "wander") {
      tx = z.gx;
      ty = z.gy;
      if (dist(z.x, z.y, tx, ty) < 18) z.state = "idle";
    } else if (z.state === "idle") {
      // idle bodies drift toward the player's building if they are close by:
      // a quiet house gets a guest eventually
      if (dPlayer < 420 && zrand() < 0.02) {
        z.state = "wander";
        z.gx = p.x + randRange(zrand, -60, 60);
        z.gy = p.y + randRange(zrand, -60, 60);
      }
    }

    const want = Math.atan2(ty - z.y, tx - z.x);
    z.dir = approachAngle(z.dir, want, 4.2 * dt);
    const move = z.state !== "idle";
    if (move) {
      const step = speed * dt;
      const nx = z.x + Math.cos(z.dir) * step;
      const ny = z.y + Math.sin(z.dir) * step;
      // a little shambling sway
      const sway = Math.sin((s.playtime + z.id) * 1.7) * 3 * dt;
      moveBody(w, z, nx - Math.sin(z.dir) * sway, ny + Math.cos(z.dir) * sway);
      z.vx = Math.cos(z.dir) * speed;
      z.vy = Math.sin(z.dir) * speed;
    } else {
      z.vx = 0;
      z.vy = 0;
    }

    // ── attack
    z.atk = Math.max(0, z.atk - dt);
    if (!p.dead && dPlayer < Z_ATTACK_RANGE && z.atk <= 0) {
      z.atk = 1.15 + zrand() * 0.5;
      z.state = "attack";
      z.dir = Math.atan2(p.y - z.y, p.x - z.x);
      zombieHitPlayer(s, w, z);
      s.noise.push({ x: z.x, y: z.y, r: 60, s: 0.3, ttl: 0.3 });
    }
    if (z.state === "attack" && (dPlayer > Z_ATTACK_RANGE * 1.4 || z.atk < 0.7)) {
      z.state = "chase";
    }

    // how far inside a building is this body?
    const b = buildingAt(w, z.x, z.y);
    z.b = b ? b.id : -1;
  }
}

/** Bodies outside a radius get teleport-culled to keep the frame budget flat. */
export function cullDistant(s: GameState, w: World, px: number, py: number, radius: number): void {
  if (s.zombies.length < 24) return;
  const keep: Zombie[] = [];
  for (const z of s.zombies) {
    if (z.state === "dead") continue;
    if (dist(z.x, z.y, px, py) > radius) continue;
    keep.push(z);
  }
  s.zombies = keep;
}

/** Population control: keep bodies near the player, spawn them off-screen. */
export function managePopulation(s: GameState, w: World, dt: number): void {
  const p = s.player;
  const cap = 90;
  let live = 0;
  let near = 0;
  for (const z of s.zombies) {
    if (z.state === "dead" || z.state === "down") continue;
    live++;
    if (dist(z.x, z.y, p.x, p.y) < 900) near++;
  }
  const hour = s.clock / 60;
  const night = nightFactor(s);
  const desire = Math.floor((16 + s.pressure * 26) * (0.7 + night * 0.8) + (hour > 22 || hour < 5 ? 8 : 0));
  if (near >= desire || live >= cap) return;

  // spawn just outside the frame, biased toward the street and toward noise
  for (let attempt = 0; attempt < 8; attempt++) {
    const a = zrand() * TAU;
    const r = 620 + zrand() * 420;
    const x = p.x + Math.cos(a) * r;
    const y = p.y + Math.sin(a) * r;
    if (x < 40 || y < 40 || x > WORLD_PX - 40 || y > WORLD_PX - 40) continue;
    if (blockedAt(w, x, y, 10)) continue;
    // prefer previously-used spawn points near town
    s.zombies.push(makeZombie(w, s, x, y));
    return;
  }
}

/** Claw at barricades: a body pressing against a boarded door eats through it. */
export function zombieAttackStructure(s: GameState, w: World, z: Zombie, dt: number): void {
  if (z.state !== "chase" && z.state !== "attack") return;
  const tx = Math.floor(z.x / TILE);
  const ty = Math.floor(z.y / TILE);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const op = openingAt(w, tx + dx, ty + dy);
      if (!op || op.o.barricade <= 0) continue;
      op.o.hp -= (op.o.kind === "door" ? 11 : 7) * dt;
      if (op.o.hp > 0) continue;
      op.o.barricade = 0;
      op.o.hp = 0;
      // an unboarded door is walkable again
      if (op.o.kind === "door") {
        w.blocked[idx(tx + dx, ty + dy)] = 0;
      }
      s.noise.push({ x: z.x, y: z.y, r: 170, s: 0.55 });
    }
  }
}

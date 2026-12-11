// Game state, player, skills, moodles and the message log.
//
// All needs are 0..1 where **higher is worse** except `morale` (higher = better),
// so "is the player in trouble" is always a `>=` test and the HUD never has to
// invert a number.

import { clamp } from "../core/util";
import { addItem, BAG_KG, type Stack } from "./items";

export type SkillId = "blunt" | "blade" | "firearm" | "axe" | "craft" | "fitness";

export interface Skills {
  blunt: number;
  blade: number;
  firearm: number;
  axe: number;
  craft: number;
  fitness: number;
  /** xp toward next level, parallel to the ids above */
  xp: Record<SkillId, number>;
}

export const SKILL_NAMES: Record<SkillId, string> = {
  blunt: "Blunt",
  blade: "Blade",
  firearm: "Firearms",
  axe: "Axes",
  craft: "Crafting",
  fitness: "Fitness",
};

export function newSkills(): Skills {
  return {
    blunt: 0, blade: 0, firearm: 0, axe: 0, craft: 0, fitness: 1,
    xp: { blunt: 0, blade: 0, firearm: 0, axe: 0, craft: 0, fitness: 0 },
  };
}

const XP_CURVE = [30, 90, 210, 420, 750, 1200, 1800, 2600, 3600, 5200];

export function xpToNext(level: number): number {
  return XP_CURVE[Math.min(XP_CURVE.length - 1, Math.max(0, level))] as number;
}

export function addXp(s: GameState, sk: SkillId, amount: number): void {
  const xp = s.skills.xp;
  xp[sk] += amount;
  while (s.skills[sk] < 10 && xp[sk] >= xpToNext(s.skills[sk])) {
    xp[sk] -= xpToNext(s.skills[sk]);
    s.skills[sk] += 1;
    notice(s, `${SKILL_NAMES[sk]} → level ${s.skills[sk]}`, "good");
  }
}

export interface Player {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** facing, radians; 0 = +x */
  dir: number;
  hp: number;
  maxHp: number;
  stamina: number;
  /** swing / attack timer */
  attackCooldown: number;
  /** 0..1 swing progress for the weapon arc */
  swing: number;
  swingDir: number;
  inv: Stack[];
  bagKg: number;
  handId: string | null;
  bodyId: string | null;
  /** equipped light id (flashlight) */
  lightId: string | null;
  /** needs, 0 = fine, 1 = critical */
  hunger: number;
  thirst: number;
  fatigue: number;
  cold: number;
  wet: number;
  panic: number;
  bleeding: number;
  pain: number;
  /** 0..1 infection progress; 0 = clean */
  infection: number;
  fever: number;
  /** higher is better */
  morale: number;
  /** currently inside this building (roof hidden) */
  inside: number;
  /** last noise the player made, for the debug readout */
  noiseRadius: number;
  sneaking: boolean;
  sprinting: boolean;
  /** true while asleep */
  asleep: boolean;
  /** seconds left in the current action (eat, bandage, craft) */
  action: { kind: string; t: number; dur: number; label: string } | null;
  /** last safe position, used to avoid spawning inside geometry */
  dead: boolean;
  killer: string;
}

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "good" | "warn" | "bad";
  t: number;
}

export type StructureKind = "campfire" | "collector" | "cot" | "stash" | "barricade" | "wall" | "spikes";

export interface Structure {
  id: number;
  kind: StructureKind;
  x: number;
  y: number;
  /** tile coords for grid-aligned structures */
  tx: number;
  ty: number;
  hp: number;
  /** campfire fuel in minutes, collector water 0..1 */
  fuel: number;
  water: number;
  lit: boolean;
  /** barricade: which opening it covers */
  bt?: number;
  bs?: number;
  bo?: number;
  items?: Stack[];
}

export interface Weather {
  kind: "clear" | "overcast" | "rain" | "fog" | "storm";
  /** 0..1 intensity */
  intensity: number;
  /** minutes until the next change */
  timer: number;
  next: Weather["kind"];
}

export interface Zombie {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  /** 0..1 where 0 = runner */
  speed: number;
  state: "idle" | "wander" | "chase" | "attack" | "down" | "dead";
  dir: number;
  /** seconds until the next AI decision */
  think: number;
  target: number;
  /** memory of the last seen position */
  lx: number;
  ly: number;
  /** seconds left crawling after being crippled */
  crippled: number;
  /** flash timer when hit */
  flash: number;
  /** blood on the body, 0..1 */
  gore: number;
  /** 0..2 variant, drives art */
  variant: number;
  /** attack cooldown */
  atk: number;
  /** wander goal */
  gx: number;
  gy: number;
  /** which building it wandered into */
  b: number;
  /** true once it is inside the player's building */
  inside: boolean;
  /** lying down / dead timer */
  downT: number;
}

export interface Noise {
  x: number;
  y: number;
  r: number;
  /** strength 0..1 */
  s: number;
  /** seconds of life left (decays in the tick) */
  ttl?: number;
}

export interface GameState {
  day: number;
  /** minutes since midnight, 0..1440 */
  clock: number;
  /** total minutes survived, drives the score */
  survived: number;
  player: Player;
  zombies: Zombie[];
  structures: Structure[];
  weather: Weather;
  skills: Skills;
  notes: Notice[];
  noise: Noise[];
  /** things the player has learned in the world (read notes) */
  lore: string[];
  seen: Set<string>;
  kills: number;
  score: number;
  /** per-session rng state */
  rngState: number;
  version: number;
  /** next zombie id */
  nextZ: number;
  /** horde pressure, 0..1 — rises with kills/noise, falls with time */
  pressure: number;
  seenTutorial: boolean;
  stats: { looted: number; crafted: number; days: number; bites: number };
  /** seconds of play */
  playtime: number;
  paused: boolean;
}

let noticeId = 1;

export function notice(s: GameState, text: string, tone: Notice["tone"] = "info"): void {
  s.notes.push({ id: noticeId++, text, tone, t: 0 });
  if (s.notes.length > 40) s.notes.splice(0, s.notes.length - 40);
}

export function playerCenter(p: Player): { x: number; y: number } {
  return { x: p.x, y: p.y };
}

export function createPlayer(x: number, y: number): Player {
  const p: Player = {
    x,
    y,
    vx: 0,
    vy: 0,
    dir: -Math.PI / 4,
    hp: 100,
    maxHp: 100,
    stamina: 100,
    attackCooldown: 0,
    swing: 0,
    swingDir: 0,
    inv: [],
    bagKg: 0,
    handId: null,
    bodyId: null,
    lightId: null,
    hunger: 0.12,
    thirst: 0.15,
    fatigue: 0.18,
    cold: 0,
    wet: 0,
    panic: 0,
    bleeding: 0,
    pain: 0,
    infection: 0,
    fever: 0,
    morale: 0.62,
    inside: -1,
    noiseRadius: 0,
    sneaking: false,
    sprinting: false,
    asleep: false,
    action: null,
    dead: false,
    killer: "",
  };
  // the kit a survivor would actually have on day one
  addItem(p.inv, "crowbar", 1);
  addItem(p.inv, "water", 1);
  addItem(p.inv, "beans", 2);
  addItem(p.inv, "bandage", 3);
  addItem(p.inv, "rags", 3);
  addItem(p.inv, "flashlight", 1);
  addItem(p.inv, "lighter", 1);
  addItem(p.inv, "plank", 4);
  addItem(p.inv, "nails", 10);
  addItem(p.inv, "hammer", 1);
  addItem(p.inv, "sheet", 2);
  for (const st of p.inv) {
    if (st.id === "flashlight") st.charge = 0.85;
    if (st.id === "crowbar") st.cond = 0.9;
  }
  p.handId = "crowbar";
  p.bagKg = BAG_KG;
  return p;
}

export function createState(startX: number, startY: number): GameState {
  return {
    day: 1,
    clock: 7 * 60 + 20,
    survived: 0,
    player: createPlayer(startX, startY),
    zombies: [],
    structures: [],
    weather: { kind: "overcast", intensity: 0.4, timer: 90, next: "clear" },
    skills: newSkills(),
    notes: [],
    noise: [],
    lore: [],
    seen: new Set<string>(),
    kills: 0,
    score: 0,
    rngState: 0x9e3779b9,
    version: 3,
    nextZ: 1,
    pressure: 0.25,
    seenTutorial: false,
    stats: { looted: 0, crafted: 0, days: 1, bites: 0 },
    playtime: 0,
    paused: false,
  };
}

export type MoodleId =
  | "hungry"
  | "starving"
  | "thirsty"
  | "parched"
  | "tired"
  | "exhausted"
  | "cold"
  | "freezing"
  | "wet"
  | "bleeding"
  | "injured"
  | "infected"
  | "sick"
  | "panic"
  | "hopeless"
  | "wetndark";

export interface Moodle {
  id: MoodleId;
  label: string;
  sev: number; // 0..3
}

/** Single source of truth for the moodle strip and for the sim's debuffs. */
export function moodles(s: GameState): Moodle[] {
  const p = s.player;
  const out: Moodle[] = [];
  if (p.hunger > 0.88) out.push({ id: "starving", label: "Starving", sev: 3 });
  else if (p.hunger > 0.62) out.push({ id: "hungry", label: "Hungry", sev: 1 });
  if (p.thirst > 0.88) out.push({ id: "parched", label: "Parched", sev: 3 });
  else if (p.thirst > 0.6) out.push({ id: "thirsty", label: "Thirsty", sev: 1 });
  if (p.fatigue > 0.9) out.push({ id: "exhausted", label: "Exhausted", sev: 3 });
  else if (p.fatigue > 0.62) out.push({ id: "tired", label: "Tired", sev: 1 });
  if (p.cold > 0.85) out.push({ id: "freezing", label: "Freezing", sev: 3 });
  else if (p.cold > 0.55) out.push({ id: "cold", label: "Cold", sev: 1 });
  if (p.wet > 0.4) out.push({ id: "wet", label: "Soaked", sev: p.wet > 0.75 ? 2 : 1 });
  if (p.bleeding > 0) out.push({ id: "bleeding", label: "Bleeding", sev: p.bleeding > 0.5 ? 3 : 2 });
  if (p.hp < 55) out.push({ id: "injured", label: "Injured", sev: p.hp < 30 ? 3 : 2 });
  if (p.infection > 0.02) out.push({ id: "infected", label: "Bitten", sev: p.infection > 0.5 ? 3 : 2 });
  if (p.fever > 0.25) out.push({ id: "sick", label: "Feverish", sev: p.fever > 0.6 ? 3 : 1 });
  if (p.panic > 0.5) out.push({ id: "panic", label: "Panicking", sev: p.panic > 0.8 ? 3 : 1 });
  if (p.morale < 0.22) out.push({ id: "hopeless", label: "Hopeless", sev: 2 });
  return out;
}

/** Skill multiplier applied to melee damage: level 0 → 1.0, level 10 → 1.9. */
export function skillMul(level: number): number {
  return 1 + level * 0.09;
}

export function fatigueMul(p: Player): number {
  // exhaustion cuts output rather than accuracy, which reads as "weak arms"
  return p.fatigue > 0.7 ? 1 - (p.fatigue - 0.7) * 0.9 : 1;
}

export function comfort(p: Player): number {
  return clamp(1 - p.hunger * 0.5 - p.thirst * 0.45 - p.cold * 0.4 - p.wet * 0.2, 0, 1);
}

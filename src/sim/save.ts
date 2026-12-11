// Save / load. The world is regenerated from its seed and only the *deltas*
// the player caused are stored (containers, barricades, structures, doors), so
// a save stays small and world-gen changes never corrupt an old run.

import { addItem, type Stack } from "./items";
import type { GameState, Structure, Zombie } from "./state";
import { createState } from "./state";
import { generateWorld, idx, rebuildWallIndex, WORLD_TILES, type World } from "./world";

const KEY = "vestige.save.v1";

interface ContainerDelta {
  prop: number;
  searched: boolean;
  items: Stack[];
}

interface OpeningDelta {
  b: number;
  seg: number;
  oi: number;
  barricade: number;
  hp: number;
  curtain: boolean;
}

export interface SaveFile {
  v: number;
  seed: number;
  clock: number;
  day: number;
  survived: number;
  playtime: number;
  kills: number;
  pressure: number;
  stats: GameState["stats"];
  weather: GameState["weather"];
  player: GameState["player"];
  skills: GameState["skills"];
  zombies: Zombie[];
  structures: Structure[];
  containers: ContainerDelta[];
  openings: OpeningDelta[];
  /** tile indices of doors the player left open */
  openDoors: number[];
  lore: string[];
  nextZ: number;
}

export function serialize(s: GameState, w: World): SaveFile {
  const containers: ContainerDelta[] = [];
  for (const p of w.props) {
    if (!p.container) continue;
    if (!p.container.searched && p.container.items.length === 0) continue;
    containers.push({ prop: p.id, searched: p.container.searched, items: p.container.items });
  }
  const openings: OpeningDelta[] = [];
  for (const b of w.buildings) {
    b.walls.forEach((seg, si) => {
      seg.openings.forEach((o, oi) => {
        if (o.barricade === 0 && !o.curtain) return;
        openings.push({ b: b.id, seg: si, oi, barricade: o.barricade, hp: o.hp, curtain: o.curtain });
      });
    });
  }
  const openDoors: number[] = [];
  for (let i = 0; i < w.blocked.length; i++) {
    const tx = i % WORLD_TILES;
    const ty = Math.floor(i / WORLD_TILES);
    const wt = w.wallTile[i] as number;
    if (wt !== 2) continue;
    if ((w.blocked[i] as number) === 0) openDoors.push(i);
    void tx;
    void ty;
  }
  // player position rounded: sub-pixel drift is not worth a save format change
  const player = { ...s.player, action: null } as GameState["player"];
  return {
    v: 1,
    seed: w.seed,
    clock: s.clock,
    day: s.day,
    survived: s.survived,
    playtime: s.playtime,
    kills: s.kills,
    pressure: s.pressure,
    stats: s.stats,
    weather: s.weather,
    player,
    skills: s.skills,
    zombies: s.zombies.filter((z) => z.state !== "dead").slice(0, 140),
    structures: s.structures,
    containers,
    openings,
    openDoors,
    lore: s.lore,
    nextZ: s.nextZ,
  };
}

export function loadSave(raw: string): { state: GameState; world: World } | null {
  let file: SaveFile;
  try {
    file = JSON.parse(raw) as SaveFile;
  } catch {
    return null;
  }
  if (!file || file.v !== 1) return null;
  const w = generateWorld(file.seed);
  for (const d of file.containers ?? []) {
    const p = w.props.find((q) => q.id === d.prop);
    if (!p?.container) continue;
    p.container.searched = d.searched;
    p.container.items = d.items;
  }
  for (const d of file.openings ?? []) {
    const b = w.buildings.find((q) => q.id === d.b);
    const seg = b?.walls[d.seg];
    const o = seg?.openings[d.oi];
    if (!o) continue;
    o.barricade = d.barricade;
    o.hp = d.hp;
    o.curtain = d.curtain;
  }
  // rebuild the wall index, then restore which doors are open
  const openSet = new Set(file.openDoors ?? []);
  rebuildWallIndex(w);
  for (let i = 0; i < w.wallTile.length; i++) {
    if ((w.wallTile[i] as number) !== 2) continue;
    const op = w.wallOpen[i] as number;
    if (op < 0) continue;
    w.blocked[i] = openSet.has(i) ? 0 : 1;
  }
  const s = createState(file.player.x, file.player.y);
  s.player = { ...file.player, inv: file.player.inv ?? [], asleep: false, action: null };
  s.skills = file.skills;
  s.clock = file.clock;
  s.day = file.day;
  s.survived = file.survived;
  s.playtime = file.playtime;
  s.kills = file.kills;
  s.pressure = file.pressure;
  s.stats = file.stats;
  s.weather = file.weather;
  s.structures = file.structures ?? [];
  s.zombies = file.zombies ?? [];
  s.lore = file.lore ?? [];
  s.nextZ = file.nextZ ?? 1;
  // structures that block must block again
  for (const st of s.structures) {
    if (st.kind === "wall" || st.kind === "campfire" || st.kind === "collector" || st.kind === "stash") {
      w.blocked[idx(st.tx, st.ty)] = 1;
      if (st.kind === "campfire" && st.lit) w.lights.push({ x: st.x, y: st.y, r: 6.5, color: "#ffab5e", i: 0.9, flicker: 0.5, on: true });
    }
  }
  return { state: s, world: w };
}

export function saveGame(s: GameState, w: World): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(serialize(s, w)));
    return true;
  } catch {
    return false;
  }
}

export function hasSave(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function readSave(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** Small helper used by the death screen. */
export function lastRunSummary(s: GameState): string {
  const d = Math.floor(s.survived / 1440) + 1;
  return `${d} day${d === 1 ? "" : "s"} · ${s.kills} put down · ${s.stats.looted} places searched`;
}

export function starterKit(s: GameState): void {
  if (s.player.inv.length === 0) addItem(s.player.inv, "crowbar", 1);
}

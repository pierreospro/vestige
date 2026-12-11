// World: terrain grid, town layout, buildings with walls/openings, props,
// containers, static lights and zombie spawn points.
//
// Units: tiles are 32 world px. `x`/`y` on entities are world px. Anything
// authored in tiles is converted with TILE at the call site.

import { chance, fbm, mulberry32, pick, randInt, randRange, type Rng } from "../core/rng";
import { clamp } from "../core/util";
import { addItem, rollLoot, type ContainerKind, type Stack } from "./items";

export const TILE = 32;
export const WORLD_TILES = 160;
export const WORLD_PX = TILE * WORLD_TILES;
/** Screen px per world px on the horizontal axis. 2:1 diamonds. */
export const ISO_K = 1;
export const WALL_H = 48; // px, vertical rise of a wall
export const ROOF_H = 26; // gable ridge above the wall top

export const T = {
  Grass: 0,
  Wild: 1,
  Dirt: 2,
  Road: 3,
  Sidewalk: 4,
  Water: 5,
  Shore: 6,
  Wood: 7,
  Gravel: 8,
  Concrete: 9,
  Crop: 10,
  Rubble: 11,
} as const;
export type TileId = number;

export type PropKind =
  | "oak"
  | "pine"
  | "dead"
  | "bush"
  | "rock"
  | "fence"
  | "car"
  | "truck"
  | "lamp"
  | "bin"
  | "barrel"
  | "hay"
  | "sign"
  | "grave"
  | "well"
  | "table"
  | "chair"
  | "sofa"
  | "bed"
  | "counter"
  | "cabinet"
  | "fridge"
  | "shelf"
  | "desk"
  | "nightstand"
  | "crate"
  | "locker"
  | "closet"
  | "plant"
  | "tv"
  | "sink"
  | "stove"
  | "toilet"
  | "bathtub"
  | "rug"
  | "pew"
  | "postbox"
  | "stump"
  | "log"
  | "tyre"
  | "bench"
  | "fencepost"
  | "croprow";

export interface PropDef {
  name: string;
  /** collision footprint in tiles */
  tw: number;
  th: number;
  blocks: boolean;
  container?: ContainerKind;
  /** water source for refilling bottles */
  water?: boolean;
  /** light radius in tiles when lit, colour, intensity */
  light?: { r: number; color: string; i: number };
  /** furniture is drawn inside buildings */
  indoors?: boolean;
}

export const PROP_DEFS: Record<PropKind, PropDef> = {
  oak: { name: "Oak", tw: 1, th: 1, blocks: true },
  pine: { name: "Pine", tw: 1, th: 1, blocks: true },
  dead: { name: "Dead tree", tw: 1, th: 1, blocks: true },
  bush: { name: "Bush", tw: 1, th: 1, blocks: false },
  rock: { name: "Rock", tw: 1, th: 1, blocks: true },
  fence: { name: "Fence", tw: 1, th: 1, blocks: true },
  fencepost: { name: "Fence post", tw: 1, th: 1, blocks: true },
  car: { name: "Car", tw: 2, th: 1, blocks: true, container: "trunk" },
  truck: { name: "Pickup", tw: 2, th: 1, blocks: true, container: "trunk" },
  lamp: { name: "Street lamp", tw: 1, th: 1, blocks: true, light: { r: 8, color: "#ffd7a0", i: 0.55 } },
  bin: { name: "Trash bin", tw: 1, th: 1, blocks: true, container: "dumpster" },
  barrel: { name: "Barrel", tw: 1, th: 1, blocks: true, container: "crate" },
  hay: { name: "Hay bale", tw: 1, th: 1, blocks: true },
  sign: { name: "Sign", tw: 1, th: 1, blocks: true },
  grave: { name: "Grave", tw: 1, th: 1, blocks: false },
  well: { name: "Well", tw: 1, th: 1, blocks: true, water: true },
  table: { name: "Table", tw: 1, th: 1, blocks: true, indoors: true },
  chair: { name: "Chair", tw: 1, th: 1, blocks: false, indoors: true },
  sofa: { name: "Sofa", tw: 2, th: 1, blocks: true, indoors: true },
  bed: { name: "Bed", tw: 1, th: 2, blocks: true, indoors: true },
  counter: { name: "Counter", tw: 2, th: 1, blocks: true, container: "counter", indoors: true },
  cabinet: { name: "Cabinet", tw: 1, th: 1, blocks: true, container: "cabinet", indoors: true },
  fridge: { name: "Fridge", tw: 1, th: 1, blocks: true, container: "fridge", indoors: true },
  shelf: { name: "Shelves", tw: 1, th: 1, blocks: true, container: "shelf", indoors: true },
  desk: { name: "Desk", tw: 1, th: 1, blocks: true, container: "desk", indoors: true },
  nightstand: { name: "Nightstand", tw: 1, th: 1, blocks: true, container: "nightstand", indoors: true },
  crate: { name: "Crate", tw: 1, th: 1, blocks: true, container: "crate" },
  locker: { name: "Locker", tw: 1, th: 1, blocks: true, container: "locker", indoors: true },
  closet: { name: "Wardrobe", tw: 1, th: 1, blocks: true, container: "closet", indoors: true },
  plant: { name: "Houseplant", tw: 1, th: 1, blocks: false, indoors: true },
  tv: { name: "Television", tw: 1, th: 1, blocks: true, indoors: true },
  sink: { name: "Sink", tw: 1, th: 1, blocks: true, water: true, indoors: true },
  stove: { name: "Stove", tw: 1, th: 1, blocks: true, indoors: true },
  toilet: { name: "Toilet", tw: 1, th: 1, blocks: true, water: true, indoors: true },
  bathtub: { name: "Bathtub", tw: 1, th: 1, blocks: true, water: true, indoors: true },
  rug: { name: "Rug", tw: 2, th: 2, blocks: false, indoors: true },
  pew: { name: "Pew", tw: 3, th: 1, blocks: true, indoors: true },
  postbox: { name: "Mailbox", tw: 1, th: 1, blocks: false, container: "mailbox" },
  stump: { name: "Stump", tw: 1, th: 1, blocks: true },
  log: { name: "Fallen log", tw: 2, th: 1, blocks: true },
  tyre: { name: "Tyre", tw: 1, th: 1, blocks: false },
  bench: { name: "Bench", tw: 2, th: 1, blocks: true },
  croprow: { name: "Crop row", tw: 1, th: 1, blocks: false },
};

export interface Container {
  kind: ContainerKind;
  items: Stack[];
  searched: boolean;
}

export interface Prop {
  id: number;
  kind: PropKind;
  /** anchor = centre of the footprint, world px */
  x: number;
  y: number;
  rot: number;
  v: number;
  hp: number;
  burned?: boolean;
  container?: Container;
  /** building id when this prop lives indoors */
  b?: number;
  barricade?: boolean;
}

export interface Opening {
  /** distance along the segment in tiles from its start */
  at: number;
  kind: "door" | "window";
  barricade: number; // 0..4 planks
  curtain: boolean;
  /** a barricade can be broken by zombies */
  hp: number;
}

export interface WallSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  openings: Opening[];
  /** interior partitions can be dropped if they would seal a room */
  interior?: boolean;
  /** 0..1 fade applied by the renderer when the player is inside */
  alpha?: number;
}

export type BuildingKind = "house" | "store" | "diner" | "clinic" | "church" | "warehouse" | "barn" | "shed";

export interface Building {
  id: number;
  name: string;
  kind: BuildingKind;
  x: number;
  y: number;
  w: number;
  h: number;
  wallH: number;
  roof: "gable" | "flat";
  ridge: "x" | "y";
  walls: WallSeg[];
  floor: "wood" | "tile" | "concrete";
  /** interior light colour when the power is on */
  lit: boolean;
  /** relative richness of containers inside */
  loot: number;
  /** props that belong to this building (interior) */
  props: number[];
  /** set when a horde has broken in */
  breached?: boolean;
}

export interface LightSource {
  x: number;
  y: number;
  r: number; // tiles
  color: string;
  i: number;
  flicker: number;
  on: boolean;
  /** building id for window glow */
  b?: number;
}

export interface Decal {
  x: number;
  y: number;
  kind: "blood" | "rubble" | "shell" | "mud" | "chalk";
  r: number;
  a: number;
  rot: number;
}

export interface World {
  seed: number;
  tiles: Uint8Array;
  mottle: Uint8Array;
  blocked: Uint8Array;
  /** 0 none, 1 solid wall, 2 door, 3 window — rebuilt from segments */
  wallTile: Uint8Array;
  wallOwner: Int32Array;
  wallSeg: Int16Array;
  wallOpen: Int16Array;
  props: Prop[];
  buildings: Building[];
  lights: LightSource[];
  decals: Decal[];
  spawns: Array<{ x: number; y: number }>;
  poi: Array<{ x: number; y: number; r: number; name: string }>;
  nextId: number;
  /** tile coords of the player's starting bed */
  start: { x: number; y: number; building: number };
  /** dirt/road region used by the minimap and by "you are here" labels */
  street: { y0: number; y1: number; x0: number; x1: number };
}

export const WT_NONE = 0;
export const WT_WALL = 1;
export const WT_DOOR = 2;
export const WT_WINDOW = 3;

/**
 * Flatten the mutable wall-segment view into per-tile arrays the renderer and
 * the interaction code can read in O(1). Call after gen, load, or any change to
 * openings (barricading, a zombie breaking through).
 */
export function rebuildWallIndex(w: World): void {
  w.wallTile.fill(0);
  w.wallOwner.fill(-1);
  w.wallSeg.fill(-1);
  w.wallOpen.fill(-1);
  for (const b of w.buildings) {
    for (let si = 0; si < b.walls.length; si++) {
      const seg = b.walls[si] as WallSeg;
      const dx = Math.sign(seg.x1 - seg.x0);
      const dy = Math.sign(seg.y1 - seg.y0);
      const len = Math.max(Math.abs(seg.x1 - seg.x0), Math.abs(seg.y1 - seg.y0));
      for (let i = 0; i <= len; i++) {
        const tx = seg.x0 + dx * i;
        const ty = seg.y0 + dy * i;
        let kind = WT_WALL;
        let oi = -1;
        for (let k = 0; k < seg.openings.length; k++) {
          const o = seg.openings[k] as Opening;
          if (Math.round(o.at) !== i) continue;
          kind = o.kind === "door" ? WT_DOOR : WT_WINDOW;
          oi = k;
          // barricaded doors and windows block movement again
          if (o.barricade > 0 && o.kind === "door") setBlockedArr(w, tx, ty, 1);
          break;
        }
        if (dx !== 0 && dy !== 0) {
          // diagonal segments are not generated; guard anyway
        }
        const ix = idx(tx, ty);
        w.wallTile[ix] = kind;
        w.wallOwner[ix] = b.id;
        w.wallSeg[ix] = si;
        w.wallOpen[ix] = oi;
      }
    }
  }
}

function setBlockedArr(w: World, tx: number, ty: number, v: number): void {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return;
  w.blocked[idx(tx, ty)] = v;
}

/**
 * Rebuild the collision grid from the things that actually exist: terrain,
 * walls (with doorways open unless barricaded), blocking props, structures.
 *
 * This is the single writer for `blocked`. Anything that mutates the world
 * (generation, load, a barricade, a felled tree) calls this instead of poking
 * bits by hand, which is how a stale bit ended up blocking a living-room floor.
 */
export function rebuildBlocked(w: World, structures?: Array<{ tx: number; ty: number; kind: string; hp: number }>): void {
  const blocked = w.blocked;
  blocked.fill(0);
  for (let ty = 0; ty < WORLD_TILES; ty++) {
    for (let tx = 0; tx < WORLD_TILES; tx++) {
      const t = w.tiles[idx(tx, ty)] as number;
      if (t === T.Water) blocked[idx(tx, ty)] = 1;
    }
  }
  for (const b of w.buildings) {
    for (const seg of b.walls) {
      const dx = Math.sign(seg.x1 - seg.x0);
      const dy = Math.sign(seg.y1 - seg.y0);
      const len = Math.max(Math.abs(seg.x1 - seg.x0), Math.abs(seg.y1 - seg.y0));
      for (let i = 0; i <= len; i++) {
        const tx = seg.x0 + dx * i;
        const ty = seg.y0 + dy * i;
        let open = false;
        for (const o of seg.openings) {
          if (Math.round(o.at) !== i) continue;
          // a doorway is walkable unless it is boarded; a window never is
          if (o.kind === "door" && o.barricade === 0) open = true;
        }
        if (!open) setBlockedArr(w, tx, ty, 1);
      }
    }
  }
  for (const p of w.props) {
    const d = PROP_DEFS[p.kind];
    if (!d.blocks) continue;
    const tx = Math.round(p.x / TILE - d.tw / 2);
    const ty = Math.round(p.y / TILE - d.th / 2);
    for (let yy = 0; yy < d.th; yy++) for (let xx = 0; xx < d.tw; xx++) setBlockedArr(w, tx + xx, ty + yy, 1);
  }
  if (structures) {
    for (const st of structures) {
      if (st.kind === "wall" || st.kind === "campfire" || st.kind === "collector" || st.kind === "stash") setBlockedArr(w, st.tx, st.ty, 1);
    }
  }
}

/** The opening covering a wall tile, or null. */
export function openingAt(w: World, tx: number, ty: number): { seg: WallSeg; o: Opening; b: Building } | null {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return null;
  const i = idx(tx, ty);
  const bi = w.wallOwner[i] as number;
  const oi = w.wallOpen[i] as number;
  const si = w.wallSeg[i] as number;
  if (bi < 0 || si < 0 || oi < 0) return null;
  const b = w.buildings.find((q) => q.id === bi);
  const seg = b?.walls[si];
  const o = seg?.openings[oi];
  if (!b || !seg || !o) return null;
  return { seg, o, b };
}

export const clampTile = (v: number) => clamp(v, 0, WORLD_TILES - 1);

/**
 * Generation-time occupancy. While `generateWorld` runs, `blockedTile` reads
 * this scratch grid instead of `w.blocked`, so the final collision grid can be
 * rebuilt once from real geometry at the end (see `rebuildBlocked`). Writing
 * bits opportunistically during generation is what left a stale blocked tile
 * inside a living room.
 */
let genOcc: Uint8Array | null = null;

/**
 * Tiles a scattered prop must never be placed on: every doorway and the tile in
 * front of it, so a wood never grows a tree through a front door.
 */
export function doorExclusionSet(w: World): Set<number> {
  const set = new Set<number>();
  for (const b of w.buildings) {
    for (const seg of b.walls) {
      const dx = Math.sign(seg.x1 - seg.x0);
      const dy = Math.sign(seg.y1 - seg.y0);
      for (const o of seg.openings) {
        if (o.kind !== "door") continue;
        const tx = seg.x0 + dx * Math.round(o.at);
        const ty = seg.y0 + dy * Math.round(o.at);
        set.add(ty * WORLD_TILES + tx);
        // the tile outside and inside the door
        set.add((ty - dy) * WORLD_TILES + (tx - dx));
        set.add((ty + dy) * WORLD_TILES + (tx + dx));
      }
    }
  }
  return set;
}

export function idx(tx: number, ty: number): number {
  return ty * WORLD_TILES + tx;
}

export function tileAt(w: World, tx: number, ty: number): number {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return T.Wild;
  return w.tiles[idx(tx, ty)] as number;
}

export function setTile(w: World, tx: number, ty: number, t: number): void {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return;
  w.tiles[idx(tx, ty)] = t;
}

export function blockedTile(w: World, tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return true;
  const grid = genOcc ?? w.blocked;
  return (grid[idx(tx, ty)] as number) > 0;
}

/** Circle vs blocked-tile test, in world px. */
export function blockedAt(w: World, x: number, y: number, r = 7): boolean {
  const t0x = Math.floor((x - r) / TILE);
  const t1x = Math.floor((x + r) / TILE);
  const t0y = Math.floor((y - r) / TILE);
  const t1y = Math.floor((y + r) / TILE);
  for (let ty = t0y; ty <= t1y; ty++) {
    for (let tx = t0x; tx <= t1x; tx++) {
      if (!blockedTile(w, tx, ty)) continue;
      // closest point on the tile rect to the circle centre
      const rx = tx * TILE;
      const ry = ty * TILE;
      const cx = clamp(x, rx, rx + TILE);
      const cy = clamp(y, ry, ry + TILE);
      if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) return true;
    }
  }
  return false;
}

/** Line of sight between two world-px points (walls block sight). */
export function losBlocked(w: World, ax: number, ay: number, bx: number, by: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const n = Math.ceil(Math.hypot(dx, dy) / (TILE * 0.5));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    const tx = Math.floor((ax + dx * t) / TILE);
    const ty = Math.floor((ay + dy * t) / TILE);
    if (blockedTile(w, tx, ty)) return true;
  }
  return false;
}

export function buildingAt(w: World, x: number, y: number): Building | null {
  const tx = x / TILE;
  const ty = y / TILE;
  for (const b of w.buildings) {
    if (tx >= b.x - 0.1 && tx <= b.x + b.w + 0.1 && ty >= b.y - 0.1 && ty <= b.y + b.h + 0.1) return b;
  }
  return null;
}

export function poiName(w: World, x: number, y: number): string {
  let best: { d: number; name: string } = { d: Infinity, name: "the outskirts" };
  for (const p of w.poi) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < p.r * TILE && d / TILE < best.d) best = { d: d / TILE, name: p.name };
  }
  return best.name;
}

// ── generation ───────────────────────────────────────────────────────────────

function setBlocked(w: World, tx: number, ty: number, v: number) {
  if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) return;
  // during generation, occupancy lives in the scratch grid (see genOcc)
  const grid = genOcc ?? w.blocked;
  grid[idx(tx, ty)] = v;
}

function addProp(w: World, kind: PropKind, tx: number, ty: number, o: { rot?: number; loot?: number; b?: number; container?: boolean } = {}): Prop {
  const d = PROP_DEFS[kind];
  const p: Prop = {
    id: w.nextId++,
    kind,
    x: (tx + d.tw / 2) * TILE,
    y: (ty + d.th / 2) * TILE,
    rot: o.rot ?? 0,
    v: (w.nextId * 2654435761) % 997,
    hp: 100,
    b: o.b,
  };
  if (d.container) {
    p.container = { kind: d.container, items: [], searched: false };
  }
  if (d.blocks) {
    for (let yy = ty; yy < ty + d.th; yy++) for (let xx = tx; xx < tx + d.tw; xx++) setBlocked(w, xx, yy, 1);
  }
  if (d.light) {
    w.lights.push({ x: p.x, y: p.y - 6, r: d.light.r, color: d.light.color, i: d.light.i, flicker: 0.2, on: true });
  }
  w.props.push(p);
  return p;
}

function fillContainer(w: World, p: Prop, rng: Rng, richness: number) {
  if (!p.container) return;
  p.container.items = rollLoot(rng, p.container.kind, richness);
}

function makeOpening(kind: "door" | "window", at: number): Opening {
  return { at, kind, barricade: 0, curtain: false, hp: kind === "door" ? 40 : 30 };
}

function wallSeg(w: World, b: Building, x0: number, y0: number, x1: number, y1: number, openings: Opening[], blockTiles = true): WallSeg {
  const seg: WallSeg = { x0, y0, x1, y1, openings };
  if (blockTiles) {
    const dx = Math.sign(x1 - x0);
    const dy = Math.sign(y1 - y0);
    let x = x0;
    let y = y0;
    for (;;) {
      setBlocked(w, x, y, 1);
      if (x === x1 && y === y1) break;
      x += dx;
      y += dy;
    }
    // doorways are walkable
    for (const o of seg.openings) {
      if (o.kind !== "door") continue;
      const ox = x0 + dx * o.at + (dx === 0 ? 0 : 0);
      const oy = y0 + dy * o.at;
      // opening occupies one tile; clear it and the tile `at` along the wall
      setBlocked(w, ox, oy, 0);
      if (dx !== 0) setBlocked(w, ox, oy, 0);
    }
  }
  b.walls.push(seg);
  return seg;
}

/**
 * Tiles around the doors of `b` that furniture must leave free: the door tile
 * itself and the interior tiles directly inside it. A kitchen counter placed on
 * the far side of the front door is the single most common way a generated
 * house becomes unwalkable.
 */
function doorGuard(b: Building): Set<number> {
  const set = new Set<number>();
  for (const seg of b.walls) {
    const dx = Math.sign(seg.x1 - seg.x0);
    const dy = Math.sign(seg.y1 - seg.y0);
    for (const o of seg.openings) {
      if (o.kind !== "door") continue;
      const tx = seg.x0 + dx * Math.round(o.at);
      const ty = seg.y0 + dy * Math.round(o.at);
      set.add(ty * WORLD_TILES + tx);
      // inward: the wall runs along one axis, so the normal is the other one
      const nx = dx === 0 ? 1 : 0;
      const ny = dx === 0 ? 0 : 1;
      for (const sgn of [-1, 1]) {
        const ix = tx + nx * sgn;
        const iy = ty + ny * sgn;
        if (ix > b.x && iy > b.y && ix < b.x + b.w - 1 && iy < b.y + b.h - 1) set.add(iy * WORLD_TILES + ix);
      }
      // and the tile either side along the wall, so you can turn the corner
      set.add(ty * WORLD_TILES + tx + 1);
      set.add(ty * WORLD_TILES + tx - 1);
      set.add((ty + 1) * WORLD_TILES + tx);
      set.add((ty - 1) * WORLD_TILES + tx);
    }
  }
  return set;
}

/** Is this tile an opening (door/window) of `b`? Works before the wall index exists. */
function openingTileIn(b: Building, tx: number, ty: number): boolean {
  for (const seg of b.walls) {
    const dx = Math.sign(seg.x1 - seg.x0);
    const dy = Math.sign(seg.y1 - seg.y0);
    for (const o of seg.openings) {
      if (seg.x0 + dx * Math.round(o.at) === tx && seg.y0 + dy * Math.round(o.at) === ty) return true;
    }
  }
  return false;
}

/** Flood the interior of `b` from its doorways over unblocked tiles. */
function floodInterior(w: World, b: Building): { reach: Set<number>; free: number } {
  const inside = (tx: number, ty: number) => tx >= b.x + 1 && ty >= b.y + 1 && tx <= b.x + b.w - 2 && ty <= b.y + b.h - 2;
  const seeds: number[] = [];
  for (const seg of b.walls) {
    const dx = Math.sign(seg.x1 - seg.x0);
    const dy = Math.sign(seg.y1 - seg.y0);
    for (const o of seg.openings) {
      if (o.kind !== "door") continue;
      seeds.push((seg.y0 + dy * Math.round(o.at)) * WORLD_TILES + seg.x0 + dx * Math.round(o.at));
    }
  }
  const reach = new Set<number>();
  const q: number[] = [];
  for (const s of seeds) {
    q.push(s);
    reach.add(s);
  }
  while (q.length) {
    const i = q.pop() as number;
    const x = i % WORLD_TILES;
    const y = Math.floor(i / WORLD_TILES);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inside(nx, ny)) continue;
      const j = ny * WORLD_TILES + nx;
      if (reach.has(j) || blockedTile(w, nx, ny)) continue;
      reach.add(j);
      q.push(j);
    }
  }
  let free = 0;
  for (let ty = b.y + 1; ty <= b.y + b.h - 2; ty++)
    for (let tx = b.x + 1; tx <= b.x + b.w - 2; tx++) if (!blockedTile(w, tx, ty)) free++;
  return { reach, free };
}

/**
 * Furnish a house along its walls, and refuse any prop that would cut a room in
 * two. Furniture is the most common cause of a sealed pocket, so each placement
 * is validated with a flood fill before it is committed.
 */
function furnishHouse(w: World, b: Building, rng: Rng, quality: number) {
  const x0 = b.x + 1;
  const y0 = b.y + 1;
  const x1 = b.x + b.w - 2;
  const y1 = b.y + b.h - 2;
  const guard = doorGuard(b);

  const put = (kind: PropKind, tx: number, ty: number, richness = 1): Prop | null => {
    const def = PROP_DEFS[kind];
    if (tx < x0 || ty < y0 || tx > x1 || ty > y1) return null;
    const tw = def.tw;
    const th = def.th;
    if (tx + tw - 1 > x1 || ty + th - 1 > y1) return null;
    for (let yy = ty; yy < ty + th; yy++) {
      for (let xx = tx; xx < tx + tw; xx++) {
        if (blockedTile(w, xx, yy)) return null;
        if (openingTileIn(b, xx, yy)) return null;
        if (guard.has(yy * WORLD_TILES + xx)) return null;
      }
    }
    // commit, then verify the house is still one connected space
    const p = addProp(w, kind, tx, ty, { b: b.id });
    const { reach, free } = floodInterior(w, b);
    if (reach.size < free - 2) {
      // the prop sealed a pocket: undo it completely
      for (let yy = ty; yy < ty + th; yy++) for (let xx = tx; xx < tx + tw; xx++) setBlocked(w, xx, yy, 0);
      w.props = w.props.filter((q) => q.id !== p.id);
      return null;
    }
    fillContainer(w, p, rng, richness);
    b.props.push(p.id);
    return p;
  };

  // bed in a corner, kitchen along the south wall, living room against the rest
  put("bed", rng() < 0.5 ? x0 : x1 - 1, y0, 0.7 + quality * 0.3);
  put("nightstand", rng() < 0.5 ? x0 + 1 : x1, y0, 0.8 + quality * 0.3);
  const kitchen: PropKind[] = ["counter", "sink", "stove", "fridge"];
  let kx = x0;
  for (const kind of kitchen) {
    const def = PROP_DEFS[kind];
    let placed = false;
    for (let tries = 0; tries < 6 && !placed; tries++) {
      while (kx <= x1 && (blockedTile(w, kx, y1) || guard.has(y1 * WORLD_TILES + kx))) kx++;
      if (kx > x1) break;
      const p = put(kind, kx, y1, kind === "sink" ? 0.4 : 0.9 + quality * 0.2);
      if (p) {
        placed = true;
        kx += def.tw;
      } else kx++;
    }
  }
  put("cabinet", x0, y0 + 1, 0.9);
  put("closet", x1, y0 + 1, 0.8);
  put("shelf", x1, Math.max(y0 + 1, y1 - 2), 0.6);
  put("table", Math.min(x0 + 1, x1), Math.min(y0 + 2, y1), 0.6);
  put("chair", Math.min(x0, x1), Math.min(y0 + 2, y1), 1);
  put("sofa", Math.max(x0, x1 - 1), Math.max(y0 + 1, y1 - 1), 0.5);
  put("tv", Math.min(x0 + 2, x1), Math.min(y0 + 2, y1), 0.3);
  if (chance(rng, 0.6)) put("rug", x0, Math.min(y0 + 3, y1));
  if (chance(rng, 0.5)) put("desk", x1 - 1, y0, 0.7);
  if (chance(rng, 0.4)) put("plant", x1 - 1, Math.max(y0 + 1, y1 - 1));
  if (chance(rng, 0.35)) put("bathtub", x1, Math.max(y0 + 1, y1 - 1), 0.4);
  if (chance(rng, 0.35)) put("toilet", x1, Math.max(y0 + 1, y1 - 2), 0.3);
}

function placeBuilding(
  w: World,
  rng: Rng,
  o: {
    x: number;
    y: number;
    w: number;
    h: number;
    kind: BuildingKind;
    name: string;
    door: "n" | "s" | "e" | "w";
    ridge?: "x" | "y";
    loot: number;
    wallH?: number;
    rooms?: boolean;
  },
): Building {
  const b: Building = {
    id: w.buildings.length,
    name: o.name,
    kind: o.kind,
    x: o.x,
    y: o.y,
    w: o.w,
    h: o.h,
    wallH: o.wallH ?? WALL_H,
    roof: o.kind === "warehouse" || o.kind === "store" ? "flat" : "gable",
    ridge: o.ridge ?? (o.w >= o.h ? "x" : "y"),
    walls: [],
    floor: o.kind === "house" ? "wood" : o.kind === "clinic" ? "tile" : o.kind === "barn" ? "concrete" : "wood",
    lit: chance(rng, 0.4),
    loot: o.loot,
    props: [],
  };
  w.buildings.push(b);

  const { x, y, w: bw, h: bh } = b;
  // floor
  for (let ty = y + 1; ty < y + bh - 1; ty++)
    for (let tx = x + 1; tx < x + bw - 1; tx++) {
      setTile(w, tx, ty, b.floor === "wood" ? T.Wood : b.floor === "tile" ? T.Concrete : T.Concrete);
      setBlocked(w, tx, ty, 0);
    }

  const L = bw - 1;
  const H = bh - 1;
  // openings along each side. A door replaces a window on the same tile so no
  // tile ever carries two openings (which would hide one of them from the
  // wall index and confuse the interaction code).
  const addDoor = (arr: Opening[], at: number) => {
    const i = arr.findIndex((o) => Math.round(o.at) === at);
    if (i >= 0) arr.splice(i, 1);
    arr.push(makeOpening("door", at));
  };
  const frontLen = o.door === "n" || o.door === "s" ? L : H;
  const doorAt = Math.max(1, Math.floor(frontLen / 2));
  const north = [makeOpening("window", 1 + Math.floor(rng() * Math.max(1, L - 3))), makeOpening("window", L - 2)];
  const south = [makeOpening("window", 1 + Math.floor(rng() * Math.max(1, L - 3)))];
  const west = [makeOpening("window", Math.max(1, Math.floor(H / 2)))];
  const east = [makeOpening("window", Math.max(1, Math.floor(H / 2)))];
  if (o.door === "n") addDoor(north, doorAt);
  if (o.door === "s") addDoor(south, doorAt);
  if (o.door === "w") addDoor(west, doorAt);
  if (o.door === "e") addDoor(east, doorAt);

  wallSeg(w, b, x, y, x + L, y, north);
  wallSeg(w, b, x + L, y, x + L, y + H, east);
  wallSeg(w, b, x + L, y + H, x, y + H, south);
  wallSeg(w, b, x, y + H, x, y, west);

  // One interior partition for larger houses. It must never line up with the
  // front door: a wall 32 px behind the doorway is a house you cannot enter.
  if ((o.rooms ?? bw * bh > 46) && bw >= 8 && bh >= 6) {
    const frontLen = o.door === "n" || o.door === "s" ? L : H;
    const frontDoorAt = Math.max(1, Math.floor(frontLen / 2));
    const frontDoorTx = x + (o.door === "n" || o.door === "s" ? frontDoorAt : 0);
    let mid = x + Math.floor(bw / 2);
    if (o.door === "n" || o.door === "s") {
      if (mid === frontDoorTx) mid += mid + 2 < x + bw - 1 ? 1 : -1;
      if (mid === frontDoorTx) mid = x + 2;
    }
    const spread = Math.max(1, H - 3);
    const partitionDoorAt = mid > frontDoorTx ? 1 + Math.floor(rng() * spread) : H - 2 - Math.floor(rng() * spread);
    const seg = wallSeg(w, b, mid, y + 1, mid, y + H - 1, [makeOpening("door", Math.max(1, Math.min(H - 2, partitionDoorAt)))]);
    seg.interior = true;
  }
  // side windows on the long walls
  if (bh >= 7) {
    b.walls[1]!.openings.push(makeOpening("window", Math.floor(H / 2) + 1));
    b.walls[3]!.openings.push(makeOpening("window", Math.floor(H / 2) + 1));
  }

  // interior furniture. `furn` never lands on an opening, so a doorway is
  // never blocked by a chair and two rooms always stay connected.
  const furn = (kind: PropKind, tx: number, ty: number, richness = 1): Prop | null => {
    if (tx < b.x + 1 || ty < b.y + 1 || tx > b.x + bw - 2 || ty > b.y + bh - 2) return null;
    if (blockedTile(w, tx, ty)) return null;
    if (openingTileIn(b, tx, ty)) return null;
    const p = addProp(w, kind, tx, ty, { b: b.id });
    fillContainer(w, p, rng, richness);
    b.props.push(p.id);
    return p;
  };

  if (o.kind === "house") furnishHouse(w, b, rng, o.loot);
  else if (o.kind === "store" || o.kind === "warehouse" || o.kind === "barn" || o.kind === "shed") {
    const stock: PropKind[] = o.kind === "barn" ? ["hay", "crate", "barrel"] : o.kind === "shed" ? ["crate", "barrel", "shelf"] : ["shelf", "crate", "counter", "bin"];
    for (let i = 0; i < Math.max(3, Math.floor(bw * bh / 10)); i++) {
      const tx = b.x + 1 + Math.floor(rng() * (bw - 2));
      const ty = b.y + 1 + Math.floor(rng() * (bh - 2));
      furn(pick(rng, stock), tx, ty, o.loot);
    }
    furn("shelf", b.x + 1, b.y + 1, o.loot);
    furn("locker", b.x + bw - 2, b.y + bh - 2, o.loot);
    furn("crate", b.x + bw - 2, b.y + 1, o.loot);
  } else if (o.kind === "diner") {
    // bar counter along the north wall, broken into segments so it can never
    // cut the dining room in half
    for (let i = 0; i + 1 < bw - 3; i += 3) furn("counter", b.x + 2 + i, b.y + 1, o.loot);
    furn("fridge", b.x + bw - 2, b.y + 1, o.loot);
    furn("sink", b.x + bw - 3, b.y + 1, 0.4);
    for (let i = 0; i < 3; i++) {
      const ty = b.y + 3 + i * 2;
      if (ty > b.y + bh - 2) break;
      furn("table", b.x + 3, ty, 1);
      furn("chair", b.x + 2, ty, 1);
      furn("chair", b.x + 4, ty, 1);
    }
    furn("cabinet", b.x + 1, b.y + bh - 2, o.loot);
  } else if (o.kind === "clinic") {
    for (let i = 0; i < 3; i++) furn("locker", b.x + 1 + i, b.y + 1, 1.6);
    furn("bed", b.x + bw - 3, b.y + 2, 0.6);
    furn("bed", b.x + bw - 3, b.y + 4, 0.6);
    furn("desk", b.x + 2, b.y + bh - 3, 1.4);
    furn("cabinet", b.x + 4, b.y + bh - 3, 1.4);
    furn("sink", b.x + bw - 2, b.y + 1, 0.4);
  } else if (o.kind === "church") {
    for (let i = 0; i < 5; i++) {
      const ty = b.y + 2 + i * 2;
      if (ty > b.y + bh - 2) break;
      furn("pew", b.x + 2, ty, 1);
    }
    furn("table", b.x + bw - 3, b.y + 2, 0.8);
    furn("plant", b.x + 1, b.y + 1, 1);
    furn("crate", b.x + 1, b.y + bh - 2, 0.7);
  }
  unsealBuilding(w, b);
  ensureContainer(w, b, rng);
  return b;
}

/**
 * Final safety pass: if a prop ended up on the tile just outside a door, remove
 * it. A tree in a doorway is invisible in a screenshot and fatal in play.
 */
function openDoorApproaches(w: World): void {
  for (const b of w.buildings) {
    for (const seg of b.walls) {
      const dx = Math.sign(seg.x1 - seg.x0);
      const dy = Math.sign(seg.y1 - seg.y0);
      for (const o of seg.openings) {
        if (o.kind !== "door") continue;
        const tx = seg.x0 + dx * Math.round(o.at);
        const ty = seg.y0 + dy * Math.round(o.at);
        for (const [ax, ay] of [[dx, dy], [-dx, -dy]] as const) {
          const ox = tx + ax;
          const oy = ty + ay;
          const doomed = w.props.filter((p) => {
            const d = PROP_DEFS[p.kind];
            const px = Math.round(p.x / TILE - d.tw / 2);
            const py = Math.round(p.y / TILE - d.th / 2);
            return d.blocks && ox >= px && ox < px + d.tw && oy >= py && oy < py + d.th;
          });
          for (const p of doomed) {
            w.props = w.props.filter((q) => q.id !== p.id);
            const bb = w.buildings.find((c) => c.id === p.b);
            if (bb) bb.props = bb.props.filter((q) => q !== p.id);
          }
        }
      }
    }
  }
}

/**
 * Every building must have something to search. If the interior rejected every
 * container, stamp one just outside the wall (in the yard) rather than leave a
 * house with nothing in it.
 */
function ensureContainer(w: World, b: Building, rng: Rng): void {
  const has = b.props.some((pid) => !!w.props.find((q) => q.id === pid)?.container);
  if (has) return;
  const kinds: PropKind[] = ["crate", "shelf", "cabinet", "barrel"];
  for (let attempt = 0; attempt < 24; attempt++) {
    const kind = kinds[attempt % kinds.length] as PropKind;
    // wall-hugging tiles first, then one tile outside the footprint
    const inward = attempt < 12;
    const side = Math.floor(attempt / 2) % 4;
    let tx = 0;
    let ty = 0;
    if (inward) {
      const inset = 1 + (attempt % 2);
      if (side === 0) { tx = b.x + inset; ty = b.y + 1; }
      else if (side === 1) { tx = b.x + b.w - 1 - inset; ty = b.y + b.h - 2; }
      else if (side === 2) { tx = b.x + 1; ty = b.y + b.h - 1 - inset; }
      else { tx = b.x + b.w - 2; ty = b.y + inset; }
    } else {
      if (side === 0) { tx = b.x + 2; ty = b.y - 1; }
      else if (side === 1) { tx = b.x + 2; ty = b.y + b.h; }
      else if (side === 2) { tx = b.x - 1; ty = b.y + 2; }
      else { tx = b.x + b.w; ty = b.y + 2; }
    }
    if (blockedTile(w, tx, ty)) continue;
    if (openingTileIn(b, tx, ty)) continue;
    if (tileAt(w, tx, ty) === T.Water) continue;
    const p = addProp(w, kind, tx, ty, { b: inward ? b.id : undefined });
    fillContainer(w, p, rng, b.loot);
    if (inward) b.props.push(p.id);
    return;
    }
}

/**
 * A room sealed by its own furniture is unplayable, and the failure is silent
 * (you just cannot walk to the other half of the house). Flood-fill the interior
 * from the front door and drop the interior partition if it is what splits the
 * house; if furniture is the blocker, remove the offending props.
 */
function unsealBuilding(w: World, b: Building): void {
  const inside = (tx: number, ty: number) => tx >= b.x + 1 && ty >= b.y + 1 && tx <= b.x + b.w - 2 && ty <= b.y + b.h - 2;
  const doorTiles: Array<[number, number]> = [];
  for (const seg of b.walls) {
    const dx = Math.sign(seg.x1 - seg.x0);
    const dy = Math.sign(seg.y1 - seg.y0);
    for (const o of seg.openings) {
      if (o.kind !== "door") continue;
      doorTiles.push([seg.x0 + dx * Math.round(o.at), seg.y0 + dy * Math.round(o.at)]);
    }
  }
  if (doorTiles.length === 0) return;

  const flood = () => {
    const seen = new Set<number>();
    const q: number[] = [];
    for (const [tx, ty] of doorTiles) {
      q.push(ty * WORLD_TILES + tx);
      seen.add(ty * WORLD_TILES + tx);
    }
    while (q.length) {
      const i = q.pop() as number;
      const x = i % WORLD_TILES;
      const y = Math.floor(i / WORLD_TILES);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inside(nx, ny)) continue;
        const j = ny * WORLD_TILES + nx;
        if (seen.has(j) || (w.blocked[j] as number) > 0) continue;
        seen.add(j);
        q.push(j);
      }
    }
    return seen;
  };

  let free = 0;
  for (let ty = b.y + 1; ty <= b.y + b.h - 2; ty++)
    for (let tx = b.x + 1; tx <= b.x + b.w - 2; tx++) if (!blockedTile(w, tx, ty)) free++;

  let reach = flood();
  if (typeof process !== "undefined" && process.env.VESTIGE_DEBUG) console.log("unseal", b.name, "free", free, "reach", reach.size);
  if (reach.size >= free - 1) return;

  // try dropping the interior partition first: it is one wall, easy to justify
  for (const seg of b.walls.filter((s) => s.interior)) {
    const dx = Math.sign(seg.x1 - seg.x0);
    const dy = Math.sign(seg.y1 - seg.y0);
    const len = Math.max(Math.abs(seg.x1 - seg.x0), Math.abs(seg.y1 - seg.y0));
    for (let i = 0; i <= len; i++) setBlocked(w, seg.x0 + dx * i, seg.y0 + dy * i, 0);
    b.walls = b.walls.filter((s) => s !== seg);
  }
  reach = flood();
  if (reach.size >= free - 1) return;

  // otherwise a prop is plugging the way: remove interior props not reachable
  // from the door (they are in a sealed pocket anyway, so nothing is lost)
  const removeProps: number[] = [];
  for (const pid of b.props) {
    const p = w.props.find((q) => q.id === pid);
    if (!p) continue;
    const tx = Math.floor(p.x / TILE);
    const ty = Math.floor(p.y / TILE);
    if (reach.has(ty * WORLD_TILES + tx)) continue;
    removeProps.push(pid);
  }
  for (const pid of removeProps) {
    const p = w.props.find((q) => q.id === pid);
    if (!p) continue;
    const d = PROP_DEFS[p.kind];
    for (let yy = 0; yy < d.th; yy++)
      for (let xx = 0; xx < d.tw; xx++) setBlocked(w, Math.floor(p.x / TILE) + xx, Math.floor(p.y / TILE) + yy, 0);
    w.props = w.props.filter((q) => q.id !== pid);
    b.props = b.props.filter((q) => q !== pid);
  }
}

export function generateWorld(seed = 20251210): World {
  const rng = mulberry32(seed);
  const w: World = {
    seed,
    tiles: new Uint8Array(WORLD_TILES * WORLD_TILES),
    mottle: new Uint8Array(WORLD_TILES * WORLD_TILES),
    blocked: new Uint8Array(WORLD_TILES * WORLD_TILES),
    wallTile: new Uint8Array(WORLD_TILES * WORLD_TILES),
    wallOwner: new Int32Array(WORLD_TILES * WORLD_TILES).fill(-1),
    wallSeg: new Int16Array(WORLD_TILES * WORLD_TILES).fill(-1),
    wallOpen: new Int16Array(WORLD_TILES * WORLD_TILES).fill(-1),
    props: [],
    buildings: [],
    lights: [],
    decals: [],
    spawns: [],
    poi: [],
    nextId: 1,
    start: { x: 0, y: 0, building: 0 },
    street: { y0: 78, y1: 81, x0: 24, x1: 136 },
  };

  const cx = Math.floor(WORLD_TILES / 2);
  const cy = Math.floor(WORLD_TILES / 2);

  // Occupancy during generation is a scratch grid that becomes `w.blocked`.
  // Everything below (floors carved, walls laid, props stamped) writes there,
  // and the end of this function rebuilds the real grid from geometry so no
  // stale bit can survive into play.
  genOcc = w.blocked;

  // ── terrain ───────────────────────────────────────────────────────────────
  for (let ty = 0; ty < WORLD_TILES; ty++) {
    for (let tx = 0; tx < WORLD_TILES; tx++) {
      const i = idx(tx, ty);
      const n = fbm(tx * 0.06, ty * 0.06, seed, 4);
      const edge = Math.min(tx, ty, WORLD_TILES - 1 - tx, WORLD_TILES - 1 - ty);
      const wild = clamp(1 - edge / 26, 0, 1);
      let t: number = T.Grass;
      if (n + wild * 0.35 > 0.72) t = T.Wild;
      else if (n < 0.32) t = T.Grass;
      if (wild > 0.55 && n > 0.34) t = T.Wild;
      w.tiles[i] = t;
      // mottle: 0..4 shading variants, precomputed once (see visual-pass notes)
      const m = fbm(tx * 0.22 + 40, ty * 0.22 + 40, seed + 77, 2);
      w.mottle[i] = m < 0.38 ? 0 : m < 0.46 ? 1 : m < 0.56 ? 2 : m < 0.66 ? 3 : 4;
    }
  }

  // pond, north-east
  const px = 128;
  const py = 34;
  for (let ty = py - 16; ty <= py + 16; ty++) {
    for (let tx = px - 20; tx <= px + 20; tx++) {
      if (tx < 0 || ty < 0 || tx >= WORLD_TILES || ty >= WORLD_TILES) continue;
      const d = Math.hypot((tx - px) * 0.9, (ty - py) * 1.25) + (fbm(tx * 0.2, ty * 0.2, seed + 9, 2) - 0.5) * 3.4;
      if (d < 10) setTile(w, tx, ty, T.Water);
      else if (d < 12.2) setTile(w, tx, ty, T.Shore);
    }
  }

  // ── roads ─────────────────────────────────────────────────────────────────
  const mainY = 79;
  const crossX = 78;
  for (let tx = 4; tx < WORLD_TILES - 4; tx++) {
    for (let k = 0; k < 4; k++) {
      setTile(w, tx, mainY + k, T.Road);
      setTile(w, tx, mainY + k, T.Road);
    }
    setTile(w, tx, mainY - 1, T.Sidewalk);
    setTile(w, tx, mainY + 4, T.Sidewalk);
    setTile(w, tx, mainY - 2, T.Grass);
    setTile(w, tx, mainY + 5, T.Grass);
  }
  for (let ty = 4; ty < WORLD_TILES - 4; ty++) {
    for (let k = 0; k < 4; k++) setTile(w, crossX + k, ty, T.Road);
    setTile(w, crossX - 1, ty, T.Sidewalk);
    setTile(w, crossX + 4, ty, T.Sidewalk);
  }
  // a dirt track out of town to the farm
  for (let ty = mainY + 4; ty < 132; ty++) {
    for (let k = 0; k < 3; k++) setTile(w, 30 + k, ty, T.Dirt);
  }
  for (let tx = 30; tx < crossX; tx++) {
    for (let k = 0; k < 3; k++) setTile(w, tx, 128 + k, T.Dirt);
  }

  // ── town buildings ────────────────────────────────────────────────────────
  type Slot = { x: number; y: number; w: number; h: number; door: "n" | "s" | "e" | "w" };
  const northSlots: Slot[] = [
    { x: 34, y: 62, w: 9, h: 7, door: "s" },
    { x: 46, y: 63, w: 7, h: 6, door: "s" },
    { x: 56, y: 61, w: 10, h: 8, door: "s" },
    { x: 70, y: 63, w: 6, h: 6, door: "s" },
    { x: 88, y: 61, w: 8, h: 7, door: "s" },
    { x: 100, y: 62, w: 9, h: 7, door: "s" },
    { x: 112, y: 60, w: 11, h: 9, door: "s" },
  ];
  const southSlots: Slot[] = [
    { x: 34, y: 90, w: 8, h: 7, door: "n" },
    { x: 45, y: 91, w: 9, h: 6, door: "n" },
    { x: 57, y: 90, w: 7, h: 7, door: "n" },
    { x: 68, y: 92, w: 6, h: 6, door: "n" },
    { x: 88, y: 90, w: 9, h: 7, door: "n" },
    { x: 100, y: 91, w: 8, h: 6, door: "n" },
    { x: 111, y: 90, w: 10, h: 8, door: "n" },
  ];
  const names = [
    "Holloway house", "Mercer house", "The Blue Heron", "Ashby house", "Vesper house",
    "Kettle house", "Rookery", "Linden house", "Wren house", "Cross house",
    "Marsh house", "Old Bell house", "Sorrel house", "Grey house",
  ];
  let nameI = 0;
  const nextName = () => names[nameI++ % names.length] as string;

  for (const s of northSlots) {
    const kind: BuildingKind = s.w >= 10 ? (nameI === 2 ? "diner" : "store") : "house";
    const b = placeBuilding(w, rng, {
      x: s.x, y: s.y, w: s.w, h: s.h, kind,
      name: kind === "store" ? "General store" : kind === "diner" ? "The Blue Heron diner" : nextName(),
      door: s.door, loot: kind === "house" ? 1 : 1.35,
      rooms: kind === "house" && s.w >= 9,
    });
    w.poi.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, r: 7, name: b.name });
    if (kind === "house") w.spawns.push({ x: (b.x + b.w / 2) * TILE, y: (b.y + b.h / 2) * TILE });
  }
  for (const s of southSlots) {
    const kind: BuildingKind = s.w >= 9 && (nameI === 4) ? "clinic" : s.w >= 10 ? "warehouse" : "house";
    const b = placeBuilding(w, rng, {
      x: s.x, y: s.y, w: s.w, h: s.h, kind,
      name: kind === "clinic" ? "Marsh clinic" : kind === "warehouse" ? "Lumber yard" : nextName(),
      door: s.door, loot: kind === "house" ? 1 : 1.5,
      rooms: kind === "house" && s.w >= 8,
    });
    w.poi.push({ x: b.x + b.w / 2, y: b.y + b.h / 2, r: 7, name: b.name });
    if (kind === "house") w.spawns.push({ x: (b.x + b.w / 2) * TILE, y: (b.y + b.h / 2) * TILE });
  }

  // church east of the crossroads, set back from the street
  const church = placeBuilding(w, rng, {
    x: 122, y: 92, w: 10, h: 12, kind: "church", name: "Church of the Quiet", door: "n",
    loot: 0.8, ridge: "y", wallH: 58,
  });
  w.poi.push({ x: church.x + church.w / 2, y: church.y + church.h / 2, r: 9, name: "Church of the Quiet" });

  // farm south-west: farmhouse + barn + field
  const farm = placeBuilding(w, rng, {
    x: 20, y: 138, w: 9, h: 7, kind: "house", name: "Sorrel farmhouse", door: "n", loot: 1.2, rooms: true,
  });
  w.poi.push({ x: farm.x + farm.w / 2, y: farm.y + farm.h / 2, r: 10, name: "Sorrel farm" });
  placeBuilding(w, rng, { x: 34, y: 136, w: 8, h: 6, kind: "barn", name: "Barn", door: "w", loot: 1.3 });
  for (let ty = 118; ty < 132; ty++)
    for (let tx = 16; tx < 28; tx++) {
      if (blockedTile(w, tx, ty)) continue;
      setTile(w, tx, ty, T.Crop);
      if ((tx + ty) % 2 === 0 && chance(rng, 0.55)) w.props.push({ id: w.nextId++, kind: "croprow", x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2, rot: 0, v: tx * 7 + ty, hp: 1 });
    }
  // shed at the north-west
  const shed = placeBuilding(w, rng, { x: 24, y: 44, w: 6, h: 5, kind: "shed", name: "Tool shed", door: "e", loot: 1.1 });
  w.poi.push({ x: shed.x + shed.w / 2, y: shed.y + shed.h / 2, r: 6, name: "Tool shed" });

  // starting spot: the farmhouse bed (safe, quiet, far from town)
  for (const b of w.buildings) {
    if (b.name !== "Sorrel farmhouse") continue;
    // pick the free interior tile closest to the centre: furniture is already
    // placed, so this cannot land inside a bed or a wall
    let best = { x: (b.x + b.w / 2) * TILE, y: (b.y + b.h / 2) * TILE, d: Infinity };
    for (let ty = b.y + 1; ty <= b.y + b.h - 2; ty++) {
      for (let tx = b.x + 1; tx <= b.x + b.w - 2; tx++) {
        if (blockedTile(w, tx, ty)) continue;
        const cx = (tx + 0.5) * TILE;
        const cy = (ty + 0.5) * TILE;
        const d = Math.hypot(cx - (b.x + b.w / 2) * TILE, cy - (b.y + b.h / 2) * TILE);
        if (d < best.d) best = { x: cx, y: cy, d };
      }
    }
    w.start = { x: best.x, y: best.y, building: b.id };
    // the house starts stocked: this is the tutorial room
    for (const pid of b.props) {
      const p = w.props.find((q) => q.id === pid);
      if (!p) continue;
      fillContainer(w, p, rng, 1.5);
    }
  }
  // guarantee a usable starting kit in the farmhouse kitchen
  const startB = w.buildings[w.start.building];
  if (startB) {
    const kitchen = w.props.find((p) => p.b === startB.id && p.container && (p.kind === "counter" || p.kind === "cabinet"));
    if (kitchen?.container) {
      addItem(kitchen.container.items, "crowbar", 1);
      addItem(kitchen.container.items, "water", 1);
      addItem(kitchen.container.items, "beans", 2);
      addItem(kitchen.container.items, "bandage", 2);
      addItem(kitchen.container.items, "flashlight", 1);
      addItem(kitchen.container.items, "plank", 3);
      addItem(kitchen.container.items, "nails", 8);
    }
  }

  // ── yards, fences, street furniture ───────────────────────────────────────
  // A doorway must stay walkable: nothing scattered is allowed on a door tile or
  // the tile immediately in front of it. This set is consulted by every
  // random-placement pass below (fences, cars, trees).
  const noProp = doorExclusionSet(w);
  const canScatter = (tx: number, ty: number): boolean => {
    if (tx < 1 || ty < 1 || tx > WORLD_TILES - 2 || ty > WORLD_TILES - 2) return false;
    if (blockedTile(w, tx, ty)) return false;
    if (noProp.has(ty * WORLD_TILES + tx)) return false;
    const t = tileAt(w, tx, ty);
    return t !== T.Road && t !== T.Sidewalk && t !== T.Water && t !== T.Wood && t !== T.Concrete && t !== T.Crop;
  };
  for (const b of w.buildings) {
    // fence the yard, with a gap toward the street
    if (b.kind !== "house" || b.y > 110) continue;
    const pad = 1;
    const fx0 = b.x - pad;
    const fx1 = b.x + b.w - 1 + pad;
    const fy0 = b.y - pad;
    const fy1 = b.y + b.h - 1 + pad;
    for (let tx = fx0; tx <= fx1; tx++) {
      if (!chance(rng, 0.7)) continue;
      if (!canScatter(tx, fy0)) continue;
      if (tx === Math.floor((fx0 + fx1) / 2)) continue; // gate gap
      addProp(w, "fence", tx, fy0, { rot: 0 });
      if (canScatter(tx, fy1) && chance(rng, 0.8)) addProp(w, "fence", tx, fy1, { rot: 0 });
    }
    if (canScatter(fx0 - 1, b.y + b.h - 1)) {
      const box = addProp(w, "postbox", fx0 - 1, b.y + b.h - 1, {});
      if (box.container) fillContainer(w, box, rng, 1);
    }
  }

  // street lamps + cars on the main road
  for (let tx = 30; tx < 132; tx += 13) {
    if (!blockedTile(w, tx, mainY - 1)) addProp(w, "lamp", tx, mainY - 1, {});
  }
  for (let i = 0; i < 9; i++) {
    const tx = 34 + Math.floor(rng() * 96);
    const ty = mainY + (rng() < 0.5 ? 0 : 3);
    if (blockedTile(w, tx, ty) || blockedTile(w, tx + 1, ty)) continue;
    if (noProp.has(ty * WORLD_TILES + tx) || noProp.has(ty * WORLD_TILES + tx + 1)) continue;
    const kind: PropKind = chance(rng, 0.3) ? "truck" : "car";
    const p = addProp(w, kind, tx, ty, { rot: rng() < 0.5 ? 0 : Math.PI });
    if (p.container) fillContainer(w, p, rng, 1.1);
  }
  for (let i = 0; i < 6; i++) {
    const ty = 30 + Math.floor(rng() * 26);
    const tx = crossX + (rng() < 0.5 ? -1 : 4);
    if (blockedTile(w, tx, ty)) continue;
    if (noProp.has(ty * WORLD_TILES + tx)) continue;
    w.props.push({ id: w.nextId++, kind: "bin", x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2, rot: 0, v: i * 13, hp: 40 });
  }

  // trees: forest ring, pond shore, scattered in yards
  for (let i = 0; i < 2600; i++) {
    const tx = randInt(rng, 1, WORLD_TILES - 2);
    const ty = randInt(rng, 1, WORLD_TILES - 2);
    if (!canScatter(tx, ty)) continue;
    const edge = Math.min(tx, ty, WORLD_TILES - 1 - tx, WORLD_TILES - 1 - ty);
    const wild = edge < 30 ? 1 : 0;
    const p = fbm(tx * 0.09, ty * 0.09, seed + 21, 3);
    const nearTown = tx > 26 && tx < 134 && ty > 52 && ty < 104;
    const r = nearTown ? 0.06 : 0.22 + wild * 0.4;
    if (p * 0.6 + rng() * 0.6 < r) {
      const kind: PropKind = p > 0.55 ? "pine" : p > 0.3 ? "oak" : chance(rng, 0.4) ? "bush" : "oak";
      addProp(w, kind, tx, ty, {});
    } else if (chance(rng, 0.05)) addProp(w, chance(rng, 0.5) ? "rock" : "bush", tx, ty, {});
  }
  // graveyard beside the church
  for (let i = 0; i < 14; i++) {
    const tx = 126 + Math.floor(rng() * 6);
    const ty = 106 + Math.floor(rng() * 5);
    if (blockedTile(w, tx, ty)) continue;
    addProp(w, "grave", tx, ty, {});
  }
  // band of corpses / wreckage on the main street: the outbreak happened here
  for (let i = 0; i < 10; i++) {
    const tx = 40 + Math.floor(rng() * 80);
    const ty = mainY + Math.floor(rng() * 4);
    w.decals.push({ x: tx * TILE + rng() * TILE, y: ty * TILE + rng() * TILE, kind: "blood", r: randRange(rng, 14, 34), a: randRange(rng, 0.4, 0.8), rot: rng() * 6.28 });
    if (chance(rng, 0.3)) w.decals.push({ x: tx * TILE + rng() * TILE, y: ty * TILE + rng() * TILE, kind: "rubble", r: randRange(rng, 8, 18), a: 0.6, rot: rng() * 6.28 });
  }

  // ── zombie spawns ─────────────────────────────────────────────────────────
  const spawnAt = (tx: number, ty: number) => {
    if (tx < 1 || ty < 1 || tx > WORLD_TILES - 2 || ty > WORLD_TILES - 2) return;
    if (blockedTile(w, tx, ty) || tileAt(w, tx, ty) === T.Water) return;
    w.spawns.push({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });
  };
  for (let i = 0; i < 80; i++) spawnAt(randInt(rng, 28, 132), randInt(rng, 55, 105));
  for (let i = 0; i < 26; i++) {
    const a = rng() * Math.PI * 2;
    const d = randRange(rng, 20, 60);
    spawnAt(Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d));
  }
  // a small cluster around the church and the clinic: the first dead
  for (let i = 0; i < 6; i++) spawnAt(120 + Math.floor(rng() * 14), 90 + Math.floor(rng() * 10));

  // props and trees were placed after the first spawn pass: drop any point that
  // ended up inside geometry and top the list back up on open ground
  w.spawns = w.spawns.filter((s) => {
    const tx = Math.floor(s.x / TILE);
    const ty = Math.floor(s.y / TILE);
    return !blockedTile(w, tx, ty) && tileAt(w, tx, ty) !== T.Water;
  });
  let guard = 0;
  while (w.spawns.length < 90 && guard++ < 4000) {
    const tx = randInt(rng, 30, 132);
    const ty = randInt(rng, 54, 106);
    if (blockedTile(w, tx, ty) || tileAt(w, tx, ty) === T.Water) continue;
    w.spawns.push({ x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 });
  }

  genOcc = null;
  rebuildBlocked(w);
  openDoorApproaches(w);
  rebuildWallIndex(w);
  return w;
}
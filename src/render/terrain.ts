// Terrain painter. Each 8×8-tile chunk is rendered once into a canvas and
// cached; the main loop only blits the chunks in view. Everything painted here
// is static, which is what keeps per-frame cost flat as the ground gets richer.

import { hash2 } from "../core/rng";
import { TAU } from "../core/util";
import { P, shade } from "./palette";
import { cv, type Ctx2D } from "./art";
import { ISO_K, T, TILE, tileAt, type World } from "../sim/world";

export const CH = 16; // tiles per chunk edge
const S = CH * TILE * ISO_K; // screen extent of one chunk axis

export interface ChunkCanvas {
  c: HTMLCanvasElement;
  /** screen position of the chunk's top-left corner, already offset by pad */
  key: number;
}

/** world px → screen px, orthographic 2:1 */
export function isoX(x: number, y: number): number {
  return (x - y) * ISO_K;
}
export function isoY(x: number, y: number): number {
  return (x + y) * 0.5 * ISO_K;
}
export function screenToWorld(sx: number, sy: number): { x: number; y: number } {
  const u = sx / ISO_K;
  const v = sy / (0.5 * ISO_K);
  return { x: (u + v) / 2, y: (v - u) / 2 };
}

const PAD = 10;

function diamond(x: Ctx2D, px: number, py: number, halfW: number, halfH: number): void {
  x.beginPath();
  x.moveTo(px, py - halfH);
  x.lineTo(px + halfW, py);
  x.lineTo(px, py + halfH);
  x.lineTo(px - halfW, py);
  x.closePath();
}

function grassColour(t: number, mottle: number): string {
  if (t === T.Wild) return [P.grassDark, shade(P.grassDark, 1.07), P.grassDark, shade(P.leafDark, 1.12), shade(P.grassDark, 0.94)][mottle] as string;
  return [shade(P.grass, 0.9), shade(P.grass, 0.97), P.grass, shade(P.grassLight, 0.95), P.grassLight][mottle] as string;
}

const STAMP_W = 2 * TILE * ISO_K; // 64
const STAMP_H = TILE * ISO_K; // 32
const STAMP_VARIANTS = 3;

/**
 * Pre-rendered tile diamonds. Painting 256 tiles of vector detail inside every
 * chunk is what made a chunk rebuild ~12 ms; blitting 256 cached 64×32 stamps
 * makes it well under a millisecond, so a cache miss is harmless.
 */
const STAMPS = new Map<string, HTMLCanvasElement>();

function baseColour(t: number, m: number): string {
  switch (t) {
    case T.Road:
      return m > 3 ? P.roadLight : m < 1 ? P.roadDark : P.road;
    case T.Sidewalk:
      return m > 2 ? shade(P.sidewalk, 1.06) : shade(P.sidewalk, 0.93);
    case T.Dirt:
    case T.Shore:
      return m > 2 ? shade(P.dirt, 1.08) : shade(P.dirt, 0.92);
    case T.Wood:
      return m > 2 ? shade(P.interiorFloor, 1.06) : shade(P.interiorFloor, 0.94);
    case T.Concrete:
      return m > 2 ? shade(P.tileFloor, 1.05) : shade(P.tileFloor, 0.94);
    case T.Gravel:
      return shade(P.gravel, m > 2 ? 1.06 : 0.94);
    case T.Crop:
      return m > 2 ? shade(P.crop, 1.05) : shade(P.crop, 0.9);
    case T.Rubble:
      return shade(P.rubble, m > 2 ? 1.05 : 0.95);
    case T.Wild:
      return [P.grassDark, shade(P.grassDark, 1.07), P.grassDark, shade(P.leafDark, 1.12), shade(P.grassDark, 0.94)][m] as string;
    default:
      return [shade(P.grass, 0.9), shade(P.grass, 0.97), P.grass, shade(P.grassLight, 0.95), P.grassLight][m] as string;
  }
}

/** One tile stamp: the diamond plus its surface detail. */
function stampFor(t: number, mottle: number, variant: number): HTMLCanvasElement {
  const key = `${t}|${mottle}|${variant}`;
  const cached = STAMPS.get(key);
  if (cached) return cached;
  const { c, x } = cv(STAMP_W, STAMP_H);
  const seed = t * 7919 + mottle * 131 + variant * 977;
  const cx = STAMP_W / 2;
  const cy = STAMP_H / 2;
  const hw = STAMP_W / 2;
  const hh = STAMP_H / 2;

  diamond(x, cx, cy, hw, hh);
  if (t === T.Water) {
    const g = x.createLinearGradient(0, 0, STAMP_W, STAMP_H);
    g.addColorStop(0, P.waterDeep);
    g.addColorStop(0.55, P.water);
    g.addColorStop(1, P.waterLight);
    x.fillStyle = g;
    x.fill();
    x.strokeStyle = "rgba(190,225,235,0.10)";
    x.lineWidth = 1;
    for (let i = 0; i < 2; i++) {
      const o = 6 + i * 9;
      x.beginPath();
      x.moveTo(8, 16 + o);
      x.lineTo(30, 18 + o);
      x.stroke();
    }
    STAMPS.set(key, c);
    return c;
  }

  x.fillStyle = baseColour(t, mottle);
  x.fill();

  if (t === T.Road) {
    for (let i = 0; i < 5; i++) {
      const a = hash2(seed, i, 11);
      const b = hash2(seed, i, 23);
      x.fillStyle = a > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.12)";
      x.fillRect(cx + (a - 0.5) * hw * 1.2, cy + (b - 0.5) * hh * 1.2, 2, 1.5);
    }
    if (hash2(seed, 3, 5) > 0.7) {
      x.strokeStyle = "rgba(20,20,22,0.35)";
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(cx - hw * 0.5, cy - 3);
      x.lineTo(cx + 2, cy + 3);
      x.lineTo(cx + hw * 0.5, cy);
      x.stroke();
    }
  } else if (t === T.Sidewalk || t === T.Concrete || t === T.Wood) {
    if (t === T.Wood) {
      x.strokeStyle = "rgba(30,20,14,0.32)";
      x.lineWidth = 1;
      for (let i = -2; i <= 2; i++) {
        x.beginPath();
        x.moveTo(cx - hw + 2, cy + i * 5);
        x.lineTo(cx + hw - 2, cy + i * 5 + 1);
        x.stroke();
      }
    } else {
      x.strokeStyle = "rgba(40,40,38,0.20)";
      x.lineWidth = 1;
      x.beginPath();
      x.moveTo(cx - hw, cy);
      x.lineTo(cx, cy - hh);
      x.moveTo(cx, cy + hh);
      x.lineTo(cx + hw, cy);
      x.stroke();
    }
  } else if (t === T.Dirt || t === T.Shore) {
    for (let i = 0; i < 4; i++) {
      const a = hash2(seed, i, 31);
      const b = hash2(seed, i, 41);
      x.fillStyle = a > 0.5 ? "rgba(255,240,210,0.05)" : "rgba(40,30,20,0.10)";
      x.fillRect(cx + (a - 0.5) * hw, cy + (b - 0.5) * hh, 3, 2);
    }
  } else {
    // grass blades, crop stalks, rubble debris
    const n = t === T.Wild ? 8 : t === T.Crop ? 4 : 5;
    for (let i = 0; i < n; i++) {
      const a = hash2(seed, i, 3);
      const b = hash2(seed, i, 7);
      const cc = hash2(seed, i, 13);
      const gx = cx + (a - 0.5) * hw * 1.4;
      const gy = cy + (b - 0.5) * hh * 1.1;
      if (t === T.Crop) {
        x.strokeStyle = "rgba(150,150,90,0.5)";
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(gx, gy + 2);
        x.lineTo(gx + (cc - 0.5) * 3, gy - 4);
        x.stroke();
      } else if (t === T.Rubble) {
        x.fillStyle = "rgba(120,116,108,0.55)";
        x.fillRect(gx, gy, 2.5, 2);
      } else {
        x.strokeStyle = cc > 0.62 ? "rgba(178,198,138,0.30)" : "rgba(30,45,28,0.30)";
        x.lineWidth = 1;
        x.beginPath();
        x.moveTo(gx, gy);
        x.lineTo(gx + (cc - 0.5) * 3, gy - 2 - cc * 3);
        x.stroke();
      }
    }
    if (t === T.Grass || t === T.Wild) {
      // a few flowers on the meadow, never on the wild grass
      if (t === T.Grass && hash2(seed, 9, 3) > 0.86) {
        x.fillStyle = hash2(seed, 9, 7) > 0.5 ? P.flower : "rgba(226,214,170,0.7)";
        x.fillRect(cx + 4, cy - 2, 2, 2);
      }
    }
  }

  // contact shading on the lower edge so tiles sit against each other
  x.strokeStyle = "rgba(18,24,18,0.10)";
  x.lineWidth = 1;
  x.beginPath();
  x.moveTo(cx - hw + 1, cy);
  x.lineTo(cx, cy + hh - 1);
  x.stroke();

  STAMPS.set(key, c);
  return c;
}

/** Build the canvas for one chunk. */
export function renderChunk(w: World, cx: number, cy: number, time: number): HTMLCanvasElement {
  const W = 2 * S + PAD * 2;
  const H = S + PAD * 2;
  const { c, x } = cv(W, H);
  // ground base so seams between chunks never show through
  x.fillStyle = "#41513a";
  x.fillRect(0, 0, W, H);
  const ox = cx * CH;
  const oy = cy * CH;
  for (let ty = oy; ty < oy + CH; ty++) {
    for (let tx = ox; tx < ox + CH; tx++) {
      const t = tileAt(w, tx, ty);
      const m = (w.mottle[ty * 160 + tx] ?? 2) as number;
      const v = Math.floor(hash2(tx, ty, 3) * STAMP_VARIANTS);
      const stamp = stampFor(t, m, v);
      // local world px → chunk-local screen px, exactly on the diamond grid
      const px = (tx - ox) * TILE;
      const py = (ty - oy) * TILE;
      const sx = isoX(px, py) + PAD + S - STAMP_W / 2;
      const sy = isoY(px, py) + PAD;
      x.drawImage(stamp, Math.round(sx), Math.round(sy));
    }
  }
  void time;
  return c;
}

/**
 * Chunk cache. The cap has to exceed the on-screen working set or the cache
 * thrashes: at 1280×800 the view spans ~25 chunks, and a 20-entry LRU rebuilt
 * terrain every single frame (28 ms/frame of chunk painting). 48 entries is
 * ~28 MB and leaves headroom for the camera overscan.
 */
export class TerrainCache {
  private map = new Map<number, HTMLCanvasElement>();
  private order: number[] = [];
  private readonly limit: number;
  constructor(
    private world: World,
    viewW = 1280,
    viewH = 800,
  ) {
    // One chunk is 2S×S screen px; the view needs a couple of them per axis
    // plus overscan. Deriving the cap from the viewport keeps the working set
    // resident on desktop without spending 60 MB on a phone.
    const perAxisX = Math.ceil(viewW / S) + 3;
    const perAxisY = Math.ceil(viewH / S) + 3;
    this.limit = Math.max(12, Math.min(36, perAxisX * perAxisY));
  }

  keyOf(cx: number, cy: number): number {
    return cy * 64 + cx;
  }

  get(cx: number, cy: number, time: number): HTMLCanvasElement {
    const k = this.keyOf(cx, cy);
    let c = this.map.get(k);
    if (c) return c;
    c = renderChunk(this.world, cx, cy, time);
    this.map.set(k, c);
    this.order.push(k);
    while (this.order.length > this.limit) {
      const old = this.order.shift() as number;
      this.map.delete(old);
    }
    return (this.map.get(k) ?? c) as HTMLCanvasElement;
  }

  /** Screen position of a chunk's canvas top-left, in world-screen coords. */
  chunkOrigin(cx: number, cy: number): { x: number; y: number } {
    const ox = cx * CH * TILE;
    const oy = cy * CH * TILE;
    return { x: isoX(ox, oy) - S - PAD, y: isoY(ox, oy) - PAD };
  }

  clear(): void {
    this.map.clear();
    this.order = [];
  }
}

export const CHUNK_SCREEN_W = 2 * S + PAD * 2;
export const CHUNK_SCREEN_H = S + PAD * 2;
export const CHUNK_S = S;
export const CHUNKS = Math.ceil(160 / CH);
export { TAU };

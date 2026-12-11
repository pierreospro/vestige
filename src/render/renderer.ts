// Scene renderer: ground, structures, walls, roofs, bodies, light and weather.
//
// Everything is drawn in *screen* coordinates computed from the world position
// once (iso()), so the camera is a single offset and the light buffer, the
// sprites and the chunk blits can never disagree about where a thing is.

import { clamp, dist, lerp } from "../core/util";
import { P, gradeAt, rgba, shade, WEATHER_TINT } from "./palette";
import { bloodDecal, cv, drawPlayer, drawZombie, propSprite, shadowFor, type Ctx2D } from "./art";
import { CH, CHUNK_SCREEN_H, CHUNK_SCREEN_W, CHUNKS, isoX, isoY, TerrainCache } from "./terrain";
import { hourOf, nightFactor } from "../sim/needs";
import type { GameState, Structure } from "../sim/state";
import { ITEMS } from "../sim/items";
import { PROP_DEFS, TILE, type Building, type WallSeg, type World } from "../sim/world";

export interface Camera {
  x: number;
  y: number;
  shake: number;
}

export interface RenderView {
  w: number;
  h: number;
  zoom: number;
}

interface Drawable {
  k: number;
  draw: () => void;
}

const WALL_T = 7; // wall thickness in world px
const MAX_CACHED_LIGHTS = 14;

export class Renderer {
  private terrain: TerrainCache;
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: Ctx2D;
  private bloomCanvas: HTMLCanvasElement;
  private bloomCtx: Ctx2D;
  private grain: HTMLCanvasElement | null = null;
  private bloodCache = new Map<number, HTMLCanvasElement>();
  private cam: Camera = { x: 0, y: 0, shake: 0 };
  private ctx!: Ctx2D;
  private wallCols = new Map<number, { face: string; side: string; top: string; band: string }>();
  private vignette: HTMLCanvasElement | null = null;
  private gradeCanvas: HTMLCanvasElement | null = null;
  private gradeKey = "";
  private frameNo = 0;
  private ox = 0;
  private oy = 0;
  private time = 0;

  constructor(
    private world: World,
    private view: RenderView,
  ) {
    this.terrain = new TerrainCache(world, view.w, view.h);
    const lw = Math.max(1, Math.floor(view.w / 3));
    const lh = Math.max(1, Math.floor(view.h / 3));
    const lc = cv(lw, lh);
    this.lightCanvas = lc.c;
    this.lightCtx = lc.x;
    const bc = cv(lw, lh);
    this.bloomCanvas = bc.c;
    this.bloomCtx = bc.x;
    this.grain = makeGrain();
    this.buildVignette(view.w, view.h);
  }

  /** Static-ish full-screen layers painted once: the vignette never changes. */
  private buildVignette(vw: number, vh: number): void {
    const { c, x } = cv(Math.max(1, Math.round(vw)), Math.max(1, Math.round(vh)));
    const vg = x.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.34, vw / 2, vh / 2, Math.max(vw, vh) * 0.76);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(0.62, "rgba(6,8,8,0.10)");
    vg.addColorStop(1, "rgba(4,6,6,0.46)");
    x.fillStyle = vg;
    x.fillRect(0, 0, vw, vh);
    this.vignette = c;
    this.gradeKey = "";
  }

  resize(view: RenderView): void {
    this.view = view;
    this.terrain = new TerrainCache(this.world, view.w, view.h);
    this.buildVignette(view.w, view.h);
    const lw = Math.max(1, Math.floor(view.w / 3));
    const lh = Math.max(1, Math.floor(view.h / 3));
    const lc = cv(lw, lh);
    this.lightCanvas = lc.c;
    this.lightCtx = lc.x;
    const bc = cv(lw, lh);
    this.bloomCanvas = bc.c;
    this.bloomCtx = bc.x;
  }

  /** Screen → world, the exact inverse of the iso projection (used by aiming). */
  screenToWorldPoint(sx: number, sy: number, view: RenderView): { x: number; y: number } {
    const cx = view.w / 2;
    const cy = view.h / 2;
    const px = (sx - cx) / view.zoom + cx;
    const py = (sy - cy) / view.zoom + cy;
    const u = px - this.ox;
    const v = py - this.oy;
    return { x: (u + 2 * v) / 2, y: (2 * v - u) / 2 };
  }

  /** Point the renderer at a new world (new run or a loaded save). */
  setWorld(w: World): void {
    this.world = w;
    this.terrain = new TerrainCache(w, this.view.w, this.view.h);
    this.bloodCache.clear();
  }

  /** Screen position of a world point. */
  sx(wx: number, wy: number): number {
    return isoX(wx, wy) + this.ox;
  }
  sy(wx: number, wy: number): number {
    return isoY(wx, wy) + this.oy;
  }

  render(ctx: Ctx2D, s: GameState, cam: Camera, dt: number): void {
    this.time += dt;
    this.cam = cam;
    this.ctx = ctx;
    this.frameNo++;
    this.powerDay = s.day;
    const { w: vw, h: vh, zoom } = this.view;
    // camera follows the player, clamped so the map diamond never shows void
    const k = isoX(cam.x, cam.y);
    const ky = isoY(cam.x, cam.y);
    this.ox = vw / 2 - k * zoom;
    this.oy = vh / 2 - ky * zoom;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    // sky/void colour behind the map
    ctx.fillStyle = "#1b211c";
    ctx.fillRect(0, 0, vw, vh);
    if (zoom !== 1) {
      ctx.translate(vw / 2, vh / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-vw / 2, -vh / 2);
    }

    const grade = gradeAt(hourOf(s));
    const night = nightFactor(s);
    const weather = WEATHER_TINT[s.weather.kind] ?? WEATHER_TINT.clear!;

    // ── ground
    this.drawGround(ctx, s, vw, vh);
    this.drawDecals(ctx, vw, vh);

    // ── depth-sorted world
    const list: Drawable[] = [];
    this.collectBuildings(list, s);
    this.collectProps(list, s, vw, vh);
    this.collectStructures(list, s);
    this.collectBodies(list, s);
    list.sort((a, b) => a.k - b.k);
    const px = this.sx(s.player.x, s.player.y);
    const py = this.sy(s.player.x, s.player.y);
    for (const d of list) d.draw();


    // ── light and weather
    this.drawLight(ctx, s, vw, vh, grade, night);
    this.drawWeather(ctx, s, vw, vh, dt);
    this.drawGrade(ctx, s, vw, vh, grade, weather, night);
    ctx.restore();
  }

  // ── ground ─────────────────────────────────────────────────────────────────

  private drawGround(ctx: Ctx2D, s: GameState, vw: number, vh: number): void {
    const zoom = this.view.zoom;
    // visible chunk range from the inverse-projected screen corners
    const corners: Array<[number, number]> = [
      [0, 0],
      [vw / zoom, 0],
      [0, vh / zoom],
      [vw / zoom, vh / zoom],
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [cx, cy] of corners) {
      const wx = (cx - this.ox) / zoom;
      const wy = (cy - this.oy) / zoom;
      const x = (wx + wy * 2) / 2;
      const y = (wy * 2 - wx) / 2;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const cs = CH * TILE;
    // Exact bounds: a tile diamond never exceeds its chunk's bbox, so a margin
    // of one whole chunk on every side is pure waste (it doubled the working
    // set and thrashed the cache at 1280x800).
    const c0x = clamp(Math.floor(minX / cs), 0, CHUNKS - 1);
    const c1x = clamp(Math.ceil(maxX / cs), 0, CHUNKS - 1);
    const c0y = clamp(Math.floor(minY / cs), 0, CHUNKS - 1);
    const c1y = clamp(Math.ceil(maxY / cs), 0, CHUNKS - 1);
    // Blit only the part of each chunk that is actually on screen. A full chunk
    // is 532×276 and ~2 screenfuls get drawn per frame; intersecting them with
    // the viewport cut terrain cost from ~20 ms to ~2 ms in software rendering,
    // because every pixel outside the frame was being composited anyway.
    ctx.imageSmoothingEnabled = false;
    for (let cy = c0y; cy <= c1y; cy++) {
      for (let cx = c0x; cx <= c1x; cx++) {
        const img = this.terrain.get(cx, cy, this.time * 0.5);
        const o = this.terrain.chunkOrigin(cx, cy);
        const dx = Math.round(o.x + this.ox);
        const dy = Math.round(o.y + this.oy);
        const sx = Math.max(0, -dx);
        const sy = Math.max(0, -dy);
        const sw = Math.min(img.width - sx, vw - Math.max(0, dx));
        const sh = Math.min(img.height - sy, vh - Math.max(0, dy));
        if (sw <= 0 || sh <= 0) continue;
        ctx.drawImage(img, sx, sy, sw, sh, dx + sx, dy + sy, sw, sh);
      }
    }
    ctx.imageSmoothingEnabled = true;
    void s;
  }

  private drawDecals(ctx: Ctx2D, vw: number, vh: number): void {
    const w = this.world;
    // decals are only drawn when in view; the list is short by construction
    for (const d of w.decals) {
      const x = this.sx(d.x, d.y);
      const y = this.sy(d.x, d.y);
      if (x < -80 || y < -60 || x > vw + 80 || y > vh + 60) continue;
      if (d.kind === "blood") {
        const key = Math.floor(d.r * 7 + d.rot * 3);
        let img = this.bloodCache.get(key);
        if (!img) {
          img = bloodDecal(key);
          this.bloodCache.set(key, img);
        }
        const w2 = img.width;
        const h2 = img.height;
        ctx.globalAlpha = clamp(d.a * 1.6, 0, 1);
        ctx.drawImage(img, x - w2 * (d.r / 14), y - h2 * 0.45 - 2, w2 * (d.r / 14) * 1.3, h2 * (d.r / 14) * 1.3);
        ctx.globalAlpha = 1;
      } else if (d.kind === "rubble") {
        ctx.fillStyle = "rgba(60,58,52,0.5)";
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 + d.rot;
          ctx.fillRect(x + Math.cos(a) * d.r * 0.5, y + Math.sin(a) * d.r * 0.25, 3, 2);
        }
      }
    }
  }

  // ── buildings ──────────────────────────────────────────────────────────────

  private collectBuildings(list: Drawable[], s: GameState): void {
    const p = s.player;
    for (const b of this.world.buildings) {
      // cull: a building is visible if its diamond overlaps the frame
      const cxs = this.sx(b.x * TILE, (b.y + b.h) * TILE);
      const cys = this.sy(b.x * TILE, (b.y + b.h) * TILE);
      if (cxs < -400 || cys < -400 || cxs > this.view.w + 900 || cys > this.view.h + 700) continue;
      const inside = p.inside === b.id;
      const near = Math.hypot((b.x + b.w / 2) * TILE - p.x, (b.y + b.h / 2) * TILE - p.y) < 260;
      const fade = inside ? 0.0 : 1;
      void near;
      // ground shadow under the footprint
      list.push({ k: (b.x + b.y) * TILE - 1000, draw: () => this.drawFootprintShadow(b) });
      for (let si = 0; si < b.walls.length; si++) {
        const seg = b.walls[si] as WallSeg;
        const dx = Math.sign(seg.x1 - seg.x0);
        const dy = Math.sign(seg.y1 - seg.y0);
        const len = Math.max(Math.abs(seg.x1 - seg.x0), Math.abs(seg.y1 - seg.y0));
        for (let i = 0; i <= len; i++) {
          const tx = seg.x0 + dx * i;
          const ty = seg.y0 + dy * i;
          const key = (tx + ty + 0.5) * TILE;
          // near walls (south/east of the footprint) are cut low when inside
          const isNear = dy > 0 ? true : dy === 0 && dx < 0 ? true : false;
          const lowWall = inside && isNear;
          const opening = seg.openings.find((o) => Math.round(o.at) === i);
          list.push({
            k: key,
            draw: () => this.drawWallTile(b, tx, ty, dx !== 0, opening, lowWall, fade),
          });
        }
      }
      if (!inside) {
        list.push({ k: (b.x + b.w - 1 + b.y + b.h - 1 + 1) * TILE, draw: () => this.drawRoof(b) });
      }
    }
  }

  private drawFootprintShadow(b: Building): void {
    const x0 = b.x * TILE;
    const y0 = b.y * TILE;
    const x1 = (b.x + b.w) * TILE;
    const y1 = (b.y + b.h) * TILE;
    const pts: Array<[number, number]> = [
      [this.sx(x0, y0) + 14, this.sy(x0, y0) + 9],
      [this.sx(x1, y0) + 14, this.sy(x1, y0) + 9],
      [this.sx(x1, y1) + 14, this.sy(x1, y1) + 9],
      [this.sx(x0, y1) + 14, this.sy(x0, y1) + 9],
    ];
    ctxPath(this.ctx, pts, "rgba(10,12,10,0.22)");
  }

  /** Flat per-building palette: gradient objects per wall tile cost more than the wall. */
  private wallColsFor(b: Building): { face: string; side: string; top: string; band: string } {
    let c = this.wallCols.get(b.id);
    if (!c) {
      const base =
        b.kind === "barn" || b.kind === "store" || b.kind === "warehouse"
          ? P.brick
          : b.kind === "clinic" || b.kind === "church"
            ? P.plaster
            : b.kind === "shed"
              ? P.wood
              : P.siding;
      c = { face: base, side: shade(base, 0.80), top: shade(base, 1.15), band: "rgba(10,12,10,0.15)" };
      this.wallCols.set(b.id, c);
    }
    return c;
  }

  private drawWallTile(
    b: Building,
    tx: number,
    ty: number,
    alongX: boolean,
    opening: { kind: string; barricade: number; curtain: boolean } | undefined,
    low: boolean,
    fade: number,
  ): void {
    const ctx = this.ctx;
    const H = low ? 13 : b.wallH;
    const cols = this.wallColsFor(b);
    const vw = this.view.w;
    const vh = this.view.h;
    void fade;

    let s0x: number;
    let s0y: number;
    let s1x: number;
    let s1y: number;
    if (alongX) {
      const wy = (ty + 0.5) * TILE;
      s0x = this.sx(tx * TILE, wy);
      s0y = this.sy(tx * TILE, wy);
      s1x = this.sx((tx + 1) * TILE, wy);
      s1y = this.sy((tx + 1) * TILE, wy);
    } else {
      const wx = (tx + 0.5) * TILE;
      s0x = this.sx(wx, ty * TILE);
      s0y = this.sy(wx, ty * TILE);
      s1x = this.sx(wx, (ty + 1) * TILE);
      s1y = this.sy(wx, (ty + 1) * TILE);
    }
    // off-screen tiles cost nothing
    if (Math.max(s0x, s1x) < -40 || Math.min(s0x, s1x) > vw + 40) return;
    if (Math.min(s0y, s1y) - H > vh + 20 || Math.max(s0y, s1y) < -20) return;

    const face = alongX ? cols.face : cols.side;
    ctx.beginPath();
    ctx.moveTo(s0x, s0y);
    ctx.lineTo(s1x, s1y);
    ctx.lineTo(s1x, s1y - H);
    ctx.lineTo(s0x, s0y - H);
    ctx.closePath();
    ctx.fillStyle = face;
    ctx.fill();

    // contact shade at the foot of the wall: a flat quad, not a gradient
    ctx.beginPath();
    ctx.moveTo(s0x, s0y);
    ctx.lineTo(s1x, s1y);
    ctx.lineTo(s1x, s1y - 8);
    ctx.lineTo(s0x, s0y - 8);
    ctx.closePath();
    ctx.fillStyle = cols.band;
    ctx.fill();

    if (!low) {
      ctx.strokeStyle = "rgba(20,22,20,0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let sy = 8; sy < H - 4; sy += 8) {
        ctx.moveTo(s0x, s0y - sy);
        ctx.lineTo(s1x, s1y - sy);
      }
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(s0x, s0y - H);
    ctx.lineTo(s1x, s1y - H);
    ctx.lineTo(s1x, s1y - H - 3);
    ctx.lineTo(s0x, s0y - H - 3);
    ctx.closePath();
    ctx.fillStyle = cols.top;
    ctx.fill();

    if (opening && !low) this.drawOpening(ctx, s0x, s0y, s1x, s1y, H, opening, b, alongX);
  }

  private drawOpening(
    ctx: Ctx2D,
    s0x: number,
    s0y: number,
    s1x: number,
    s1y: number,
    H: number,
    o: { kind: string; barricade: number; curtain: boolean },
    b: Building,
    alongX: boolean,
  ): void {
    const lit = this.litAt(b.id);
    const wNow = 1;
    const t0 = 0.16;
    const t1 = 0.84;
    const ax = lerp(s0x, s1x, t0);
    const ay = lerp(s0y, s1y, t0);
    const bx = lerp(s0x, s1x, t1);
    const by = lerp(s0y, s1y, t1);
    const h = alongX ? H : H;
    if (o.kind === "window") {
      const y0 = ay - h * 0.78;
      const y1 = ay - h * 0.34;
      const yb0 = by - h * 0.78;
      const yb1 = by - h * 0.34;
      ctx.beginPath();
      ctx.moveTo(ax, y0);
      ctx.lineTo(bx, yb0);
      ctx.lineTo(bx, yb1);
      ctx.lineTo(ax, y1);
      ctx.closePath();
      const g = ctx.createLinearGradient(ax, y0, ax, y1);
      if (o.barricade > 0) {
        g.addColorStop(0, shade(P.plank, 1.05));
        g.addColorStop(1, shade(P.plank, 0.72));
      } else if (lit) {
        g.addColorStop(0, "#f0cf92");
        g.addColorStop(1, "#c79a5c");
      } else {
        g.addColorStop(0, "rgba(60,82,92,0.85)");
        g.addColorStop(1, "rgba(30,44,52,0.9)");
      }
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = "rgba(24,26,24,0.55)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      // mullions
      ctx.strokeStyle = "rgba(24,26,24,0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo((ax + bx) / 2, (y0 + yb0) / 2);
      ctx.lineTo((ax + bx) / 2, (y1 + yb1) / 2);
      ctx.moveTo(ax + (bx - ax) * 0.02, (y0 + y1) / 2);
      ctx.lineTo(bx - (bx - ax) * 0.02, (yb0 + yb1) / 2);
      ctx.stroke();
      if (o.barricade > 0) this.drawBoards(ctx, ax, ay, bx, by, h, o.barricade, 0.34, 0.8);
    } else {
      // doorway: a dark recess with a frame
      const y0 = ay - h * 0.9;
      const y1 = ay;
      const yb0 = by - h * 0.9;
      const yb1 = by;
      ctx.beginPath();
      ctx.moveTo(ax, y1);
      ctx.lineTo(bx, yb1);
      ctx.lineTo(bx, yb0);
      ctx.lineTo(ax, y0);
      ctx.closePath();
      const g = ctx.createLinearGradient(ax, y0, ax, y1);
      g.addColorStop(0, "rgba(14,14,12,0.92)");
      g.addColorStop(1, "rgba(28,24,18,0.85)");
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = shade(P.doorWood, 0.8);
      ctx.lineWidth = 2;
      ctx.stroke();
      if (o.barricade > 0) this.drawBoards(ctx, ax, ay, bx, by, h, o.barricade, 0.06, 0.95);
    }
  }

  private drawBoards(ctx: Ctx2D, ax: number, ay: number, bx: number, by: number, H: number, n: number, y0f: number, y1f: number): void {
    for (let i = 0; i < Math.min(4, n); i++) {
      const f = y0f + ((y1f - y0f) * (i + 0.5)) / 4;
      const yOff = -H * f;
      const jitter = (i % 2 === 0 ? 1 : -1) * 2;
      ctx.beginPath();
      ctx.moveTo(ax - 1, ay + yOff);
      ctx.lineTo(bx + 1, by + yOff + jitter);
      ctx.lineTo(bx + 1, by + yOff + jitter - 5);
      ctx.lineTo(ax - 1, ay + yOff - 5);
      ctx.closePath();
      const g = ctx.createLinearGradient(ax, ay + yOff - 5, ax, ay + yOff);
      g.addColorStop(0, shade(P.plank, 1.2));
      g.addColorStop(1, shade(P.plank, 0.7));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = "rgba(30,20,12,0.4)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  private litAt(id: number): boolean {
    const b = this.world.buildings.find((q) => q.id === id);
    return !!b?.lit;
  }

  private drawRoof(b: Building): void {
    const ctx = this.ctx;
    const x0 = b.x * TILE;
    const y0 = b.y * TILE;
    const x1 = (b.x + b.w) * TILE;
    const y1 = (b.y + b.h) * TILE;
    const H = b.wallH;
    const over = 3;
    ctx.save();
    if (b.roof === "flat") {
      const pts: Array<[number, number]> = [
        [this.sx(x0 - over, y0 - over), this.sy(x0 - over, y0 - over) - H],
        [this.sx(x1 + over, y0 - over), this.sy(x1 + over, y0 - over) - H],
        [this.sx(x1 + over, y1 + over), this.sy(x1 + over, y1 + over) - H],
        [this.sx(x0 - over, y1 + over), this.sy(x0 - over, y1 + over) - H],
      ];
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      const g = ctx.createLinearGradient(pts[0]![0], pts[0]![1], pts[2]![0], pts[2]![1]);
      g.addColorStop(0, shade(P.roof, 1.15));
      g.addColorStop(1, shade(P.roofDark, 0.95));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = "rgba(18,18,18,0.35)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // tar seams + a vent
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.beginPath();
      for (let i = 1; i < 4; i++) {
        const f = i / 4;
        ctx.moveTo(lerp(pts[0]![0], pts[1]![0], f), lerp(pts[0]![1], pts[1]![1], f));
        ctx.lineTo(lerp(pts[3]![0], pts[2]![0], f), lerp(pts[3]![1], pts[2]![1], f));
      }
      ctx.stroke();
    } else {
      // gable: two slopes and two end triangles
      const alongX = b.ridge === "x";
      const ridgeH = H + 26;
      const midx = (x0 + x1) / 2;
      const midy = (y0 + y1) / 2;
      const A: [number, number] = [x0 - over, y0 - over];
      const B: [number, number] = [x1 + over, y0 - over];
      const C: [number, number] = [x1 + over, y1 + over];
      const D: [number, number] = [x0 - over, y1 + over];
      const R0: [number, number] = alongX ? [x0 - over, midy] : [midx, y0 - over];
      const R1: [number, number] = alongX ? [x1 + over, midy] : [midx, y1 + over];
      const P3 = (p: [number, number], lift: number): [number, number] => [this.sx(p[0], p[1]), this.sy(p[0], p[1]) - lift];
      const a = P3(A, H);
      const bb = P3(B, H);
      const c = P3(C, H);
      const d = P3(D, H);
      const r0 = P3(R0, ridgeH);
      const r1 = P3(R1, ridgeH);
      const quad = (p1: [number, number], p2: [number, number], p3: [number, number], p4: [number, number], c1: string, c2: string) => {
        ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.lineTo(p3[0], p3[1]);
        ctx.lineTo(p4[0], p4[1]);
        ctx.closePath();
        const g = ctx.createLinearGradient(p1[0], p1[1], p3[0], p3[1]);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = "rgba(16,16,16,0.32)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
      };
      if (alongX) {
        // far slope (north), then near slope (south), then the visible gable ends
        quad(a, bb, r1, r0, shade(P.roof, 0.86), shade(P.roofDark, 1.0));
        quad(d, c, r1, r0, shade(P.roofLight, 0.98), shade(P.roof, 0.8));
        // east gable end (visible from the camera)
        ctx.beginPath();
        ctx.moveTo(bb[0], bb[1]);
        ctx.lineTo(c[0], c[1]);
        ctx.lineTo(r1[0], r1[1]);
        ctx.closePath();
        ctx.fillStyle = shade(P.plaster, 0.78);
        ctx.fill();
        ctx.strokeStyle = "rgba(16,16,16,0.3)";
        ctx.stroke();
      } else {
        quad(a, d, r1, r0, shade(P.roof, 0.85), shade(P.roofDark, 0.98));
        quad(bb, c, r1, r0, shade(P.roofLight, 0.96), shade(P.roof, 0.82));
        ctx.beginPath();
        ctx.moveTo(d[0], d[1]);
        ctx.lineTo(c[0], c[1]);
        ctx.lineTo(r1[0], r1[1]);
        ctx.closePath();
        ctx.fillStyle = shade(P.plaster, 0.74);
        ctx.fill();
      }
      // ridge highlight
      ctx.strokeStyle = "rgba(240,230,205,0.20)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(r0[0], r0[1]);
      ctx.lineTo(r1[0], r1[1]);
      ctx.stroke();
      // shingle ticks so the slope is not a flat gradient
      ctx.strokeStyle = "rgba(20,20,20,0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 5; i++) {
        const f = i / 5;
        const top = alongX
          ? ([lerp(r0[0], r1[0], 0), lerp(r0[1], r1[1], 0)] as [number, number])
          : ([lerp(r0[0], r1[0], 0), lerp(r0[1], r1[1], 0)] as [number, number]);
        void top;
        if (alongX) {
          const e1: [number, number] = [lerp(d[0], c[0], f), lerp(d[1], c[1], f)];
          const e2: [number, number] = [lerp(r0[0], r1[0], f), lerp(r0[1], r1[1], f)];
          ctx.moveTo(e1[0], e1[1]);
          ctx.lineTo(e2[0], e2[1]);
        }
      }
      ctx.stroke();
      // chimney on some houses
      if ((b.id & 3) === 1 && alongX) {
        const cx = this.sx((x0 + x1) / 2 + 18, y0 + TILE * 0.8);
        const cy = this.sy((x0 + x1) / 2 + 18, y0 + TILE * 0.8) - ridgeH;
        ctx.fillStyle = "#5a4a40";
        ctx.fillRect(cx - 5, cy - 20, 10, 22);
        ctx.fillStyle = "#6e5a4c";
        ctx.fillRect(cx - 7, cy - 23, 14, 4);
      }
    }
    ctx.restore();
  }

  // ── props, structures, bodies ──────────────────────────────────────────────

  private collectProps(list: Drawable[], s: GameState, vw: number, vh: number): void {
    const p = s.player;
    for (const prop of this.world.props) {
      const d = PROP_DEFS[prop.kind];
      if (!d) continue;
      const ax = prop.x + (d.tw * TILE) / 2;
      const ay = prop.y + (d.th * TILE) / 2;
      const x = this.sx(ax, ay);
      const y = this.sy(ax, ay);
      if (x < -140 || y < -220 || x > vw + 140 || y > vh + 120) continue;
      const img = propSprite(prop.kind, Math.floor(prop.v) % 3);
      const wHalf = img.width / 2;
      const hFull = img.height;
      const k = prop.x + prop.y + (d.tw + d.th) * TILE * 0.5;
      const hippie = prop.kind === "rug" || prop.kind === "croprow";
      list.push({
        k: hippie ? (prop.x + prop.y) * 0.5 : k,
        draw: () => {
          const ctx = this.ctx;
          if (!hippie) {
            const sh = shadowFor(wHalf * 1.7);
            ctx.globalAlpha = 0.5;
            ctx.drawImage(sh, x - sh.width / 2, y - sh.height + 2);
            ctx.globalAlpha = 1;
          }
          // sway: trees lean a couple of pixels with the wind
          const sway = prop.kind === "oak" || prop.kind === "pine" || prop.kind === "bush" ? Math.sin(this.time * 0.8 + prop.id) * 1.6 : 0;
          ctx.drawImage(img, x - wHalf + sway, y - hFull + 2, wHalf * 2, hFull);
          // a hovered prop glints so the interact prompt has a source
          if (dist(prop.x, prop.y, p.x, p.y) < TILE * 1.2 && prop.container && !prop.container.searched) {
            ctx.globalAlpha = 0.5 + Math.sin(this.time * 3) * 0.15;
            ctx.fillStyle = P.accent;
            ctx.beginPath();
            ctx.arc(x, y - hFull * 0.9, 2.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
          }
        },
      });
    }
  }

  private collectStructures(list: Drawable[], s: GameState): void {
    for (const st of s.structures) {
      const x = this.sx(st.x, st.y);
      const y = this.sy(st.x, st.y);
      list.push({
        k: st.x + st.y,
        draw: () => this.drawStructure(st, x, y),
      });
    }
  }

  private drawStructure(st: Structure, x: number, y: number): void {
    const ctx = this.ctx;
    const sh = shadowFor(34);
    ctx.globalAlpha = 0.45;
    ctx.drawImage(sh, x - sh.width / 2, y - sh.height + 2);
    ctx.globalAlpha = 1;
    if (st.kind === "campfire") {
      // stones
      ctx.fillStyle = "#5a5751";
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.ellipse(x + Math.cos(a) * 12, y + Math.sin(a) * 6 - 1, 3.4, 2.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // logs
      ctx.strokeStyle = "#4a3524";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 7, y - 1);
      ctx.lineTo(x + 7, y - 4);
      ctx.moveTo(x - 6, y - 4);
      ctx.lineTo(x + 7, y - 1);
      ctx.stroke();
      if (st.lit) {
        const f = 0.7 + Math.sin(this.time * 9 + st.id) * 0.3;
        const g = ctx.createRadialGradient(x, y - 10, 2, x, y - 10, 26 * f);
        g.addColorStop(0, "rgba(255,240,190,0.95)");
        g.addColorStop(0.4, "rgba(255,150,60,0.65)");
        g.addColorStop(1, "rgba(200,60,20,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x, y - 30 * f);
        ctx.quadraticCurveTo(x + 9, y - 14, x + 5, y - 4);
        ctx.quadraticCurveTo(x, y - 8, x - 5, y - 4);
        ctx.quadraticCurveTo(x - 9, y - 14, x, y - 30 * f);
        ctx.fill();
        // embers
        ctx.fillStyle = "rgba(255,190,120,0.8)";
        for (let i = 0; i < 3; i++) {
          const t = (this.time * 0.6 + i * 0.37) % 1;
          ctx.globalAlpha = 1 - t;
          ctx.fillRect(x + Math.sin(t * 8 + i) * 6, y - 12 - t * 26, 1.6, 1.6);
        }
        ctx.globalAlpha = 1;
      }
    } else if (st.kind === "collector") {
      // a barrel with a sheet funnel
      ctx.fillStyle = "#4e5a52";
      ctx.beginPath();
      ctx.roundRect(x - 9, y - 22, 18, 22, 3);
      ctx.fill();
      ctx.fillStyle = "#8f8a7a";
      ctx.beginPath();
      ctx.moveTo(x - 14, y - 24);
      ctx.lineTo(x + 14, y - 24);
      ctx.lineTo(x + 5, y - 34);
      ctx.lineTo(x - 5, y - 34);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(110,150,170,0.8)";
      ctx.fillRect(x - 6, y - 34, 12, 3);
      const fill = st.water;
      ctx.fillStyle = "rgba(90,150,170,0.75)";
      ctx.fillRect(x - 8, y - 6 - fill * 14, 16, fill * 14);
    } else if (st.kind === "cot") {
      ctx.fillStyle = "#8f9cae";
      ctx.beginPath();
      ctx.roundRect(x - 16, y - 14, 32, 14, 4);
      ctx.fill();
      ctx.fillStyle = "#d8d2c2";
      ctx.beginPath();
      ctx.roundRect(x - 14, y - 18, 12, 8, 3);
      ctx.fill();
    } else if (st.kind === "stash") {
      const img = propSprite("crate", 1);
      ctx.drawImage(img, x - img.width / 2, y - img.height + 2);
      ctx.fillStyle = "rgba(230,220,190,0.25)";
      ctx.fillRect(x - 6, y - 14, 12, 2);
    } else if (st.kind === "spikes") {
      ctx.strokeStyle = "#8a7454";
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const sx = x - 12 + i * 8;
        ctx.beginPath();
        ctx.moveTo(sx, y);
        ctx.lineTo(sx + 3, y - 16);
        ctx.stroke();
        ctx.fillStyle = "rgba(150,150,140,0.6)";
        ctx.fillRect(sx + 2, y - 17, 2, 2);
      }
    } else if (st.kind === "wall") {
      ctx.fillStyle = shade(P.plank, 0.9);
      ctx.fillRect(x - 16, y - 34, 32, 34);
      ctx.strokeStyle = "rgba(30,20,12,0.5)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 5; i++) {
        ctx.beginPath();
        ctx.moveTo(x - 16, y - 34 + i * 7);
        ctx.lineTo(x + 16, y - 34 + i * 7);
        ctx.stroke();
      }
    }
  }

  private collectBodies(list: Drawable[], s: GameState): void {
    const p = s.player;
    for (const z of s.zombies) {
      const x = this.sx(z.x, z.y);
      const y = this.sy(z.x, z.y);
      if (x < -80 || y < -80 || x > this.view.w + 80 || y > this.view.h + 80) continue;
      const speed = Math.hypot(z.vx, z.vy);
      const phase = s.playtime * (z.state === "chase" ? 5.2 : 2.2) + z.id;
      const dead = z.state === "dead";
      const flip = Math.cos(z.dir) < 0;
      list.push({
        k: z.x + z.y + (dead ? -20 : 0),
        draw: () => {
          const ctx = this.ctx;
          const sh = shadowFor(28);
          ctx.globalAlpha = dead ? 0.3 : 0.52;
          ctx.drawImage(sh, x - sh.width / 2, y - sh.height + 2);
          ctx.globalAlpha = 1;
          if (z.flash > 0) {
            ctx.save();
            ctx.globalAlpha = z.flash * 0.6;
            ctx.fillStyle = "#fff2d0";
          }
          drawZombie(ctx, x, y, {
            phase: speed > 2 ? phase : phase * 0.35,
            dir: z.dir,
            dead,
            gore: z.gore,
            variant: z.variant,
            flip,
          });
          if (z.flash > 0) ctx.restore();
          // crippled bodies crawl: mark them with a low blood smear
          if (z.crippled > 0 && !dead) {
            ctx.fillStyle = "rgba(70,20,20,0.35)";
            ctx.beginPath();
            ctx.ellipse(x, y - 2, 10, 4, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        },
      });
    }
    const px = this.sx(p.x, p.y);
    const py = this.sy(p.x, p.y);
    const hand = p.handId;
    list.push({
      k: p.x + p.y,
      draw: () => {
        const ctx = this.ctx;
        const sh = shadowFor(30);
        ctx.globalAlpha = 0.55;
        ctx.drawImage(sh, px - sh.width / 2, py - sh.height + 2);
        ctx.globalAlpha = 1;
        const speed = Math.hypot(p.vx, p.vy);
        drawPlayer(ctx, px, py, {
          phase: s.playtime * (speed > 120 ? 11 : speed > 5 ? 7 : 0) + p.x * 0.02,
          swing: p.swing,
          dir: p.dir,
          flip: Math.cos(p.dir) < 0,
          dead: p.dead,
          sneaking: p.sneaking,
          holding: hand,
        });
        // flashlight cone is drawn by the light pass; here only the lamp body
        if (p.lightId) {
          const st = p.inv.find((i) => i.id === p.lightId);
          const ch = st?.charge ?? 1;
          ctx.fillStyle = `rgba(255,235,170,${0.45 + ch * 0.5})`;
          ctx.beginPath();
          ctx.arc(px + Math.cos(p.dir) * 10, py - 32, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      },
    });
  }

  // ── overlays that sit on the world but above the ground ────────────────────

  // ── light ──────────────────────────────────────────────────────────────────

  private drawLight(ctx: Ctx2D, s: GameState, vw: number, vh: number, grade: ReturnType<typeof gradeAt>, night: number): void {
    const lw = this.lightCanvas.width;
    const lh = this.lightCanvas.height;
    const lx = this.lightCtx;
    const sc = 1 / 3;
    lx.setTransform(1, 0, 0, 1, 0, 0);
    lx.clearRect(0, 0, lw, lh);
    const darkness = clamp(grade.night + (s.weather.kind === "storm" ? 0.1 : 0) + (s.weather.kind === "overcast" ? 0.03 : 0), 0, 0.82);
    if (darkness <= 0.01) return;
    lx.fillStyle = rgba(grade.nightTint, darkness);
    lx.fillRect(0, 0, lw, lh);
    lx.globalCompositeOperation = "destination-out";

    const punch = (sx: number, sy: number, r: number, strength = 1, inner = 0.15) => {
      const x = sx * sc;
      const y = sy * sc;
      const rad = Math.max(2, r * sc);
      const g = lx.createRadialGradient(x, y, rad * inner, x, y, rad);
      g.addColorStop(0, `rgba(0,0,0,${0.95 * strength})`);
      g.addColorStop(0.55, `rgba(0,0,0,${0.55 * strength})`);
      g.addColorStop(1, "rgba(0,0,0,0)");
      lx.fillStyle = g;
      lx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    };

    // street lamps and fires: lights that live in the world
    for (const l of this.world.lights) {
      if (!l.on) continue;
      if (!this.lampPowered(l)) continue;
      const x = this.sx(l.x, l.y);
      const y = this.sy(l.x, l.y) - 24;
      if (x < -200 || y < -200 || x > vw + 200 || y > vh + 200) continue;
      const flick = 1 + Math.sin(this.time * 7 + l.x) * l.flicker * 0.12;
      punch(x, y, l.r * TILE * 1.05 * flick, l.i);
    }
    // the survivor's lamp: a cone, not a bulb
    const p = s.player;
    if (p.lightId) {
      const st = p.inv.find((i) => i.id === p.lightId);
      const def = ITEMS[p.lightId];
      const charge = st?.charge ?? 1;
      const r = (def?.light?.radius ?? 8) * TILE * (0.45 + charge * 0.55);
      const cx = this.sx(p.x, p.y);
      const cy = this.sy(p.x, p.y) - 30;
      const dirX = Math.cos(p.dir);
      const dirY = Math.sin(p.dir) * 0.5;
      const ang = Math.atan2(dirY, dirX);
      const cone = def?.light?.cone ?? 0.5;
      // cone body
      lx.save();
      lx.beginPath();
      lx.moveTo(cx * sc, cy * sc);
      lx.arc(cx * sc, cy * sc, r * sc, ang - cone, ang + cone);
      lx.closePath();
      lx.clip();
      const g = lx.createRadialGradient(cx * sc, cy * sc, 2, cx * sc, cy * sc, r * sc);
      g.addColorStop(0, "rgba(0,0,0,0.95)");
      g.addColorStop(0.6, "rgba(0,0,0,0.6)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      lx.fillStyle = g;
      lx.fillRect(0, 0, lw, lh);
      lx.restore();
      // a little spill around the body
      punch(cx, cy + 20, 60, 0.5, 0.2);
    }
    lx.globalCompositeOperation = "source-over";

    // composite the darkness
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const zoom = this.view.zoom;
    if (zoom !== 1) {
      ctx.translate(vw / 2, vh / 2);
      ctx.scale(zoom, zoom);
      ctx.translate(-vw / 2, -vh / 2);
    }
    ctx.drawImage(this.lightCanvas, 0, 0, vw, vh);

    // warm additive bloom, only when there is real darkness to lift
    if (darkness < 0.12) {
      ctx.restore();
      return;
    }
    const bc = this.bloomCtx;
    bc.setTransform(1, 0, 0, 1, 0, 0);
    bc.clearRect(0, 0, lw, lh);
    for (const l of this.world.lights) {
      if (!l.on || !this.lampPowered(l)) continue;
      const x = this.sx(l.x, l.y) * sc;
      const y = (this.sy(l.x, l.y) - 24) * sc;
      const rad = l.r * TILE * 0.75 * sc;
      const g = bc.createRadialGradient(x, y, 1, x, y, rad);
      g.addColorStop(0, l.color);
      g.addColorStop(1, "rgba(0,0,0,0)");
      bc.globalAlpha = 0.5;
      bc.fillStyle = g;
      bc.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    if (p.lightId) {
      const cx = this.sx(p.x, p.y) * sc;
      const cy = (this.sy(p.x, p.y) - 30) * sc;
      const g = bc.createRadialGradient(cx, cy, 2, cx, cy, 70 * sc);
      g.addColorStop(0, "rgba(255,225,160,0.8)");
      g.addColorStop(1, "rgba(255,200,120,0)");
      bc.fillStyle = g;
      bc.globalAlpha = 0.4;
      bc.fillRect(cx - 70 * sc, cy - 70 * sc, 140 * sc, 140 * sc);
    }
    bc.globalAlpha = 1;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(this.bloomCanvas, 0, 0, vw, vh);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.restore();
    void night;
  }

  /** The grid fails on day four. Street lamps die with it; fires never do. */
  private lampPowered(l: { color: string }): boolean {
    if (l.color === "#ffab5e" || l.color === "#ffd7a0") {
      if (this.powerDay <= 4) return true;
      return l.color === "#ffab5e"; // campfires keep burning, street lights do not
    }
    return true;
  }
  private powerDay = 1;

  // ── weather + grade ────────────────────────────────────────────────────────

  private drawWeather(ctx: Ctx2D, s: GameState, vw: number, vh: number, dt: number): void {
    const kind = s.weather.kind;
    if (kind === "fog" || (kind === "rain" && s.weather.intensity > 0.6)) {
      const a = kind === "fog" ? 0.16 : 0.07;
      const g = ctx.createLinearGradient(0, 0, 0, vh);
      g.addColorStop(0, `rgba(196,206,208,${a})`);
      g.addColorStop(0.55, `rgba(186,196,198,${a * 0.5})`);
      g.addColorStop(1, `rgba(170,182,184,0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, vw, vh);
    }
    if (kind === "rain" || kind === "storm") {
      const n = kind === "storm" ? 150 : 80;
      const inten = s.weather.intensity;
      ctx.strokeStyle = `rgba(190,206,214,${0.13 + inten * 0.16})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const seed = i * 97.13;
        const x = ((seed * 13.7 + this.time * 260) % (vw + 200)) - 100;
        const y = ((seed * 31.3 + this.time * 620) % (vh + 120)) - 60;
        ctx.moveTo(x, y);
        ctx.lineTo(x - 5, y + 14 + inten * 8);
      }
      ctx.stroke();
    }
    // drifting motes: dust by day, embers by a fire
    ctx.fillStyle = "rgba(230,220,190,0.10)";
    for (let i = 0; i < 26; i++) {
      const t = this.time * 0.12 + i * 0.7;
      const x = ((i * 137.5 + Math.sin(t) * 60 + this.time * 8) % (vw + 80)) - 40;
      const y = ((i * 91.7 + Math.cos(t * 1.3) * 40 + this.time * 5) % (vh + 80)) - 40;
      ctx.fillRect(x, y, 1.6, 1.6);
    }
    void dt;
  }

  private drawGrade(
    ctx: Ctx2D,
    s: GameState,
    vw: number,
    vh: number,
    grade: ReturnType<typeof gradeAt>,
    weather: { wash: string; a: number; dark: number },
    night: number,
  ): void {
    // the colour grade only changes when the hour or the weather does, so it is
    // painted into a cached canvas and blitted (one full-screen blit per frame)
    const key = `${Math.round(hourOf(s) * 4)}|${s.weather.kind}|${vw}x${vh}`;
    if (key !== this.gradeKey || !this.gradeCanvas) {
      this.gradeKey = key;
      const { c, x } = cv(vw, vh);
      const g = x.createLinearGradient(0, 0, 0, vh);
      g.addColorStop(0, rgba(grade.nightTint, 0.08 + night * 0.14));
      g.addColorStop(0.5, "rgba(0,0,0,0)");
      g.addColorStop(1, rgba(grade.wash, grade.washA * 0.5));
      x.fillStyle = g;
      x.fillRect(0, 0, vw, vh);
      if (weather.a > 0) {
        x.fillStyle = rgba(weather.wash, weather.a);
        x.fillRect(0, 0, vw, vh);
      }
      this.gradeCanvas = c;
    }
    ctx.drawImage(this.gradeCanvas, 0, 0);
    if (this.vignette) ctx.drawImage(this.vignette, 0, 0);

    // film grain: every other frame is indistinguishable and halves the cost
    if (this.grain && this.frameNo % 2 === 0) {
      const gw = this.grain.width;
      const gh = this.grain.height;
      ctx.globalAlpha = 0.055;
      const ox = Math.floor(this.time * 26) % gw;
      const oy = Math.floor(this.time * 17) % gh;
      ctx.drawImage(this.grain, -ox, -oy, vw + gw, vh + gh);
      ctx.globalAlpha = 1;
    }
  }
}

function ctxPath(ctx: Ctx2D | null, pts: Array<[number, number]>, fill: string): void {
  if (!ctx) return;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function faintAlpha(v: number): number {
  return v <= 0 ? 0.001 : 1;
}

function makeGrain(): HTMLCanvasElement {
  const { c, x } = cv(128, 128);
  const img = x.createImageData(128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 118 + Math.random() * 74;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c;
}

export { isoX, isoY };

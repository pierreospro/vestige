// Procedural art. Every sprite is painted once into an offscreen canvas at 2×
// and blitted down, which keeps the silhouettes smooth without shipping assets.
//
// Sprite convention: the canvas is w×h and the anchor (the point that touches
// the ground) is at (w/2, h-2). Renderers blit with that anchor on the tile's
// front corner.

import { hash2 } from "../core/rng";
import { clamp, TAU } from "../core/util";
import { P, shade } from "./palette";
import type { PropKind } from "../sim/world";

export type Ctx2D = CanvasRenderingContext2D;

export function cv(w: number, h: number): { c: HTMLCanvasElement; x: Ctx2D } {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  const x = c.getContext("2d") as Ctx2D;
  x.imageSmoothingEnabled = true;
  return { c, x };
}

/**
 * Paint `draw` at 2× then bake down to logical size w×h.
 *
 * Blitting a 2× canvas with a scale factor forces the software rasteriser into
 * its slow resample path on every single prop, every frame; baking once turns
 * each prop draw into a 1:1 copy, which was worth ~10 ms/frame at 1280×800.
 */
export function sprite(w: number, h: number, draw: (x: Ctx2D) => void): HTMLCanvasElement {
  const S = 2;
  const { c: hi, x } = cv(w * S, h * S);
  x.scale(S, S);
  x.lineJoin = "round";
  x.lineCap = "round";
  draw(x);
  const { c, x: x2 } = cv(w, h);
  x2.imageSmoothingEnabled = true;
  x2.drawImage(hi, 0, 0, w, h);
  return c;
}

function rnd(seed: number, i: number): number {
  return hash2(i, seed * 1013 + 7, 91);
}

function blob(x: Ctx2D, cx: number, cy: number, rx: number, ry: number, fill: string | CanvasGradient): void {
  x.beginPath();
  x.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  x.fillStyle = fill;
  x.fill();
}

/**
 * Soft elliptical ground shadow, baked at a handful of fixed sizes so every
 * blit is 1:1 (scaled blits per prop per frame are the whole frame budget).
 */
const shadowCache = new Map<number, HTMLCanvasElement>();
export function shadowFor(w: number): HTMLCanvasElement {
  const key = Math.max(8, Math.round(w / 4) * 4);
  let c = shadowCache.get(key);
  if (!c) {
    const h = Math.max(4, Math.round(key * 0.42));
    c = sprite(key, h, (x) => {
      const g = x.createRadialGradient(key / 2, h / 2, 1, key / 2, h / 2, key / 2);
      g.addColorStop(0, "rgba(8,10,9,0.55)");
      g.addColorStop(0.55, "rgba(8,10,9,0.28)");
      g.addColorStop(1, "rgba(8,10,9,0)");
      x.fillStyle = g;
      x.fillRect(0, 0, key, h);
    });
    shadowCache.set(key, c);
  }
  return c;
}

/** Legacy fixed shadow (64×32 logical). */
export function shadow(): HTMLCanvasElement {
  return shadowFor(64);
}

// ── vegetation ───────────────────────────────────────────────────────────────

function oak(v: number): HTMLCanvasElement {
  return sprite(124, 152, (x) => {
    const seed = v * 31 + 5;
    // trunk
    x.strokeStyle = P.trunk;
    x.lineWidth = 9;
    x.beginPath();
    x.moveTo(62, 148);
    x.quadraticCurveTo(58 + rnd(seed, 1) * 6, 110, 60, 84);
    x.stroke();
    x.strokeStyle = P.trunkLight;
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(63, 146);
    x.quadraticCurveTo(60, 112, 62, 90);
    x.stroke();
    // branches
    x.strokeStyle = shade(P.trunk, 0.9);
    x.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
      const a = -1.9 + i * 0.55 + rnd(seed, i) * 0.3;
      x.beginPath();
      x.moveTo(61, 96 + i * 4);
      x.lineTo(61 + Math.cos(a) * 30, 96 + i * 4 + Math.sin(a) * 26);
      x.stroke();
    }
    // canopy: dark base, mid mass, lit crown
    const clusters = [
      { cx: 62, cy: 62, r: 44, c: P.leafDark },
      { cx: 44, cy: 58, r: 30, c: P.leaf },
      { cx: 82, cy: 54, r: 32, c: P.leaf },
      { cx: 62, cy: 40, r: 34, c: P.leafLight },
      { cx: 46, cy: 40, r: 22, c: P.leafLight },
      { cx: 80, cy: 38, r: 20, c: P.leafLight },
    ];
    for (const cl of clusters) {
      const g = x.createRadialGradient(cl.cx - cl.r * 0.3, cl.cy - cl.r * 0.45, cl.r * 0.15, cl.cx, cl.cy, cl.r);
      g.addColorStop(0, shade(cl.c, 1.22));
      g.addColorStop(0.65, cl.c);
      g.addColorStop(1, shade(cl.c, 0.78));
      blob(x, cl.cx, cl.cy, cl.r, cl.r * 0.92, g);
    }
    // leaf speckle so the mass is not a flat blob
    x.globalAlpha = 0.5;
    for (let i = 0; i < 70; i++) {
      const a = rnd(seed, i + 40) * TAU;
      const rr = rnd(seed, i + 90) * 46;
      const cx = 62 + Math.cos(a) * rr;
      const cy = 54 + Math.sin(a) * rr * 0.8;
      x.fillStyle = rnd(seed, i + 140) > 0.5 ? shade(P.leafLight, 1.1) : shade(P.leafDark, 0.9);
      x.fillRect(cx, cy, 3, 2);
    }
    x.globalAlpha = 1;
  });
}

function pine(v: number): HTMLCanvasElement {
  return sprite(96, 176, (x) => {
    const seed = v * 17 + 3;
    x.fillStyle = P.trunk;
    x.fillRect(45, 150, 7, 24);
    // stacked tiers, dark at the bottom and light at the top
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
      const t = i / (tiers - 1);
      const cy = 156 - i * 27;
      const half = 44 - i * 6.5;
      const h = 44 - i * 3;
      const base = i % 2 === 0 ? P.pine : P.pineLight;
      const g = x.createLinearGradient(48 - half, cy - h, 48 + half, cy);
      g.addColorStop(0, shade(base, 0.74));
      g.addColorStop(0.5, shade(base, 1 - t * 0.05));
      g.addColorStop(1, shade(base, 0.62));
      x.beginPath();
      x.moveTo(48, cy - h);
      x.lineTo(48 - half, cy);
      // ragged lower edge
      const steps = 7;
      for (let k = 0; k <= steps; k++) {
        const px = 48 - half + (half * 2 * k) / steps;
        const py = cy + (rnd(seed, i * 10 + k) - 0.35) * 9;
        x.lineTo(px, py);
      }
      x.closePath();
      x.fillStyle = g;
      x.fill();
      // needle highlight on the lit side
      x.strokeStyle = shade(base, 1.35);
      x.globalAlpha = 0.35;
      x.lineWidth = 1.5;
      x.beginPath();
      x.moveTo(48, cy - h + 4);
      x.lineTo(48 + half * 0.35, cy - 6);
      x.stroke();
      x.globalAlpha = 1;
    }
  });
}

function deadTree(v: number): HTMLCanvasElement {
  return sprite(96, 140, (x) => {
    const seed = v * 7 + 11;
    x.strokeStyle = "#4a4038";
    x.lineWidth = 7;
    x.beginPath();
    x.moveTo(48, 136);
    x.quadraticCurveTo(46, 90, 50, 40);
    x.stroke();
    for (let i = 0; i < 7; i++) {
      const y = 30 + i * 14;
      const dir = i % 2 === 0 ? 1 : -1;
      x.lineWidth = 2 + (7 - i) * 0.5;
      x.beginPath();
      x.moveTo(49, y);
      x.quadraticCurveTo(49 + dir * 14, y - 8, 49 + dir * (16 + rnd(seed, i) * 16), y - 18 - rnd(seed, i + 3) * 10);
      x.stroke();
    }
  });
}

function bush(v: number): HTMLCanvasElement {
  return sprite(52, 44, (x) => {
    const seed = v * 13;
    for (let i = 0; i < 5; i++) {
      const cx = 26 + (rnd(seed, i) - 0.5) * 22;
      const cy = 30 + (rnd(seed, i + 9) - 0.5) * 10;
      const r = 9 + rnd(seed, i + 4) * 7;
      const g = x.createRadialGradient(cx - 3, cy - 4, 2, cx, cy, r);
      g.addColorStop(0, shade(P.bush, 1.3));
      g.addColorStop(1, shade(P.bush, 0.75));
      blob(x, cx, cy, r, r * 0.9, g);
    }
  });
}

function rock(v: number): HTMLCanvasElement {
  return sprite(46, 30, (x) => {
    const seed = v * 3;
    x.beginPath();
    x.moveTo(6, 26);
    x.lineTo(12, 12 + rnd(seed, 1) * 4);
    x.lineTo(24, 6);
    x.lineTo(36, 10 + rnd(seed, 2) * 5);
    x.lineTo(41, 26);
    x.closePath();
    const g = x.createLinearGradient(10, 6, 40, 28);
    g.addColorStop(0, P.rockLight);
    g.addColorStop(1, shade(P.rock, 0.7));
    x.fillStyle = g;
    x.fill();
    x.strokeStyle = "rgba(20,22,20,0.35)";
    x.lineWidth = 1;
    x.stroke();
    x.strokeStyle = shade(P.rockLight, 1.15);
    x.globalAlpha = 0.5;
    x.beginPath();
    x.moveTo(18, 10);
    x.lineTo(26, 8);
    x.stroke();
    x.globalAlpha = 1;
  });
}

function fence(v: number): HTMLCanvasElement {
  return sprite(66, 40, (x) => {
    const seed = v;
    x.fillStyle = shade(P.woodDark, 0.95);
    x.fillRect(2, 4, 62, 4);
    x.fillRect(2, 16, 62, 4);
    x.fillStyle = P.plank;
    for (let i = 0; i < 3; i++) {
      const px = 6 + i * 24 + rnd(seed, i) * 3;
      x.fillRect(px, 2, 6, 36);
      x.fillStyle = "rgba(255,240,210,0.10)";
      x.fillRect(px, 2, 2, 36);
      x.fillStyle = P.plank;
    }
    x.fillStyle = "rgba(0,0,0,0.16)";
    x.fillRect(2, 20, 62, 2);
  });
}

// ── vehicles ─────────────────────────────────────────────────────────────────

function car(v: number): HTMLCanvasElement {
  return sprite(154, 84, (x) => {
    const body = ["#7d6a58", "#6a7a78", "#8a5f52", "#6d6a58"][v % 4] as string;
    const trim = shade(body, 0.7);
    const glass = "rgba(96,120,130,0.85)";
    // body: a rounded slab seen from above, pointing +x
    x.beginPath();
    x.moveTo(18, 60);
    x.lineTo(20, 40);
    x.quadraticCurveTo(30, 32, 52, 32);
    x.lineTo(96, 32);
    x.quadraticCurveTo(128, 34, 138, 44);
    x.lineTo(140, 60);
    x.lineTo(128, 68);
    x.lineTo(28, 68);
    x.closePath();
    const g = x.createLinearGradient(20, 30, 30, 70);
    g.addColorStop(0, shade(body, 1.2));
    g.addColorStop(0.6, body);
    g.addColorStop(1, trim);
    x.fillStyle = g;
    x.fill();
    x.strokeStyle = "rgba(20,20,18,0.4)";
    x.lineWidth = 1.5;
    x.stroke();
    // cabin glass
    x.beginPath();
    x.moveTo(54, 36);
    x.lineTo(94, 36);
    x.lineTo(88, 52);
    x.lineTo(58, 52);
    x.closePath();
    x.fillStyle = glass;
    x.fill();
    x.fillStyle = "rgba(255,255,255,0.12)";
    x.fillRect(60, 38, 30, 3);
    // wheels
    x.fillStyle = "#26262a";
    for (const [wx, wy] of [[34, 34], [34, 64], [118, 34], [118, 64]] as const) {
      blob(x, wx, wy, 7, 5, "#232326");
    }
    // rust and grime
    x.globalAlpha = 0.35;
    for (let i = 0; i < 12; i++) {
      x.fillStyle = "#5a3a2c";
      x.fillRect(24 + rnd(v * 5, i) * 100, 40 + rnd(v * 7, i) * 22, 3 + rnd(v * 11, i) * 6, 2);
    }
    x.globalAlpha = 1;
  });
}

function truckArt(v: number): HTMLCanvasElement {
  return sprite(166, 92, (x) => {
    const body = ["#5f6b58", "#6b5a4a", "#586272"][v % 3] as string;
    x.beginPath();
    x.moveTo(14, 66);
    x.lineTo(16, 44);
    x.lineTo(40, 38);
    x.lineTo(46, 30);
    x.lineTo(70, 30);
    x.lineTo(74, 40);
    x.lineTo(150, 40);
    x.lineTo(152, 66);
    x.lineTo(140, 74);
    x.lineTo(26, 74);
    x.closePath();
    const g = x.createLinearGradient(20, 28, 40, 76);
    g.addColorStop(0, shade(body, 1.25));
    g.addColorStop(0.55, body);
    g.addColorStop(1, shade(body, 0.72));
    x.fillStyle = g;
    x.fill();
    x.strokeStyle = "rgba(18,18,16,0.45)";
    x.lineWidth = 1.5;
    x.stroke();
    x.fillStyle = "rgba(92,116,126,0.8)";
    x.fillRect(50, 36, 22, 12);
    x.fillStyle = "rgba(40,40,40,0.5)";
    x.fillRect(84, 44, 58, 20);
    x.fillStyle = "#232326";
    for (const [wx, wy] of [[36, 38], [36, 72], [128, 38], [128, 72]] as const) blob(x, wx, wy, 8, 6, "#232326");
    x.globalAlpha = 0.3;
    for (let i = 0; i < 10; i++) {
      x.fillStyle = "#5a3a2c";
      x.fillRect(20 + rnd(v * 7, i) * 120, 44 + rnd(v * 3, i) * 20, 4 + rnd(v * 13, i) * 7, 2);
    }
    x.globalAlpha = 1;
  });
}

function lamp(v: number): HTMLCanvasElement {
  return sprite(48, 168, (x) => {
    x.strokeStyle = "#3b3f42";
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(24, 164);
    x.lineTo(24, 60);
    x.quadraticCurveTo(24, 40, 34, 36);
    x.stroke();
    x.fillStyle = "#33383b";
    x.fillRect(16, 158, 16, 6);
    // lamp head
    x.beginPath();
    x.moveTo(28, 32);
    x.lineTo(44, 32);
    x.lineTo(40, 46);
    x.lineTo(30, 46);
    x.closePath();
    x.fillStyle = "#2f3437";
    x.fill();
    x.fillStyle = v % 2 === 0 ? "rgba(255,222,160,0.95)" : "rgba(70,74,72,0.9)";
    x.beginPath();
    x.moveTo(31, 42);
    x.lineTo(38, 42);
    x.lineTo(36, 47);
    x.lineTo(33, 47);
    x.closePath();
    x.fill();
  });
}

// ── small props ──────────────────────────────────────────────────────────────

function binArt(): HTMLCanvasElement {
  return sprite(34, 40, (x) => {
    x.beginPath();
    x.moveTo(6, 12);
    x.lineTo(28, 12);
    x.lineTo(25, 36);
    x.lineTo(9, 36);
    x.closePath();
    const g = x.createLinearGradient(6, 12, 28, 36);
    g.addColorStop(0, "#5f6a5e");
    g.addColorStop(1, "#3b423c");
    x.fillStyle = g;
    x.fill();
    x.fillStyle = "#6d786c";
    x.fillRect(4, 8, 26, 5);
    x.fillStyle = "rgba(0,0,0,0.25)";
    x.fillRect(9, 18, 2, 14);
  });
}

function barrel(v: number): HTMLCanvasElement {
  return sprite(32, 44, (x) => {
    const col = v % 2 === 0 ? "#6a5140" : "#4e5a52";
    x.beginPath();
    x.moveTo(7, 10);
    x.quadraticCurveTo(4, 24, 7, 40);
    x.lineTo(25, 40);
    x.quadraticCurveTo(28, 24, 25, 10);
    x.closePath();
    const g = x.createLinearGradient(6, 10, 26, 40);
    g.addColorStop(0, shade(col, 1.25));
    g.addColorStop(0.6, col);
    g.addColorStop(1, shade(col, 0.7));
    x.fillStyle = g;
    x.fill();
    x.fillStyle = "rgba(30,30,28,0.35)";
    x.fillRect(5, 16, 22, 3);
    x.fillRect(5, 30, 22, 3);
    x.fillStyle = "rgba(255,240,210,0.1)";
    x.fillRect(9, 12, 3, 26);
  });
}

function hayArt(): HTMLCanvasElement {
  return sprite(50, 40, (x) => {
    const g = x.createLinearGradient(4, 6, 46, 36);
    g.addColorStop(0, "#b9a35c");
    g.addColorStop(1, "#7d6b39");
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(6, 34);
    x.lineTo(10, 12);
    x.lineTo(40, 12);
    x.lineTo(44, 34);
    x.closePath();
    x.fill();
    x.strokeStyle = "rgba(60,50,22,0.5)";
    x.lineWidth = 1;
    for (let i = 0; i < 9; i++) {
      x.beginPath();
      x.moveTo(10 + i * 3.6, 14);
      x.lineTo(9 + i * 3.8, 33);
      x.stroke();
    }
    x.fillStyle = "rgba(40,34,18,0.35)";
    x.fillRect(6, 22, 38, 2);
  });
}

function grave(v: number): HTMLCanvasElement {
  return sprite(40, 42, (x) => {
    x.fillStyle = "#8b887e";
    x.beginPath();
    x.moveTo(12, 38);
    x.lineTo(12, 14);
    x.quadraticCurveTo(20, 2, 28, 14);
    x.lineTo(28, 38);
    x.closePath();
    x.fillStyle = x.createLinearGradient(12, 4, 28, 38);
    (x.fillStyle as CanvasGradient).addColorStop(0, "#9a978c");
    (x.fillStyle as CanvasGradient).addColorStop(1, "#6a6862");
    x.fill();
    x.strokeStyle = "rgba(30,30,28,0.4)";
    x.lineWidth = 1;
    x.stroke();
    if (v % 3 === 0) {
      x.strokeStyle = "rgba(40,40,36,0.5)";
      x.beginPath();
      x.moveTo(20, 16);
      x.lineTo(20, 26);
      x.moveTo(16, 20);
      x.lineTo(24, 20);
      x.stroke();
    }
  });
}

function crate(v: number): HTMLCanvasElement {
  return sprite(46, 40, (x) => {
    const g = x.createLinearGradient(4, 6, 40, 36);
    g.addColorStop(0, shade(P.plank, 1.15));
    g.addColorStop(1, shade(P.woodDark, 0.95));
    x.fillStyle = g;
    x.fillRect(6, 8, 34, 28);
    x.strokeStyle = "rgba(50,36,22,0.55)";
    x.lineWidth = 2;
    x.strokeRect(6, 8, 34, 28);
    x.beginPath();
    x.moveTo(6, 8);
    x.lineTo(40, 36);
    x.moveTo(40, 8);
    x.lineTo(6, 36);
    x.stroke();
    if (v % 3 === 0) {
      x.fillStyle = "rgba(255,236,200,0.12)";
      x.fillRect(8, 10, 30, 3);
    }
  });
}

function tableArt(): HTMLCanvasElement {
  return sprite(58, 42, (x) => {
    x.fillStyle = "rgba(40,28,18,0.28)";
    x.fillRect(8, 20, 42, 5);
    x.fillStyle = P.wood;
    x.beginPath();
    x.moveTo(4, 16);
    x.lineTo(54, 16);
    x.lineTo(50, 24);
    x.lineTo(8, 24);
    x.closePath();
    x.fillStyle = x.createLinearGradient(4, 16, 50, 24);
    (x.fillStyle as CanvasGradient).addColorStop(0, shade(P.wood, 1.25));
    (x.fillStyle as CanvasGradient).addColorStop(1, shade(P.wood, 0.8));
    x.fill();
    x.fillStyle = P.woodDark;
    x.fillRect(10, 24, 4, 14);
    x.fillRect(44, 24, 4, 14);
  });
}

function chairArt(): HTMLCanvasElement {
  return sprite(28, 44, (x) => {
    x.fillStyle = P.woodDark;
    x.fillRect(6, 22, 3, 18);
    x.fillRect(20, 22, 3, 18);
    x.fillStyle = P.wood;
    x.fillRect(5, 18, 19, 5);
    x.fillStyle = shade(P.wood, 1.1);
    x.fillRect(6, 4, 17, 15);
  });
}

function sofaArt(): HTMLCanvasElement {
  return sprite(88, 46, (x) => {
    const g = x.createLinearGradient(6, 8, 80, 42);
    g.addColorStop(0, "#5c6b5a");
    g.addColorStop(1, "#3c4740");
    x.fillStyle = g;
    x.beginPath();
    x.roundRect(4, 14, 80, 25, 6);
    x.fill();
    x.fillStyle = shade("#4a584c", 1.15);
    x.beginPath();
    x.roundRect(6, 6, 76, 14, 6);
    x.fill();
    x.fillStyle = "rgba(0,0,0,0.2)";
    x.fillRect(4, 32, 80, 6);
    x.fillStyle = "rgba(255,255,255,0.06)";
    x.fillRect(10, 16, 68, 3);
  });
}

function bedArt(): HTMLCanvasElement {
  return sprite(64, 74, (x) => {
    x.fillStyle = P.woodDark;
    x.fillRect(6, 10, 52, 60);
    x.fillStyle = "#b9b3a2";
    x.fillRect(10, 16, 44, 50);
    x.fillStyle = "#8f9cae";
    x.beginPath();
    x.roundRect(10, 34, 44, 32, 4);
    x.fill();
    x.fillStyle = "#e6e0d0";
    x.beginPath();
    x.roundRect(14, 18, 36, 16, 5);
    x.fill();
    x.fillStyle = "rgba(0,0,0,0.15)";
    x.fillRect(10, 42, 44, 2);
    x.fillStyle = "rgba(255,255,255,0.12)";
    x.fillRect(40, 36, 3, 28);
  });
}

function counterArt(): HTMLCanvasElement {
  return sprite(64, 44, (x) => {
    x.fillStyle = "#8e8574";
    x.fillRect(4, 8, 56, 30);
    x.fillStyle = "#c9bfa6";
    x.fillRect(2, 4, 60, 6);
    x.fillStyle = "rgba(0,0,0,0.18)";
    x.fillRect(4, 20, 56, 2);
    x.fillStyle = "rgba(255,255,255,0.08)";
    x.fillRect(8, 10, 46, 3);
  });
}

function cabinetArt(): HTMLCanvasElement {
  return sprite(50, 58, (x) => {
    x.fillStyle = x.createLinearGradient(4, 6, 44, 54);
    (x.fillStyle as CanvasGradient).addColorStop(0, shade(P.wood, 1.15));
    (x.fillStyle as CanvasGradient).addColorStop(1, shade(P.woodDark, 1.05));
    x.fillRect(6, 6, 38, 50);
    x.strokeStyle = "rgba(30,22,14,0.5)";
    x.strokeRect(6, 6, 38, 50);
    x.beginPath();
    x.moveTo(25, 6);
    x.lineTo(25, 56);
    x.stroke();
    x.fillStyle = "#d8c89b";
    x.fillRect(20, 28, 3, 4);
    x.fillRect(28, 28, 3, 4);
  });
}

function fridgeArt(): HTMLCanvasElement {
  return sprite(46, 70, (x) => {
    const g = x.createLinearGradient(6, 6, 40, 66);
    g.addColorStop(0, "#c8cbc4");
    g.addColorStop(0.6, "#a3a79f");
    g.addColorStop(1, "#767b74");
    x.fillStyle = g;
    x.fillRect(7, 4, 32, 64);
    x.strokeStyle = "rgba(30,32,30,0.4)";
    x.strokeRect(7, 4, 32, 64);
    x.beginPath();
    x.moveTo(7, 26);
    x.lineTo(39, 26);
    x.stroke();
    x.fillStyle = "#5d625c";
    x.fillRect(31, 10, 3, 10);
    x.fillRect(31, 32, 3, 14);
  });
}

function shelfArt(v: number): HTMLCanvasElement {
  return sprite(48, 62, (x) => {
    x.fillStyle = shade(P.woodDark, 1.05);
    x.fillRect(5, 6, 38, 54);
    x.fillStyle = "rgba(20,16,12,0.45)";
    x.fillRect(8, 10, 32, 46);
    for (let i = 0; i < 3; i++) {
      const y = 12 + i * 15;
      x.fillStyle = P.plank;
      x.fillRect(8, y + 11, 32, 3);
      // cans and boxes
      for (let k = 0; k < 4; k++) {
        const col = ["#8a6a4a", "#6d7f6a", "#a08a5f", "#7a5d4e"][(k + i + v) % 4] as string;
        x.fillStyle = col;
        x.fillRect(10 + k * 8, y + 2 + ((k + i) % 2) * 2, 6, 9 - ((k + i) % 2) * 2);
      }
    }
    x.fillStyle = "rgba(255,235,200,0.08)";
    x.fillRect(6, 8, 36, 2);
  });
}

function deskArt(): HTMLCanvasElement {
  return sprite(54, 48, (x) => {
    x.fillStyle = shade(P.wood, 0.9);
    x.fillRect(6, 8, 42, 6);
    x.fillStyle = x.createLinearGradient(6, 14, 48, 18);
    (x.fillStyle as CanvasGradient).addColorStop(0, shade(P.wood, 1.2));
    (x.fillStyle as CanvasGradient).addColorStop(1, shade(P.wood, 0.85));
    x.fillRect(6, 14, 42, 5);
    x.fillStyle = P.woodDark;
    x.fillRect(9, 19, 4, 20);
    x.fillRect(41, 19, 4, 20);
    x.fillStyle = "#b9b2a0";
    x.fillRect(14, 6, 18, 8);
    x.fillStyle = "rgba(120,150,160,0.5)";
    x.fillRect(16, 8, 14, 4);
  });
}

function nightstandArt(): HTMLCanvasElement {
  return sprite(34, 40, (x) => {
    x.fillStyle = shade(P.wood, 1.05);
    x.fillRect(5, 6, 24, 28);
    x.strokeStyle = "rgba(30,22,14,0.5)";
    x.strokeRect(5, 6, 24, 28);
    x.fillStyle = shade(P.wood, 0.8);
    x.fillRect(5, 18, 24, 2);
    x.fillStyle = "#e6dcc0";
    x.fillRect(11, 2, 12, 5);
  });
}

function lockerArt(): HTMLCanvasElement {
  return sprite(42, 66, (x) => {
    const g = x.createLinearGradient(6, 4, 36, 62);
    g.addColorStop(0, "#6d7a72");
    g.addColorStop(1, "#434d48");
    x.fillStyle = g;
    x.fillRect(6, 4, 30, 60);
    x.strokeStyle = "rgba(20,24,22,0.5)";
    x.strokeRect(6, 4, 30, 60);
    x.fillStyle = "rgba(10,12,11,0.35)";
    for (let i = 0; i < 4; i++) x.fillRect(12, 10 + i * 3, 18, 1);
    x.fillStyle = "#c9c2a8";
    x.fillRect(30, 26, 3, 8);
  });
}

function closetArt(): HTMLCanvasElement {
  return sprite(56, 70, (x) => {
    x.fillStyle = x.createLinearGradient(4, 4, 52, 66);
    (x.fillStyle as CanvasGradient).addColorStop(0, shade(P.wood, 1.1));
    (x.fillStyle as CanvasGradient).addColorStop(1, shade(P.woodDark, 0.95));
    x.fillRect(6, 4, 44, 64);
    x.strokeStyle = "rgba(26,18,12,0.55)";
    x.strokeRect(6, 4, 44, 64);
    x.beginPath();
    x.moveTo(28, 4);
    x.lineTo(28, 68);
    x.stroke();
    x.fillStyle = "#d8c89b";
    x.fillRect(24, 32, 3, 5);
    x.fillRect(32, 32, 3, 5);
  });
}

function plantArt(): HTMLCanvasElement {
  return sprite(38, 50, (x) => {
    x.fillStyle = "#8a6a52";
    x.beginPath();
    x.moveTo(12, 48);
    x.lineTo(15, 34);
    x.lineTo(24, 34);
    x.lineTo(27, 48);
    x.closePath();
    x.fill();
    for (let i = 0; i < 7; i++) {
      const a = -Math.PI / 2 + (i - 3) * 0.34;
      const len = 12 + rnd(7, i) * 12;
      const g = x.createLinearGradient(19, 34, 19 + Math.cos(a) * len, 34 + Math.sin(a) * len);
      g.addColorStop(0, P.leafDark);
      g.addColorStop(1, P.leafLight);
      x.strokeStyle = g;
      x.lineWidth = 4;
      x.beginPath();
      x.moveTo(19, 34);
      x.quadraticCurveTo(19 + Math.cos(a) * len * 0.5, 30 + Math.sin(a) * len * 0.7, 19 + Math.cos(a) * len, 34 + Math.sin(a) * len);
      x.stroke();
    }
  });
}

function tvArt(): HTMLCanvasElement {
  return sprite(50, 44, (x) => {
    x.fillStyle = "#2a2c2e";
    x.beginPath();
    x.roundRect(4, 10, 40, 28, 3);
    x.fill();
    x.fillStyle = "#1a1f22";
    x.fillRect(8, 14, 30, 20);
    x.fillStyle = "rgba(140,170,180,0.10)";
    x.fillRect(9, 15, 12, 8);
    x.fillStyle = "#3a3d3f";
    x.fillRect(14, 38, 20, 3);
  });
}

function sinkArt(): HTMLCanvasElement {
  return sprite(46, 44, (x) => {
    x.fillStyle = "#8d8778";
    x.fillRect(6, 12, 34, 26);
    x.fillStyle = "#b9b3a2";
    x.beginPath();
    x.ellipse(23, 20, 13, 7, 0, 0, TAU);
    x.fill();
    x.fillStyle = "#4e5254";
    x.beginPath();
    x.ellipse(23, 20, 9, 4.5, 0, 0, TAU);
    x.fill();
    x.strokeStyle = "#6a6f70";
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(23, 14);
    x.lineTo(23, 6);
    x.lineTo(30, 6);
    x.stroke();
  });
}

function stoveArt(): HTMLCanvasElement {
  return sprite(48, 46, (x) => {
    x.fillStyle = "#b9b3a6";
    x.fillRect(5, 10, 38, 30);
    x.fillStyle = "#3a3c3c";
    x.fillRect(8, 6, 32, 8);
    for (let i = 0; i < 4; i++) {
      x.strokeStyle = "#5a5c58";
      x.lineWidth = 2;
      x.beginPath();
      x.arc(13 + (i % 2) * 18, 10 + Math.floor(i / 2) * 5, 4, 0, TAU);
      x.stroke();
    }
    x.fillStyle = "rgba(30,30,28,0.4)";
    x.fillRect(12, 24, 24, 10);
  });
}

function toiletArt(): HTMLCanvasElement {
  return sprite(36, 42, (x) => {
    x.fillStyle = "#d6d2c6";
    x.beginPath();
    x.roundRect(8, 16, 20, 22, 5);
    x.fill();
    x.fillStyle = "#b9b5a8";
    x.beginPath();
    x.ellipse(18, 18, 10, 5, 0, 0, TAU);
    x.fill();
    x.fillStyle = "#d6d2c6";
    x.fillRect(10, 4, 16, 12);
  });
}

function bathtubArt(): HTMLCanvasElement {
  return sprite(64, 42, (x) => {
    x.fillStyle = "#d9d5c9";
    x.beginPath();
    x.roundRect(4, 10, 56, 26, 8);
    x.fill();
    x.fillStyle = "#9fa39c";
    x.beginPath();
    x.roundRect(8, 13, 48, 18, 6);
    x.fill();
    x.fillStyle = "#6a6f6b";
    x.beginPath();
    x.roundRect(10, 15, 44, 13, 5);
    x.fill();
    x.fillStyle = "rgba(150,190,200,0.35)";
    x.beginPath();
    x.roundRect(12, 17, 40, 9, 4);
    x.fill();
  });
}

function rugArt(): HTMLCanvasElement {
  return sprite(96, 62, (x) => {
    x.beginPath();
    x.ellipse(48, 31, 44, 27, 0, 0, TAU);
    x.fillStyle = P.rugDark;
    x.fill();
    x.beginPath();
    x.ellipse(48, 31, 38, 22, 0, 0, TAU);
    x.fillStyle = P.rug;
    x.fill();
    x.beginPath();
    x.ellipse(48, 31, 28, 15, 0, 0, TAU);
    x.strokeStyle = "rgba(230,210,180,0.25)";
    x.lineWidth = 2;
    x.stroke();
  });
}

function pewArt(): HTMLCanvasElement {
  return sprite(100, 42, (x) => {
    x.fillStyle = shade(P.woodDark, 1.1);
    x.fillRect(4, 6, 92, 8);
    x.fillStyle = P.wood;
    x.fillRect(2, 16, 96, 6);
    x.fillStyle = shade(P.wood, 0.8);
    x.fillRect(6, 22, 6, 16);
    x.fillRect(88, 22, 6, 16);
  });
}

function postboxArt(): HTMLCanvasElement {
  return sprite(30, 52, (x) => {
    x.fillStyle = "#5f4f3d";
    x.fillRect(13, 20, 4, 30);
    x.fillStyle = "#6b6a5f";
    x.beginPath();
    x.roundRect(4, 6, 22, 16, 6);
    x.fill();
    x.fillStyle = "rgba(20,20,18,0.4)";
    x.fillRect(7, 11, 16, 2);
    x.fillStyle = "#b08a52";
    x.fillRect(20, 6, 2, 8);
  });
}

function signArt(): HTMLCanvasElement {
  return sprite(40, 50, (x) => {
    x.fillStyle = "#4e453a";
    x.fillRect(18, 18, 4, 30);
    x.fillStyle = "#8a8272";
    x.fillRect(6, 6, 28, 16);
    x.fillStyle = "rgba(40,36,30,0.55)";
    for (let i = 0; i < 3; i++) x.fillRect(10, 10 + i * 4, 20 - i * 4, 2);
  });
}

function wellArt(): HTMLCanvasElement {
  return sprite(64, 56, (x) => {
    x.fillStyle = "#6b6862";
    x.beginPath();
    x.ellipse(32, 34, 26, 13, 0, 0, TAU);
    x.fill();
    x.fillStyle = "#3c3f3d";
    x.beginPath();
    x.ellipse(32, 32, 19, 9, 0, 0, TAU);
    x.fill();
    x.fillStyle = "#8a8780";
    x.fillRect(6, 30, 52, 12);
    x.fillStyle = "#5a4a36";
    x.fillRect(12, 12, 4, 22);
    x.fillRect(48, 12, 4, 22);
    x.fillStyle = "#6a5a42";
    x.beginPath();
    x.moveTo(8, 14);
    x.lineTo(32, 2);
    x.lineTo(56, 14);
    x.closePath();
    x.fill();
  });
}

function stumpArt(): HTMLCanvasElement {
  return sprite(34, 28, (x) => {
    x.fillStyle = P.trunk;
    x.fillRect(8, 12, 18, 14);
    x.fillStyle = "#a68a62";
    x.beginPath();
    x.ellipse(17, 12, 9, 5, 0, 0, TAU);
    x.fill();
    x.strokeStyle = "rgba(80,60,40,0.5)";
    x.lineWidth = 1;
    x.beginPath();
    x.ellipse(17, 12, 5, 2.5, 0, 0, TAU);
    x.stroke();
  });
}

function logArt(): HTMLCanvasElement {
  return sprite(70, 30, (x) => {
    x.fillStyle = P.trunk;
    x.beginPath();
    x.roundRect(6, 12, 58, 12, 6);
    x.fill();
    x.fillStyle = "#9c8058";
    x.beginPath();
    x.ellipse(64, 18, 4, 6, 0, 0, TAU);
    x.fill();
    x.fillStyle = "rgba(40,30,20,0.3)";
    x.fillRect(12, 16, 44, 2);
  });
}

function tyreArt(): HTMLCanvasElement {
  return sprite(38, 22, (x) => {
    x.strokeStyle = "#26262a";
    x.lineWidth = 7;
    x.beginPath();
    x.ellipse(19, 12, 14, 7, 0, 0, TAU);
    x.stroke();
  });
}

function benchArt(): HTMLCanvasElement {
  return sprite(88, 40, (x) => {
    x.fillStyle = P.plank;
    x.fillRect(4, 14, 80, 6);
    x.fillStyle = shade(P.plank, 0.85);
    x.fillRect(4, 8, 80, 5);
    x.fillStyle = "#3d3f3c";
    x.fillRect(10, 20, 4, 16);
    x.fillRect(74, 20, 4, 16);
  });
}

// ── sprite cache ─────────────────────────────────────────────────────────────

const CACHE = new Map<string, HTMLCanvasElement[]>();
const VARIANTS = 3;

function variants(key: string, make: (v: number) => HTMLCanvasElement): HTMLCanvasElement[] {
  let list = CACHE.get(key);
  if (!list) {
    list = [];
    for (let v = 0; v < VARIANTS; v++) list.push(make(v));
    CACHE.set(key, list);
  }
  return list;
}

const BUILDERS: Record<string, (v: number) => HTMLCanvasElement> = {
  oak,
  pine,
  dead: deadTree,
  bush,
  rock,
  fence,
  car,
  truck: truckArt,
  lamp,
  bin: binArt,
  barrel,
  hay: hayArt,
  grave,
  crate,
  table: tableArt,
  chair: chairArt,
  sofa: sofaArt,
  bed: bedArt,
  counter: counterArt,
  cabinet: cabinetArt,
  fridge: fridgeArt,
  shelf: shelfArt,
  desk: deskArt,
  nightstand: nightstandArt,
  locker: lockerArt,
  closet: closetArt,
  plant: plantArt,
  tv: tvArt,
  sink: sinkArt,
  stove: stoveArt,
  toilet: toiletArt,
  bathtub: bathtubArt,
  rug: rugArt,
  pew: pewArt,
  postbox: postboxArt,
  sign: signArt,
  well: wellArt,
  stump: stumpArt,
  log: logArt,
  tyre: tyreArt,
  bench: benchArt,
  fencepost: (v) => variants("fencepost", (k) => sprite(14, 34, (x) => {
    x.fillStyle = P.plank;
    x.fillRect(5, 4, 5, 28);
    x.fillStyle = "rgba(255,240,210,0.10)";
    x.fillRect(5, 4, 2, 28);
  }))[v % 3] as HTMLCanvasElement,
  croprow: (v) => variants("croprow", (k) => sprite(40, 26, (x) => {
    for (let i = 0; i < 5; i++) {
      const px = 6 + i * 7 + (k % 2);
      x.strokeStyle = k % 2 === 0 ? "#7f8a4a" : "#8e8a52";
      x.lineWidth = 2;
      x.beginPath();
      x.moveTo(px, 24);
      x.quadraticCurveTo(px + 2, 14, px + (i % 2 === 0 ? 4 : -3), 6 + (i % 3) * 2);
      x.stroke();
    }
  }))[v % 3] as HTMLCanvasElement,
};

export function propSprite(kind: PropKind | string, variant = 0): HTMLCanvasElement {
  const make = BUILDERS[kind];
  if (!make) return variants("crate", crate)[0] as HTMLCanvasElement;
  if (kind === "fencepost" || kind === "croprow") return make(variant);
  return variants(kind, make)[variant % VARIANTS] as HTMLCanvasElement;
}

export function propSpriteSize(kind: PropKind | string): { w: number; h: number } {
  const c = propSprite(kind, 0);
  return { w: c.width / 2, h: c.height / 2 };
}

// ── characters ───────────────────────────────────────────────────────────────

export interface CharOpts {
  /** walk cycle phase in radians */
  phase: number;
  /** 0..1 attack swing */
  swing?: number;
  dir: number;
  /** camera-facing sign: +1 moving right */
  flip?: boolean;
  dead?: boolean;
  gore?: number;
  variant?: number;
  down?: boolean;
  sneaking?: boolean;
  holding?: string | null;
  charge?: number;
}

/**
 * The survivor. Drawn as a billboard in *screen* space: the iso projection only
 * decides the anchor, so the figure stays upright and readable.
 */
export function drawPlayer(x: Ctx2D, px: number, py: number, o: CharOpts): void {
  const bob = Math.sin(o.phase * 2) * 1.6;
  const lean = Math.sin(o.phase) * 2.4;
  const h = 54;
  const baseY = py;
  x.save();
  x.translate(px, baseY);
  if (o.dead) {
    x.rotate(-1.35);
    x.translate(-6, 6);
  }
  x.scale(o.flip ? -1 : 1, 1);

  // legs
  const stepA = Math.sin(o.phase) * 8;
  const stepB = -stepA;
  x.strokeStyle = P.jeans;
  x.lineWidth = 7;
  x.beginPath();
  x.moveTo(-3, -20);
  x.lineTo(-3 + stepA * 0.5, -2);
  x.moveTo(4, -20);
  x.lineTo(4 + stepB * 0.5, -2);
  x.stroke();
  x.strokeStyle = P.jeansDark;
  x.lineWidth = 6;
  x.beginPath();
  x.moveTo(-3 + stepA * 0.5, -3);
  x.lineTo(-4 + stepA * 0.7, 0);
  x.moveTo(4 + stepB * 0.5, -3);
  x.lineTo(5 + stepB * 0.7, 0);
  x.stroke();

  // coat
  const g = x.createLinearGradient(-12, -h, 12, -18);
  g.addColorStop(0, P.coatLight);
  g.addColorStop(0.55, P.coat);
  g.addColorStop(1, P.coatDark);
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(-10, -22);
  x.quadraticCurveTo(-13, -40, -8, -44 + bob * 0.3);
  x.lineTo(7, -44 + bob * 0.3);
  x.quadraticCurveTo(12, -40, 10, -22);
  x.quadraticCurveTo(0, -18, -10, -22);
  x.closePath();
  x.fill();
  x.strokeStyle = "rgba(14,16,14,0.5)";
  x.lineWidth = 1.2;
  x.stroke();
  // coat fold highlight
  x.strokeStyle = "rgba(210,220,190,0.16)";
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(-4, -42 + bob * 0.3);
  x.quadraticCurveTo(-6, -32, -4, -22);
  x.stroke();

  // backpack
  x.fillStyle = P.bag;
  x.beginPath();
  x.roundRect(-11, -40, 8, 15, 3);
  x.fill();
  x.fillStyle = "rgba(0,0,0,0.25)";
  x.fillRect(-10, -34, 6, 2);

  // head
  x.fillStyle = P.skin;
  x.beginPath();
  x.ellipse(0, -50 + bob * 0.4, 6.4, 7, 0, 0, TAU);
  x.fill();
  // hair
  x.fillStyle = P.hair;
  x.beginPath();
  x.ellipse(-0.5, -53 + bob * 0.4, 6.6, 5, 0, Math.PI, TAU);
  x.fill();
  // face shadow side
  x.fillStyle = "rgba(80,50,36,0.30)";
  x.beginPath();
  x.ellipse(3, -49 + bob * 0.4, 3.4, 5.4, 0, 0, TAU);
  x.fill();

  // arm + weapon
  const swing = o.swing ?? 0;
  const armA = -0.5 + Math.sin(o.phase) * 0.25 + swing * 2.2;
  const ax = Math.cos(armA) * 12;
  const ay = -34 + Math.sin(armA) * 10;
  x.strokeStyle = P.coatLight;
  x.lineWidth = 5;
  x.beginPath();
  x.moveTo(2, -38);
  x.lineTo(ax, ay);
  x.stroke();
  x.fillStyle = P.skinShade;
  x.beginPath();
  x.arc(ax, ay, 2.6, 0, TAU);
  x.fill();

  if (o.holding) drawHeld(x, o.holding, ax, ay, armA, swing);

  // shoulder rim light (the low sun)
  x.strokeStyle = "rgba(255,214,150,0.35)";
  x.lineWidth = 1.6;
  x.beginPath();
  x.moveTo(-8, -43);
  x.quadraticCurveTo(-12, -36, -10, -26);
  x.stroke();
  x.restore();
}

function drawHeld(x: Ctx2D, id: string, ax: number, ay: number, angle: number, swing: number): void {
  x.save();
  x.translate(ax, ay);
  x.rotate(angle + swing * 0.9);
  const len = id === "spear" ? 34 : id === "crowbar" ? 22 : id === "axe" ? 20 : id === "shotgun" ? 26 : id === "pistol" ? 10 : 20;
  const thick = id === "spear" ? 3 : 4.5;
  x.strokeStyle = id === "knife" ? "#c3c6c9" : id === "pistol" || id === "shotgun" ? "#4a4e52" : "#8a6b4a";
  x.lineWidth = thick;
  x.lineCap = "round";
  x.beginPath();
  x.moveTo(-4, 2);
  x.lineTo(len, -2);
  x.stroke();
  if (id === "crowbar") {
    x.strokeStyle = "#7d4a3a";
    x.beginPath();
    x.moveTo(len, -2);
    x.quadraticCurveTo(len + 5, -6, len + 3, -10);
    x.stroke();
  }
  if (id === "axe") {
    x.fillStyle = "#b8563a";
    x.beginPath();
    x.moveTo(len - 2, -6);
    x.lineTo(len + 8, -10);
    x.lineTo(len + 9, 2);
    x.lineTo(len - 2, 3);
    x.closePath();
    x.fill();
  }
  if (id === "knife") {
    x.strokeStyle = "#d6dade";
    x.lineWidth = 2;
    x.beginPath();
    x.moveTo(len - 2, -2);
    x.lineTo(len + 8, -3);
    x.stroke();
  }
  if (id === "shotgun") {
    x.fillStyle = "#5a4a3a";
    x.fillRect(-8, -2.5, 10, 5);
  }
  x.restore();
}

/** The infected. Hunched, arms forward, wrong. */
export function drawZombie(x: Ctx2D, px: number, py: number, o: CharOpts): void {
  const dead = !!o.dead;
  const tilt = Math.sin((o.phase ?? 0) * 0.7) * 0.08;
  x.save();
  x.translate(px, py);
  if (dead) {
    x.rotate(-1.45);
    x.translate(-8, 4);
  }
  x.scale(o.flip ? -1 : 1, 1);
  x.rotate(tilt);

  const bob = Math.sin((o.phase ?? 0) * 1.6) * 1.4;
  const stepA = Math.sin((o.phase ?? 0) * 1.3) * 6;
  const skin = o.variant === 1 ? "#9aa88c" : o.variant === 2 ? "#8a9682" : P.zombieSkin;

  // legs, one dragging
  x.strokeStyle = "#3b423c";
  x.lineWidth = 6.5;
  x.beginPath();
  x.moveTo(-2, -18);
  x.lineTo(-2 + stepA * 0.5, -2);
  x.moveTo(4, -18);
  x.lineTo(4 + stepA * 0.35, -1);
  x.stroke();
  x.strokeStyle = "#2f3531";
  x.lineWidth = 5;
  x.beginPath();
  x.moveTo(-2 + stepA * 0.5, -2);
  x.lineTo(-3 + stepA * 0.6, 1);
  x.stroke();

  // torso, torn shirt
  const g = x.createLinearGradient(-11, -46, 11, -18);
  g.addColorStop(0, "#6b7264");
  g.addColorStop(1, "#4c534a");
  x.fillStyle = g;
  x.beginPath();
  x.moveTo(-9, -20);
  x.quadraticCurveTo(-12, -36, -7, -41 + bob * 0.4);
  x.lineTo(7, -42 + bob * 0.4);
  x.quadraticCurveTo(11, -34, 8, -20);
  x.closePath();
  x.fill();
  x.strokeStyle = "rgba(16,18,16,0.45)";
  x.lineWidth = 1;
  x.stroke();

  // exposed ribs / gore
  if (o.gore && o.gore > 0.15) {
    x.fillStyle = `rgba(96,32,32,${0.35 + o.gore * 0.5})`;
    x.beginPath();
    x.ellipse(-2, -30, 4.5, 6, 0.3, 0, TAU);
    x.fill();
  }

  // head, hanging forward
  x.fillStyle = skin;
  x.beginPath();
  x.ellipse(3, -46 + bob * 0.5, 5.8, 6.4, 0.22, 0, TAU);
  x.fill();
  x.fillStyle = "rgba(70,80,60,0.35)";
  x.beginPath();
  x.ellipse(5.5, -44 + bob * 0.5, 3, 5, 0.2, 0, TAU);
  x.fill();
  // jaw
  x.fillStyle = shade(skin, 0.9);
  x.beginPath();
  x.ellipse(6, -42.5 + bob * 0.5, 3.2, 2.2, 0.2, 0, TAU);
  x.fill();
  // eyes: two cold points
  x.fillStyle = "rgba(20,24,20,0.9)";
  x.fillRect(5, -48.5 + bob * 0.5, 1.8, 1.6);
  x.fillRect(2.2, -48 + bob * 0.5, 1.6, 1.4);

  // arms reaching
  const reach = Math.sin((o.phase ?? 0) * 1.1) * 2.5;
  x.strokeStyle = skin;
  x.lineWidth = 4.6;
  x.beginPath();
  x.moveTo(2, -38);
  x.quadraticCurveTo(14, -36 + reach, 21, -30 + reach);
  x.moveTo(0, -37);
  x.quadraticCurveTo(11, -31 + reach, 17, -24 + reach);
  x.stroke();
  x.fillStyle = shade(skin, 0.85);
  for (const [hx, hy] of [[21, -30 + reach], [17, -24 + reach]] as const) {
    x.beginPath();
    x.arc(hx, hy, 2.4, 0, TAU);
    x.fill();
  }

  // blood down the front
  if (o.gore && o.gore > 0.05) {
    x.fillStyle = `rgba(74,22,24,${0.25 + o.gore * 0.35})`;
    x.beginPath();
    x.moveTo(-1, -36);
    x.quadraticCurveTo(-3, -30, -1, -22);
    x.quadraticCurveTo(1, -28, 3, -34);
    x.closePath();
    x.fill();
  }
  x.restore();
}

/** Blood pool decal, painted once per shape id. */
export function bloodDecal(seed: number): HTMLCanvasElement {
  return sprite(72, 44, (x) => {
    x.globalAlpha = 0.9;
    for (let i = 0; i < 9; i++) {
      const a = hash2(seed, i, 5) * TAU;
      const rr = hash2(seed, i + 20, 5) * 22;
      const r = 3 + hash2(seed, i + 40, 5) * 9;
      blob(x, 36 + Math.cos(a) * rr, 22 + Math.sin(a) * rr * 0.6, r, r * 0.6, i % 3 === 0 ? "rgba(88,28,28,0.55)" : "rgba(58,17,19,0.5)");
    }
    blob(x, 36, 22, 14, 7, "rgba(74,20,22,0.65)");
  });
}

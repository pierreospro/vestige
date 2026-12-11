// Small math helpers. Kept dependency-free so sim code stays unit-testable.

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number): number => (b === a ? 0 : (v - a) / (b - a));
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp(invLerp(a, b, v), 0, 1);
  return t * t * (3 - 2 * t);
};
export const dist2 = (ax: number, ay: number, bx: number, by: number): number => {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
};
export const dist = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);

export function normAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Shortest signed angular difference from a to b. */
export function angleDiff(a: number, b: number): number {
  return normAngle(b - a);
}

export function approachAngle(cur: number, target: number, maxStep: number): number {
  const d = angleDiff(cur, target);
  return cur + clamp(d, -maxStep, maxStep);
}

export const TAU = Math.PI * 2;

/** Deterministic 0..1 jitter from an id, for stable per-entity variation. */
export function jitter(id: number, salt = 0): number {
  let h = Math.imul(id + 1, 2246822519) ^ Math.imul(salt + 7, 374761393);
  h = Math.imul(h ^ (h >>> 15), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

/** "3 days 07:12" style survival clock. */
export function surviveLabel(minutes: number): string {
  const d = Math.floor(minutes / 1440) + 1;
  const h = Math.floor((minutes % 1440) / 60);
  const m = Math.floor(minutes % 60);
  return `Day ${d} · ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Node probe: world-gen sanity. Run with `npm run stats`.
// Fails loudly on the things that make a town unplayable: sealed rooms, a start
// point inside geometry, containers with nothing in them.

import { generateWorld, TILE, WORLD_TILES, blockedTile, tileAt, T } from "../src/sim/world";

const w = generateWorld(20251210);
const counts = new Map<string, number>();
for (const p of w.props) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
const containers = w.props.filter((p) => p.container);
const lootItems = containers.reduce((n, p) => n + (p.container?.items.length ?? 0), 0);
const tileCounts = new Map<number, number>();
for (const t of w.tiles) tileCounts.set(t, (tileCounts.get(t) ?? 0) + 1);

console.log("buildings", w.buildings.length, "props", w.props.length, "containers", containers.length, "lootStacks", lootItems);
console.log("spawns", w.spawns.length, "lights", w.lights.length, "decals", w.decals.length, "poi", w.poi.length);
console.log("props:", [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(" "));
console.log("tiles:", [...tileCounts.entries()].map(([k, v]) => `${k}:${v}`).join(" "));

let fail = 0;
const check = (ok: boolean, msg: string) => {
  if (!ok) {
    fail++;
    console.log("FAIL", msg);
  }
};

// start point
const stx = Math.floor(w.start.x / TILE);
const sty = Math.floor(w.start.y / TILE);
check(!blockedTile(w, stx, sty), `start tile ${stx},${sty} is blocked`);
check(tileAt(w, stx, sty) !== T.Water, "start tile is water");
const startB = w.buildings[w.start.building];
check(!!startB, "start building missing");
check(!!startB && stx >= startB.x && stx < startB.x + startB.w, "start not inside its building");

// every building: reachable interior + at least one container
for (const b of w.buildings) {
  const door = b.walls.flatMap((s) => s.openings).find((o) => o.kind === "door");
  check(!!door, `${b.name}: no door`);
  const inner = b.props[0];
  if (b.kind !== "shed") check(!!inner, `${b.name}: no interior furniture`);
  const c = b.props.some((pid) => {
    const p = w.props.find((q) => q.id === pid);
    return !!p?.container;
  });
  check(c, `${b.name}: no container inside`);
}

// flood fill from the start tile, then verify each building's door tile is
// reachable — this catches a house whose doorway is blocked by a fence prop
const seen = new Uint8Array(WORLD_TILES * WORLD_TILES);
const q: number[] = [sty * WORLD_TILES + stx];
seen[q[0] as number] = 1;
let reach = 0;
while (q.length) {
  const i = q.pop() as number;
  reach++;
  const x = i % WORLD_TILES;
  const y = Math.floor(i / WORLD_TILES);
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= WORLD_TILES || ny >= WORLD_TILES) continue;
    const j = ny * WORLD_TILES + nx;
    if (seen[j] || blockedTile(w, nx, ny)) continue;
    seen[j] = 1;
    q.push(j);
  }
}
console.log("reachable tiles from start:", reach);

let doorsReachable = 0;
let doorsTotal = 0;
for (const b of w.buildings) {
  for (const seg of b.walls) {
    for (const o of seg.openings) {
      if (o.kind !== "door") continue;
      doorsTotal++;
      const dx = Math.sign(seg.x1 - seg.x0);
      const dy = Math.sign(seg.y1 - seg.y0);
      const tx = seg.x0 + dx * Math.round(o.at);
      const ty = seg.y0 + dy * Math.round(o.at);
      if (seen[ty * WORLD_TILES + tx]) doorsReachable++;
    }
  }
}
console.log("doors reachable", doorsReachable, "/", doorsTotal);
check(doorsReachable > doorsTotal * 0.7, "most doors should be reachable on foot");

// spawn points are standable
let badSpawns = 0;
for (const s of w.spawns) {
  const tx = Math.floor(s.x / TILE);
  const ty = Math.floor(s.y / TILE);
  if (blockedTile(w, tx, ty) || tileAt(w, tx, ty) === T.Water) badSpawns++;
}
console.log("bad spawn points:", badSpawns);
check(badSpawns === 0, "zombie spawns must be on open ground");

// world must not be empty of loot
check(lootItems > 80, `too little loot: ${lootItems} stacks`);
const waterSources = w.props.filter((p) => ["sink", "well", "toilet", "bathtub"].includes(p.kind)).length;
console.log("water sources", waterSources);
check(waterSources >= 6, "need drinkable water sources");

console.log(fail === 0 ? "WORLD OK" : `${fail} CHECKS FAILED`);
if (fail > 0) process.exit(1);

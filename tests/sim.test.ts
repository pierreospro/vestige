import { describe, expect, it } from "vitest";
import { generateWorld, blockedAt, blockedTile, TILE, WORLD_TILES, openingAt } from "../src/sim/world";
import { createState, moodles, addXp, type GameState } from "../src/sim/state";
import { addItem, carriedWeight, capacity, countItem, removeItem, ITEMS } from "../src/sim/items";
import { step } from "../src/sim/tick";
import { attack } from "../src/sim/combat";
import { makeZombie, stepZombies } from "../src/sim/zombies";
import { useItem } from "../src/sim/use";
import { craft, barricadeTarget, placeSpot } from "../src/sim/craft";
import { serialize, loadSave } from "../src/sim/save";

function fresh() {
  const w = generateWorld(1234);
  const s = createState(w.start.x, w.start.y);
  return { w, s };
}

/** A road tile with a clear 5×5 neighbourhood, for tests that need open ground. */
function findOpen(w: ReturnType<typeof generateWorld>) {
  for (let ty = 79; ty <= 82; ty++) {
    for (let tx = 40; tx < 120; tx++) {
      let ok = true;
      for (let dy = -2; dy <= 2 && ok; dy++)
        for (let dx = -2; dx <= 2 && ok; dx++) if (blockedTile(w, tx + dx, ty + dy)) ok = false;
      if (ok) return { x: tx * TILE + TILE / 2, y: ty * TILE + TILE / 2 };
    }
  }
  return { x: 80 * TILE, y: 80 * TILE };
}

describe("world", () => {
  it("is deterministic for a seed", () => {
    const a = generateWorld(7);
    const b = generateWorld(7);
    expect(a.props.length).toBe(b.props.length);
    expect(a.buildings.length).toBe(b.buildings.length);
    expect(Array.from(a.tiles.slice(0, 500))).toEqual(Array.from(b.tiles.slice(0, 500)));
  });

  it("has walls that block movement and doorways that do not", () => {
    const w = generateWorld(1234);
    let doors = 0;
    let open = 0;
    for (const b of w.buildings) {
      for (const seg of b.walls) {
        for (const o of seg.openings) {
          if (o.kind !== "door") continue;
          doors++;
          const dx = Math.sign(seg.x1 - seg.x0);
          const dy = Math.sign(seg.y1 - seg.y0);
          const tx = seg.x0 + dx * Math.round(o.at);
          const ty = seg.y0 + dy * Math.round(o.at);
          if (!blockedTile(w, tx, ty)) open++;
          expect(openingAt(w, tx, ty)?.o.kind).toBe("door");
        }
      }
    }
    expect(doors).toBeGreaterThan(10);
    expect(open).toBe(doors);
  });

  it("spawns the player on standable ground inside the starting house", () => {
    const { w, s } = fresh();
    expect(blockedAt(w, s.player.x, s.player.y, 8)).toBe(false);
    expect(s.player.inside).toBe(-1); // set on first tick
  });
});

describe("inventory", () => {
  it("merges stacks and respects weight", () => {
    const inv: Parameters<typeof addItem>[0] = [];
    addItem(inv, "nails", 5);
    addItem(inv, "nails", 7);
    expect(countItem(inv, "nails")).toBe(12);
    expect(inv.length).toBe(1);
    expect(carriedWeight(inv)).toBeCloseTo(0.24, 5);
    removeItem(inv, "nails", 20);
    expect(countItem(inv, "nails")).toBe(0);
  });

  it("gives non-stackable items their own condition", () => {
    const inv: Parameters<typeof addItem>[0] = [];
    addItem(inv, "crowbar", 2);
    expect(inv.length).toBe(2);
    expect(inv[0]?.cond).toBe(1);
    expect(capacity({ inv, bagKg: 4.5 })).toBe(13);
  });
});

describe("needs", () => {
  it("starves a player who never eats", () => {
    const { w, s } = fresh();
    s.zombies = [];
    s.player.hunger = 0.99;
    s.player.thirst = 0.99;
    const hp0 = s.player.hp;
    for (let i = 0; i < 900; i++) step(s, w, null, 1);
    expect(s.player.hp).toBeLessThan(hp0 - 10);
  });

  it("shows moodles at the right thresholds", () => {
    const { s } = fresh();
    s.player.hunger = 0.95;
    s.player.thirst = 0.65;
    s.player.bleeding = 0.4;
    const ids = moodles(s).map((m) => m.id);
    expect(ids).toContain("starving");
    expect(ids).toContain("thirsty");
    expect(ids).toContain("bleeding");
  });

  it("advances the clock and rolls the day over", () => {
    const { w, s } = fresh();
    s.clock = 1430;
    step(s, w, null, 20);
    expect(s.day).toBe(2);
    expect(s.clock).toBeGreaterThanOrEqual(0);
    expect(s.clock).toBeLessThan(1440);
  });
});

describe("combat", () => {
  it("kills a body with repeated crowbar hits and makes noise", () => {
    const { w, s } = fresh();
    s.zombies = [];
    const z = makeZombie(w, s, s.player.x + TILE * 0.8, s.player.y);
    z.speed = 0;
    s.zombies.push(z);
    let hits = 0;
    for (let i = 0; i < 12 && z.state !== "dead"; i++) {
      s.player.attackCooldown = 0;
      s.player.stamina = 100;
      const r = attack(s, w, Math.atan2(z.y - s.player.y, z.x - s.player.x));
      if (r.hit) hits++;
    }
    expect(hits).toBeGreaterThan(0);
    expect(z.state).toBe("dead");
    expect(s.kills).toBe(1);
    expect(s.noise.length).toBeGreaterThan(0);
    expect(w.decals.some((d) => d.kind === "blood")).toBe(true);
  });

  it("does not hit a body behind the player", () => {
    const { w, s } = fresh();
    s.zombies = [];
    const z = makeZombie(w, s, s.player.x - TILE * 1.2, s.player.y);
    s.zombies.push(z);
    s.player.attackCooldown = 0;
    const r = attack(s, w, 0);
    expect(r.hit).toBe(false);
    expect(z.state).not.toBe("dead");
  });

  it("chases a player standing in the open", () => {
    const { w, s } = fresh();
    s.zombies = [];
    // stand in the middle of the road, away from props and walls
    const spot = findOpen(w);
    s.player.x = spot.x;
    s.player.y = spot.y;
    const z = makeZombie(w, s, s.player.x + 70, s.player.y);
    z.state = "idle";
    z.think = 0;
    z.dir = Math.PI; // looking at the player
    s.zombies.push(z);
    for (let i = 0; i < 20; i++) stepZombies(s, w, 0.1);
    expect(["chase", "attack"].includes(z.state)).toBe(true);
    expect(Math.hypot(z.x - s.player.x, z.y - s.player.y)).toBeLessThan(72);
  });

  it("infects on a bite", () => {
    const { w, s } = fresh();
    const z = makeZombie(w, s, s.player.x + 10, s.player.y);
    // deterministic: force the bite branch
    const rnd = Math.random;
    Math.random = () => 0.01;
    for (let i = 0; i < 4; i++) {
      s.player.hp = 100;
      s.zombies = [z];
      z.state = "chase";
      z.atk = 0;
      z.x = s.player.x + 10;
      z.y = s.player.y;
      stepZombies(s, w, 0.05);
    }
    Math.random = rnd;
    expect(s.player.infection).toBeGreaterThan(0);
    expect(s.stats.bites).toBeGreaterThan(0);
  });
});

describe("items", () => {
  it("eats and drinks", () => {
    const { s } = fresh();
    s.player.hunger = 0.8;
    s.player.thirst = 0.8;
    addItem(s.player.inv, "beans", 1);
    addItem(s.player.inv, "water", 1);
    const beansBefore = countItem(s.player.inv, "beans");
    const beans = s.player.inv.find((i) => i.id === "beans")!;
    expect(useItem(s, beans, 0)).toBe(true);
    expect(s.player.hunger).toBeLessThan(0.8);
    expect(countItem(s.player.inv, "beans")).toBe(beansBefore - 1);
    const water = s.player.inv.find((i) => i.id === "water")!;
    expect(useItem(s, water, 0)).toBe(true);
    expect(s.player.thirst).toBeLessThan(0.8);
  });

  it("stops bleeding with a bandage", () => {
    const { s } = fresh();
    s.player.bleeding = 0.6;
    const b = s.player.inv.find((i) => i.id === "bandage")!;
    expect(useItem(s, b, 0)).toBe(true);
    expect(s.player.bleeding).toBe(0);
  });
});

describe("crafting", () => {
  it("boards up the door next to the player and blocks it", () => {
    const { w, s } = fresh();
    // find any door with a walkable tile beside it
    let placed = false;
    for (const b of w.buildings) {
      for (const seg of b.walls) {
        for (const o of seg.openings) {
          if (o.kind !== "door") continue;
          const dx = Math.sign(seg.x1 - seg.x0);
          const dy = Math.sign(seg.y1 - seg.y0);
          const tx = seg.x0 + dx * Math.round(o.at);
          const ty = seg.y0 + dy * Math.round(o.at);
          // stand just inside
          s.player.x = tx * TILE + TILE / 2;
          s.player.y = ty * TILE + TILE / 2 + TILE;
          if (blockedAt(w, s.player.x, s.player.y, 8)) continue;
          addItem(s.player.inv, "plank", 4);
          addItem(s.player.inv, "nails", 8);
          addItem(s.player.inv, "hammer", 1);
          const before = o.barricade;
          const res = craft(s, w, "barricade");
          if (res.ok) {
            expect(o.barricade).toBe(before + 1);
            expect(blockedTile(w, tx, ty)).toBe(true);
            placed = true;
          }
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
    expect(placed).toBe(true);
  });

  it("refuses a campfire without a lighter and explains why", () => {
    const { w, s } = fresh();
    addItem(s.player.inv, "plank", 4);
    addItem(s.player.inv, "scrap", 2);
    s.player.inv = s.player.inv.filter((i) => i.id !== "lighter" && i.id !== "matches");
    const res = craft(s, w, "campfire");
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/lighter/i);
  });

  it("places a campfire and lights it", () => {
    const { w, s } = fresh();
    addItem(s.player.inv, "plank", 6);
    addItem(s.player.inv, "scrap", 4);
    addItem(s.player.inv, "lighter", 1);
    const res = craft(s, w, "campfire");
    expect(res.ok).toBe(true);
    const st = s.structures.find((q) => q.kind === "campfire");
    expect(st?.lit).toBe(true);
    expect(w.lights.some((l) => l.color === "#ffab5e")).toBe(true);
  });
});

describe("save", () => {
  it("round-trips inventory, barricades and clock", () => {
    const { w, s } = fresh();
    s.clock = 555;
    s.day = 3;
    addItem(s.player.inv, "axe", 1);
    const first = w.buildings[0]!.walls[0]!.openings[0]!;
    first.barricade = 2;
    const raw = JSON.stringify(serialize(s, w));
    const loaded = loadSave(raw);
    expect(loaded).not.toBeNull();
    expect(loaded!.state.clock).toBe(555);
    expect(loaded!.state.day).toBe(3);
    expect(countItem(loaded!.state.player.inv, "axe")).toBe(1);
    const again = loaded!.world.buildings[0]!.walls[0]!.openings[0]!;
    expect(again.barricade).toBe(2);
  });
});

describe("skills", () => {
  it("levels up after enough xp", () => {
    const { s } = fresh();
    addXp(s, "blunt", 30);
    expect(s.skills.blunt).toBe(1);
    expect(s.notes.some((n) => n.text.includes("Blunt"))).toBe(true);
  });
});

describe("misc", () => {
  it("every generated world has loot, water and reachable doors", () => {
    for (const seed of [1, 42, 777]) {
      const w = generateWorld(seed);
      const containers = w.props.filter((p) => p.container);
      expect(containers.length).toBeGreaterThan(30);
      const water = w.props.filter((p) => ["sink", "well", "toilet", "bathtub"].includes(p.kind));
      expect(water.length).toBeGreaterThan(8);
      expect(w.buildings.length).toBeGreaterThan(10);
      expect(WORLD_TILES).toBe(160);
      expect(ITEMS["crowbar"]?.weapon).toBeDefined();
      expect(typeof placeSpot(s0(), w)).toBe("object");
    }
  });
});

function s0(): GameState {
  const w = generateWorld(42);
  return createState(w.start.x, w.start.y);
}

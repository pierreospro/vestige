# VESTIGE — a quiet apocalypse

An isometric survival game about the last person in a small abandoned town.
Project Zomboid's systems, STILL's mood: moodles, weight-limited loot, noise that
carries, infection that always wins, and a town that keeps its doors.

Play: **https://pierreospro.github.io/vestige/**

## Controls

| Desktop | | Touch |
|---|---|---|
| `WASD` move · `Shift` run · `Ctrl` sneak | | left thumbstick; `Strike` / `Shove` / `Use` |
| `LMB` strike where you aim | | tap `Strike` |
| `E` search / open / drink / sleep | | `Use` |
| `Space` shove, `F` flashlight | | |
| `I` bag · `B` build · `Tab` journal · `Esc` pause | | |

## What is simulated

- **Body**: hunger, thirst, fatigue, cold, wetness, pain, panic, bleeding, morale.
  Nine moodles with severity, each with a mechanical effect.
- **Loot**: every container is rolled from a table by kind (fridge, cabinet,
  crate, trunk, locker, corpse…). Weight caps what you can carry.
- **Combat**: melee arcs with reach, condition wear, headshots, shove, crawl
  cripples; firearms with raycast hits and noise that pulls the street.
- **Infected**: sight cones shortened by night, hearing driven by noise events,
  horde spawning under pressure, barricade chewing, crippled crawlers.
- **Survival**: tainted water that must be boiled, cooked meals, sleep quality by
  bed type, infection that is a three-day clock, death that is permanent.
- **World**: seeded 160×160 town — 18 buildings with furnished interiors,
  doors/windows that open and board up, a farm, a church, a pond, ~1,200 props.
- **Base**: campfires, rain collectors, bedrolls, storage, spike traps, plank
  walls and up to four boards per opening.
- **Time**: a day is 24 real minutes, a full day/night grade, weather that feeds
  the collector and soaks you, and a grid that fails on day four.

## Build

```bash
npm install
npm run dev      # local dev server
npm run build    # dist/index.html, one self-contained file
npm test         # 20 sim tests
npm run stats    # world-gen probe: reachability, doors, loot, spawns
```

World generation is deterministic from one seed; saves store only the deltas the
player caused (containers, barricades, structures, open doors), so world-gen
changes never corrupt a run.

## Architecture

```
src/core      rng + noise, math helpers
src/sim       world gen, items, needs, combat, zombies, craft, interact, tick, save
src/render    palette, procedural art, terrain chunks, renderer, lighting
src/ui        DOM HUD and panels
src/game      audio, entry point and loop
```

The renderer draws terrain from pre-rendered 16×16 chunks (tile stamps baked
once), walls as flat-shaded prisms with a cutaway when you are inside, and a
depth-sorted entity pass keyed on `x + y`.

// Entry point: canvas sizing, input, the fixed-step loop and the wiring between
// the simulation, the renderer and the DOM interface.

import { clamp, dist } from "../core/util";
import { createState, notice, type GameState } from "../sim/state";
import { generateWorld, TILE, type World } from "../sim/world";
import { step, type FrameInput } from "../sim/tick";
import { attack, shove, makeNoise } from "../sim/combat";
import { findInteraction, interact, takeAll, takeItem, dropItem, type Interaction } from "../sim/interact";
import { craft, RECIPES } from "../sim/craft";
import { equip, useItem, eatBest, drinkBest } from "../sim/use";
import { addItem } from "../sim/items";
import { clearSave, hasSave, loadSave, readSave, saveGame } from "../sim/save";
import { seedZombieRng } from "../sim/zombies";
import { Renderer, type Camera } from "../render/renderer";
import { Ui } from "../ui/ui";
import { Audio } from "../game/audio";

const canvas = document.getElementById("game") as HTMLCanvasElement;
const ctx = canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;

const SEED = 20251210;
let world: World = generateWorld(SEED);
let state: GameState = createState(world.start.x, world.start.y);
seedZombieRng(SEED);

type Mode = "title" | "play" | "pause" | "dead";
let mode: Mode = "title";

const view = { w: window.innerWidth, h: window.innerHeight, zoom: 1 };
const renderer = new Renderer(world, view);
const audio = new Audio();

const cam: Camera = { x: state.player.x, y: state.player.y, shake: 0 };
const keys = new Set<string>();
const pointer = { x: view.w / 2, y: view.h / 2, down: false };
const stick = { active: false, dx: 0, dy: 0, id: -1 };
let interaction: Interaction | null = null;
let lootSource: { items: ReturnType<typeof interact> } | null = null;
let lastSave = 0;
let titleTime = 0;
let deathShown = false;

const ui = new Ui({
  onUse: (st) => {
    if (useItem(state, st, state.player.inv.indexOf(st))) audio.ui("take");
    ui.update(state, world, interaction);
  },
  onEquip: (id) => {
    equip(state, id);
  },
  onDrop: (st) => dropItem(state, st),
  onTake: (st) => {
    const src = lootSource?.items?.items;
    if (src && takeItem(state, src, st)) audio.ui("take");
    ui.setLootItems(src ?? []);
  },
  onTakeAll: () => {
    const src = lootSource?.items?.items;
    if (src) takeAll(state, src);
    ui.setLootItems(src ?? []);
  },
  onCraft: (id) => {
    const res = craft(state, world, id);
    if (!res.ok && res.reason) notice(state, res.reason, "warn");
    else audio.ui("craft");
  },
  onClose: () => {
    lootSource = null;
  },
  onSleep: () => {},
  onNewGame: () => startNewRun(),
  onContinue: () => continueRun(),
  onResume: () => {
    mode = "play";
    ui.showPause(false);
  },
  onSave: () => {
    if (saveGame(state, world)) notice(state, "Saved.", "good");
    else notice(state, "Could not save in this browser.", "warn");
  },
  onQuit: () => {
    clearSave();
    mode = "title";
    ui.showPause(false);
    ui.showTitle(false);
    endRunToTitle();
  },
  onShowHelp: () => {},
});

// ── canvas sizing ────────────────────────────────────────────────────────────

function resize(): void {
  // 1.5× is the point of diminishing returns: above it the fill rate doubles
  // for detail nobody sees on a 32 px tile.
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const w = window.innerWidth;
  const h = window.innerHeight;
  view.w = w;
  view.h = h;
  view.zoom = w < 520 ? 0.78 : w < 820 ? 0.9 : 1;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderer.resize(view);
}
window.addEventListener("resize", resize);
resize();

// ── input ────────────────────────────────────────────────────────────────────

window.addEventListener("keydown", (e) => {
  const k = e.key.toLowerCase();
  if (["tab", " ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) e.preventDefault();
  if (mode === "title") {
    if (k === "enter") startNewRun();
    return;
  }
  if (k === "escape") {
    if (ui.isPanelOpen()) ui.closePanel();
    else if (ui.isHelpOpen()) ui.showHelp(false);
    else if (mode === "play") {
      mode = "pause";
      ui.showPause(true);
      saveGame(state, world);
    } else if (mode === "pause") {
      mode = "play";
      ui.showPause(false);
    }
    return;
  }
  if (mode !== "play") return;
  if (k === "i") {
    if (ui.isPanelOpen()) ui.closePanel();
    else {
      ui.openBag();
      audio.ui("open");
    }
    return;
  }
  if (k === "b") {
    if (ui.isPanelOpen()) ui.closePanel();
    else {
      ui.openBuild();
      audio.ui("open");
    }
    return;
  }
  if (k === "tab") {
    if (ui.isPanelOpen()) ui.closePanel();
    else ui.openJournal();
    return;
  }
  if (ui.isModalOpen()) return;
  if (k === "e") doInteract();
  if (k === "f") equipmentLight();
  if (k === " ") shove(state, world);
  if (k === "1") eatBest(state);
  if (k === "2") drinkBest(state);
  keys.add(k);
});
window.addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener("blur", () => {
  keys.clear();
  pointer.down = false;
});

canvas.addEventListener("pointermove", (e) => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
});
canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch") return;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  if (e.button === 0) pointer.down = true;
});
window.addEventListener("pointerup", () => {
  pointer.down = false;
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// touch: a floating stick on the left, actions on the right
const touchWrap = document.getElementById("touch") as HTMLElement;
const stickEl = document.getElementById("stick") as HTMLElement;
const knob = document.getElementById("stick-knob") as HTMLElement;
const isTouch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
/** Touch UI appears for real touch input, including on a device that reports
 *  no touch support until the first tap (emulators, some Android browsers). */
function enableTouch(): void {
  // idempotent, and it must always set the body class: the CSS that lifts the
  // bag panel above the thumbstick hangs off `body.touching`
  touchWrap.classList.remove("hidden");
  document.body.classList.add("touching");
}
if (isTouch) enableTouch();
window.addEventListener("touchstart", enableTouch, { passive: true });
canvas.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "touch") enableTouch();
});

stickEl.addEventListener("pointerdown", (e) => {
  stick.active = true;
  stick.id = e.pointerId;
  stickEl.setPointerCapture(e.pointerId);
  updateStick(e);
});
stickEl.addEventListener("pointermove", (e) => {
  if (stick.active && e.pointerId === stick.id) updateStick(e);
});
stickEl.addEventListener("pointerup", (e) => {
  if (e.pointerId !== stick.id) return;
  stick.active = false;
  stick.dx = 0;
  stick.dy = 0;
  knob.style.transform = "translate(0px, 0px)";
});
function updateStick(e: PointerEvent): void {
  const r = stickEl.getBoundingClientRect();
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const dx = e.clientX - cx;
  const dy = e.clientY - cy;
  const len = Math.hypot(dx, dy) || 1;
  const max = r.width * 0.36;
  const k = Math.min(1, max / len);
  stick.dx = (dx / len) * Math.min(1, len / max);
  stick.dy = (dy / len) * Math.min(1, len / max);
  knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  void deg;
}
const deg = 0;
document.getElementById("btn-attack")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  pointer.down = true;
});
document.getElementById("btn-attack")?.addEventListener("pointerup", () => {
  pointer.down = false;
});
document.getElementById("btn-shove")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  shove(state, world);
});
document.getElementById("btn-use")?.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  doInteract();
});

// ── actions ──────────────────────────────────────────────────────────────────

function doInteract(): void {
  if (!interaction) {
    notice(state, "Nothing within reach.", "info");
    return;
  }
  const opened = interact(state, world, interaction);
  if (opened) {
    lootSource = { items: opened };
    ui.openLoot(opened.title, opened.items);
    audio.ui("open");
  }
  interaction = findInteraction(state, world);
  ui.setPrompt(interaction ? interaction.label : null);
}

function equipmentLight(): void {
  const p = state.player;
  const has = p.inv.find((i) => i.id === "flashlight" || i.id === "torch");
  if (!has) {
    notice(state, "You have no light.", "warn");
    return;
  }
  equip(state, has.id);
}

// ── world (re)start ──────────────────────────────────────────────────────────

function rebuild(newSeed?: number): void {
  world = generateWorld(newSeed ?? SEED);
  state = createState(world.start.x, world.start.y);
  seedZombieRng(newSeed ?? SEED);
  renderer.setWorld(world);
  ui.bind(state, world);
  cam.x = state.player.x;
  cam.y = state.player.y;
  lootSource = null;
  deathShown = false;
  mode = "play";
  ui.hideTitle();
  ui.showDeath(false);
  ui.showPause(false);
  ui.closePanel();
  ui.update(state, world, null);
}

function startNewRun(): void {
  audio.unlock();
  rebuild();
  notice(state, "The house is yours. The town is not.", "info");
  notice(state, "Search the kitchen, then the street. Board a window before dark.", "info");
  ui.showHelp(false);
  mode = "play";
}

function continueRun(): void {
  audio.unlock();
  const raw = readSave();
  if (!raw) return startNewRun();
  const loaded = loadSave(raw);
  if (!loaded) return startNewRun();
  state = loaded.state;
  world = loaded.world;
  renderer.setWorld(world);
  ui.bind(state, world);
  cam.x = state.player.x;
  cam.y = state.player.y;
  deathShown = false;
  mode = "play";
  ui.hideTitle();
  ui.showDeath(false);
  notice(state, "You are still here.", "info");
}

function endRunToTitle(): void {
  ui.showTitle(hasSave());
}

// ── loop ─────────────────────────────────────────────────────────────────────

let last = performance.now();
let acc = 0;
const FIXED = 1 / 60;
let frameCount = 0;
let fpsTime = 0;
let fps = 60;
let stepCounter = 0;

function buildInput(): FrameInput {
  let mx = 0;
  let my = 0;
  const k = keys;
  if (k.has("w") || k.has("arrowup")) my -= 1;
  if (k.has("s") || k.has("arrowdown")) my += 1;
  if (k.has("a") || k.has("arrowleft")) mx -= 1;
  if (k.has("d") || k.has("arrowright")) mx += 1;
  if (stick.active) {
    mx += stick.dx;
    my += stick.dy;
  }
  // screen axes → world axes (iso projection is a rotation + squash)
  const wx = (mx + 2 * my) / 2;
  const wy = (2 * my - mx) / 2;
  const len = Math.hypot(wx, wy);
  const aim = renderer.screenToWorldPoint(pointer.x, pointer.y, view);
  return {
    mx: len > 1 ? wx / len : wx,
    my: len > 1 ? wy / len : wy,
    aimX: aim.x,
    aimY: aim.y,
    sprint: k.has("shift"),
    sneak: k.has("control") || k.has("c"),
    attack: pointer.down && !ui.isModalOpen(),
    shove: false,
  };
}

function frame(now: number): void {
  const dt = Math.min(0.06, (now - last) / 1000);
  last = now;
  frameCount++;
  fpsTime += dt;
  if (fpsTime > 0.5) {
    fps = Math.round(frameCount / fpsTime);
    frameCount = 0;
    fpsTime = 0;
  }

  const frozen = mode === "title" || mode === "pause" || mode === "dead";
  if (!frozen && state.player.dead && !deathShown) {
    deathShown = true;
    mode = "dead";
    clearSave();
    ui.showDeath(true, state.player.dead ? `You died of ${state.player.killer}.` : "You died.", ui.deathStats(state), ui.deathLine(state));
    audio.tension(0);
  }

  if (mode === "play") {
    acc += dt;
    let guardSteps = 0;
    while (acc >= FIXED && guardSteps++ < 5) {
      const input = ui.isModalOpen() ? null : buildInput();
      const before = { hp: state.player.hp, attack: state.player.attackCooldown, kills: state.kills };
      step(state, world, input, FIXED);
      stepCounter++;
      acc -= FIXED;
      // audio cues driven by state deltas
      if (state.player.hp < before.hp) audio.hit(false);
      if (state.kills > before.kills) audio.hit(true);
      const moving = Math.hypot(state.player.vx, state.player.vy) > 5;
      if (moving && !state.player.asleep) audio.step(state.player.sprinting);
      if (state.player.attackCooldown > before.attack + 0.2) {
        const hand = state.player.inv.find((i) => i.id === state.player.handId);
        if (hand?.id === "pistol" || hand?.id === "shotgun") audio.shot();
      }
    }
    // camera: follow with a little look-ahead toward the aim
    const aim = renderer.screenToWorldPoint(pointer.x, pointer.y, view);
    const lx = state.player.x + clamp(aim.x - state.player.x, -90, 90) * 0.18;
    const ly = state.player.y + clamp(aim.y - state.player.y, -90, 90) * 0.18;
    cam.x += (lx - cam.x) * Math.min(1, dt * 5);
    cam.y += (ly - cam.y) * Math.min(1, dt * 5);

    interaction = findInteraction(state, world);
    ui.update(state, world, interaction);
    audio.setWeather(state.weather.kind, state.weather.intensity);
    // panic drives the pad; a nearby body gets a groan
    audio.tension(state.player.panic * 0.8 + (1 - state.player.morale) * 0.4);
    const near = state.zombies.reduce((m, z) => (z.state === "dead" ? m : Math.min(m, dist(z.x, z.y, state.player.x, state.player.y))), 1e9);
    if (near < 340) audio.groan(clamp(1 - near / 340, 0, 1));
    if (state.player.panic > 0.55 && stepCounter % 55 === 0) audio.heart();

    if (now - lastSave > 25000) {
      lastSave = now;
      saveGame(state, world);
    }
  } else if (mode === "title") {
    titleTime += dt;
    cam.x = world.start.x + Math.cos(titleTime * 0.08) * 150;
    cam.y = world.start.y + Math.sin(titleTime * 0.06) * 90;
    audio.tension(0.2);
  }

  renderer.render(ctx, state, cam, dt);
  (window as unknown as { __vestige: unknown }).__vestige = {
    state,
    world,
    renderer,
    mode,
    fps,
    steps: stepCounter,
    start: startNewRun,
    doInteract,
    craft,
    attack: (ang: number) => attack(state, world, ang),
    stepOnce: (n = 1) => {
      for (let i = 0; i < n; i++) step(state, world, null, FIXED);
    },
    noise: (r: number) => makeNoise(state, world, state.player.x, state.player.y, r),
    give: (id: string, n = 1) => addItem(state.player.inv, id, n),
    setMode: (m: Mode) => {
      mode = m;
    },
    recipes: RECIPES.length,
    TILE,
    ui,
  };
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

ui.bind(state, world);
ui.showTitle(hasSave());
ui.setPrompt(null);

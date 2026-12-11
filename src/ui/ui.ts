// HUD + panels. DOM for text (crisp at any DPI), canvas for the world.
//
// One rule: the UI never decides game rules. It prints the reason the sim
// returned, and every button calls a sim function passed in by main.

import { clamp } from "../core/util";
import { capacity, carriedWeight, countItem, ITEMS, type Stack } from "../sim/items";
import { moodles as moodleList, SKILL_NAMES, xpToNext, type GameState, type MoodleId, type SkillId } from "../sim/state";
import { gateReason, RECIPES } from "../sim/craft";
import { PROP_DEFS, poiName, TILE, type World } from "../sim/world";
import { surviveLabel } from "../core/util";
import type { Interaction } from "../sim/interact";

const ICONS: Record<MoodleId, string> = {
  hungry: `<path d="M4 3v6a4 4 0 0 0 8 0V3M8 9v8" />`,
  starving: `<path d="M4 3v6a4 4 0 0 0 8 0V3M8 9v8" /><path d="M3 3l-1-1M13 3l1-1" />`,
  thirsty: `<path d="M8 2c3 4 4.5 6 4.5 8a4.5 4.5 0 0 1-9 0C3.5 8 5 6 8 2z" />`,
  parched: `<path d="M8 2c3 4 4.5 6 4.5 8a4.5 4.5 0 0 1-9 0C3.5 8 5 6 8 2z" /><path d="M3 3l-2-1M13 3l2-1" />`,
  tired: `<path d="M4 9a5 5 0 0 1 7-6 6 6 0 0 0 0 12 5 5 0 0 1-7-6z" />`,
  exhausted: `<path d="M4 9a5 5 0 0 1 7-6 6 6 0 0 0 0 12 5 5 0 0 1-7-6z" /><path d="M11 3h3l-3 3h3" />`,
  cold: `<path d="M8 2v5M8 9v5M2 8h5M9 8h5M4 4l2 2M12 4l-2 2M4 12l2-2M12 12l-2-2" />`,
  freezing: `<path d="M8 2v5M8 9v5M2 8h5M9 8h5M4 4l2 2M12 4l-2 2M4 12l2-2M12 12l-2-2" /><circle cx="8" cy="8" r="1.6" />`,
  wet: `<path d="M8 2c2.5 3.5 3.6 5 3.6 6.6a3.6 3.6 0 0 1-7.2 0C4.4 7 5.5 5.5 8 2z" /><path d="M2 12h3M11 12h3" />`,
  bleeding: `<path d="M8 2c2.5 3.5 3.6 5 3.6 6.6a3.6 3.6 0 0 1-7.2 0C4.4 7 5.5 5.5 8 2z" /><path d="M4.2 10.4c1 1 3.4 1 4.4-.6" />`,
  injured: `<circle cx="8" cy="8" r="5.4" /><path d="M5 8h6M8 5v6" />`,
  infected: `<path d="M8 2a3 3 0 0 1 3 3v2a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z" /><path d="M5 12c-1 1-1 2 0 2.4M11 12c1 1 1 2 0 2.4" />`,
  sick: `<path d="M6.5 2h3v3.5a3 3 0 0 1-3 2.5 3 3 0 0 1-3-2.5V3h3z" /><path d="M8 8v6M6 11h4" />`,
  panic: `<circle cx="8" cy="8" r="5.4" /><path d="M8 5v4M8 10.6v.8" />`,
  hopeless: `<circle cx="8" cy="8" r="5.4" /><path d="M5.4 9.6c1.5-1.2 3.7-1.2 5.2 0M5.8 6.2l1 1M10.2 6.2l-1 1" />`,
  wetndark: `<path d="M8 2c2.5 3.5 3.6 5 3.6 6.6a3.6 3.6 0 0 1-7.2 0C4.4 7 5.5 5.5 8 2z" />`,
};

function icon(id: MoodleId, sev: number): string {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" class="sev${sev}">${ICONS[id] ?? ICONS.panic}</svg>`;
}

export type PanelTab = "bag" | "skills";

export interface UiHooks {
  onUse(stack: Stack): void;
  onEquip(id: string): void;
  onDrop(stack: Stack): void;
  onTake(stack: Stack): void;
  onTakeAll(): void;
  onCraft(id: string): void;
  onClose(): void;
  onSleep(): void;
  onNewGame(): void;
  onContinue(): void;
  onResume(): void;
  onSave(): void;
  onQuit(): void;
  onShowHelp(): void;
  onTabChat?: never;
}

export class Ui {
  private lastNoteId = 0;
  private toastHost: HTMLElement;
  private moodleHost: HTMLElement;
  private promptHost: HTMLElement;
  private promptKey: HTMLElement;
  private promptLabel: HTMLElement;
  private panelWrap: HTMLElement;
  private panelTitle: HTMLElement;
  private panelBody: HTMLElement;
  private panelFoot: HTMLElement;
  private panelTabs: HTMLElement;
  private title: HTMLElement;
  private pause: HTMLElement;
  private death: HTMLElement;
  private help: HTMLElement;
  private dailyEl: HTMLElement;
  private timeEl: HTMLElement;
  private phaseEl: HTMLElement;
  private weatherEl: HTMLElement;
  private sunFill: HTMLElement;
  private placeName: HTMLElement;
  private placeSub: HTMLElement;
  private handName: HTMLElement;
  private handSub: HTMLElement;
  private handIcon: HTMLElement;
  private staminaFill: HTMLElement;
  private hpFill: HTMLElement;
  private moodleSig = "";
  private panelSig = "";
  private openKind: "none" | "bag" | "loot" | "build" | "journal" | "help" = "none";
  private lootTitle = "";
  private lootItems: Stack[] = [];
  private tab: PanelTab = "bag";
  private hooks: UiHooks;
  private state: GameState | null = null;
  private world: World | null = null;

  constructor(hooks: UiHooks) {
    this.hooks = hooks;
    const q = (id: string) => document.getElementById(id) as HTMLElement;
    this.toastHost = q("toasts");
    this.moodleHost = q("moodles");
    this.promptHost = q("prompt");
    this.promptKey = q("promptkey");
    this.promptLabel = q("promptlabel");
    this.panelWrap = q("panel-wrap");
    this.panelTitle = q("panel-title");
    this.panelBody = q("panel-body");
    this.panelFoot = q("panel-foot");
    this.panelTabs = q("panel-tabs");
    this.title = q("title");
    this.pause = q("pause");
    this.death = q("death");
    this.help = q("help");
    this.dailyEl = q("daynum");
    this.timeEl = q("time");
    this.phaseEl = q("phase");
    this.weatherEl = q("weather");
    this.sunFill = q("sunfill");
    this.placeName = q("placename");
    this.placeSub = q("placesub");
    this.handName = q("handname");
    this.handSub = q("handsub");
    this.handIcon = q("handicon");
    this.staminaFill = q("staminafill");
    this.hpFill = q("hpfill");

    q("btn-new").onclick = () => hooks.onNewGame();
    q("btn-continue").onclick = () => hooks.onContinue();
    q("btn-help").onclick = () => this.showHelp(true);
    q("btn-help-close").onclick = () => this.showHelp(false);
    q("btn-resume").onclick = () => hooks.onResume();
    q("btn-save").onclick = () => hooks.onSave();
    q("btn-quit").onclick = () => hooks.onQuit();
    q("btn-help2").onclick = () => this.showHelp(true);
    q("btn-again").onclick = () => hooks.onNewGame();
    q("panel-close").onclick = () => this.closePanel();
    this.panelWrap.addEventListener("click", (e) => {
      if (e.target === this.panelWrap) this.closePanel();
    });
  }

  bind(state: GameState, world: World): void {
    this.state = state;
    this.world = world;
  }

  hideTitle(): void {
    this.title.classList.add("hidden");
  }
  showTitle(hasSave: boolean): void {
    this.title.classList.remove("hidden");
    const c = document.getElementById("btn-continue") as HTMLButtonElement;
    c.disabled = !hasSave;
    c.style.opacity = hasSave ? "1" : "0.4";
  }
  showPause(on: boolean): void {
    this.pause.classList.toggle("hidden", !on);
  }
  showDeath(on: boolean, cause = "", stats: Array<[string, string]> = [], line = ""): void {
    this.death.classList.toggle("hidden", !on);
    if (!on) return;
    (document.getElementById("death-cause") as HTMLElement).textContent = cause;
    const host = document.getElementById("death-stats") as HTMLElement;
    host.innerHTML = stats.map(([k, v]) => `<div><div class="label">${k}</div><div class="val">${v}</div></div>`).join("");
    (document.getElementById("death-line") as HTMLElement).textContent = line;
  }
  showHelp(on: boolean): void {
    this.help.classList.toggle("hidden", !on);
    if (on) this.pause.classList.add("hidden");
  }

  toast(text: string, tone: string): void {
    const el = document.createElement("div");
    el.className = `toast ${tone}`;
    el.textContent = text;
    this.toastHost.appendChild(el);
    while (this.toastHost.children.length > 4) this.toastHost.firstChild?.remove();
    setTimeout(() => el.classList.add("fade"), 3600);
    setTimeout(() => el.remove(), 4200);
  }

  setPrompt(label: string | null, key = "E"): void {
    if (!label) {
      this.promptHost.classList.add("hidden");
      return;
    }
    this.promptHost.classList.remove("hidden");
    this.promptKey.textContent = key;
    this.promptLabel.textContent = label;
  }

  update(s: GameState, w: World, inter: Interaction | null): void {
    this.state = s;
    this.world = w;
    const p = s.player;
    // clock
    const total = Math.floor(s.clock);
    const hh = Math.floor(total / 60) % 24;
    const mm = total % 60;
    this.dailyEl.textContent = `Day ${s.day}`;
    this.timeEl.textContent = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    this.phaseEl.textContent = hh < 5 ? "night" : hh < 8 ? "dawn" : hh < 11 ? "morning" : hh < 16 ? "afternoon" : hh < 19 ? "evening" : hh < 22 ? "dusk" : "night";
    this.weatherEl.textContent = s.weather.kind;
    this.sunFill.style.width = `${clamp((s.clock / 1440) * 100, 0, 100)}%`;
    this.placeName.textContent = poiName(w, p.x, p.y);
    const b = w.buildings.find((q) => q.x * TILE <= p.x && q.y * TILE <= p.y && (q.x + q.w) * TILE >= p.x && (q.y + q.h) * TILE >= p.y);
    this.placeSub.textContent = b ? b.name : p.inside >= 0 ? "indoors" : "the street";

    // moodles (signature diff keeps DOM churn near zero)
    const list = moodleList(s);
    const sig = list.map((m) => `${m.id}${m.sev}`).join(",");
    if (sig !== this.moodleSig) {
      this.moodleSig = sig;
      this.moodleHost.innerHTML = list
        .map((m) => `<div class="moodle">${icon(m.id, m.sev)}<span>${m.label}</span></div>`)
        .join("");
    }

    // hand + bars
    const hand = p.inv.find((i) => i.id === p.handId);
    const def = hand ? ITEMS[hand.id] : undefined;
    this.handName.textContent = def ? def.name : "Bare hands";
    const cond = hand?.cond ?? 1;
    const icons: Record<string, string> = { crowbar: "⛏", axe: "🪓", bat: "🏏", knife: "🔪", hammer: "🔨", pistol: "🔫", shotgun: "🔫", spear: "🗡", nailbat: "🏏" };
    this.handIcon.textContent = def ? icons[def.id] ?? "✋" : "✋";
    this.handSub.textContent = def
      ? def.weapon
        ? `${def.weapon.kind} · ${Math.round(cond * 100)}% condition`
        : def.desc ?? def.cat
      : p.lightId
        ? "flashlight on"
        : "nothing equipped";
    this.staminaFill.style.width = `${p.stamina}%`;
    this.hpFill.style.width = `${clamp((p.hp / p.maxHp) * 100, 0, 100)}%`;

    // prompt
    this.setPrompt(inter ? inter.label : null, "E");

    // notes → toasts
    for (const n of s.notes) {
      if (n.id <= this.lastNoteId) continue;
      this.lastNoteId = n.id;
      this.toast(n.text, n.tone);
    }

    // Live panels refresh only when their data moved. Rebuilding the bag's DOM
    // every frame stole clicks and burned ~2 ms a frame for nothing.
    if (this.openKind !== "none") {
      const sig = this.panelSignature(s);
      if (sig !== this.panelSig) {
        this.panelSig = sig;
        if (this.openKind === "bag") this.tab === "bag" ? this.renderBag() : this.renderSkills();
        else if (this.openKind === "loot") this.renderLoot();
        else if (this.openKind === "build") this.renderBuild();
      }
    }
  }

  private panelSignature(s: GameState): string {
    if (this.openKind === "loot") return "loot:" + this.lootItems.map((i) => i.id + i.n).join(",");
    if (this.openKind === "bag") return "bag:" + this.tab + ":" + s.player.inv.map((i) => `${i.id}${i.n}${Math.round((i.cond ?? -1) * 50)}${Math.round((i.charge ?? -1) * 50)}`).join(",") + ":" + Math.round(carriedWeight(s.player.inv) * 10);
    if (this.openKind === "build") return "build:" + s.player.inv.map((i) => `${i.id}${i.n}`).join(",") + ":" + Math.round(s.player.x / 32) + "," + Math.round(s.player.y / 32);
    return "x";
  }

  isPanelOpen(): boolean {
    return this.openKind !== "none" && this.openKind !== "help";
  }
  isHelpOpen(): boolean {
    return this.openKind === "help" || !this.help.classList.contains("hidden");
  }
  isModalOpen(): boolean {
    return this.isPanelOpen() || !this.pause.classList.contains("hidden") || !this.death.classList.contains("hidden") || !this.help.classList.contains("hidden") || !this.title.classList.contains("hidden");
  }

  closePanel(): void {
    this.openKind = "none";
    this.panelWrap.classList.add("hidden");
    this.hooks.onClose();
  }

  private openPanel(kind: "bag" | "loot" | "build" | "journal", title: string): void {
    this.openKind = kind;
    this.panelSig = "";
    this.panelWrap.classList.remove("hidden");
    this.panelTitle.textContent = title;
    this.panelTabs.innerHTML = "";
    this.panelFoot.innerHTML = "";
  }

  openBag(): void {
    if (!this.state) return;
    this.openPanel("bag", "Bag");
    const tabs = document.createElement("div");
    tabs.className = "panel-tabs";
    for (const t of ["bag", "skills"] as const) {
      const el = document.createElement("div");
      el.className = `tab ${this.tab === t ? "active" : ""}`;
      el.textContent = t === "bag" ? "Pack" : "Skills";
      el.onclick = () => {
        this.tab = t;
        this.openBag();
      };
      tabs.appendChild(el);
    }
    this.panelTabs.replaceChildren(tabs);
    if (this.tab === "bag") this.renderBag();
    else this.renderSkills();
  }

  private renderBag(): void {
    const s = this.state;
    if (!s) return;
    const p = s.player;
    const weight = carriedWeight(p.inv);
    const cap = capacity(p);
    const rows = p.inv
      .slice()
      .sort((a, b) => (ITEMS[a.id]?.cat ?? "").localeCompare(ITEMS[b.id]?.cat ?? "") || a.id.localeCompare(b.id))
      .map((st) => {
        const d = ITEMS[st.id];
        if (!d) return "";
        const equipped = p.handId === st.id ? " · in hand" : p.lightId === st.id ? " · on" : "";
        const cond = st.cond !== undefined ? ` · ${Math.round(st.cond * 100)}%` : "";
        const charge = st.charge !== undefined ? ` · ${Math.round(st.charge * 100)}%` : "";
        const usable = d.food !== undefined || d.thirst !== undefined || d.stopsBleed || d.curesInfection !== undefined || d.heal || d.light || d.id === "battery";
        const equippable = !!d.weapon || d.tag === "hammer";
        return `<div class="row">
          <div><div class="name">${d.name}${st.n > 1 ? ` ×${st.n}` : ""}</div>
            <div class="sub">${d.w.toFixed(2)} kg · ${d.cat}${cond}${charge}${equipped}</div></div>
          <div>${usable ? `<button data-use="${st.id}">Use</button>` : ""}
            ${equippable ? `<button data-equip="${st.id}" class="${p.handId === st.id ? "primary" : ""}">${p.handId === st.id ? "Stow" : "Hold"}</button>` : ""}</div>
          <div><button class="danger" data-drop="${st.id}">Drop</button></div>
        </div>`;
      })
      .join("");
    this.panelBody.innerHTML = `
      <div class="statline"><span class="label">Carried</span><span class="val">${weight.toFixed(1)} / ${cap.toFixed(1)} kg</span></div>
      <div class="bar2" style="margin:6px 0 14px"><i style="width:${clamp((weight / cap) * 100, 0, 100)}%"></i></div>
      ${rows || `<div class="empty">Your bag is empty.</div>`}`;
    this.panelFoot.innerHTML = `<span>${p.lightId ? "Light: " + ITEMS[p.lightId]?.name : "Light: off"}</span><span>${surviveLabel(s.survived)}</span>`;
    this.panelBody.querySelectorAll("button").forEach((el) => {
      const b = el as HTMLButtonElement;
      const use = b.dataset.use;
      const equip = b.dataset.equip;
      const drop = b.dataset.drop;
      b.onclick = () => {
        if (use) {
          const st = p.inv.find((i) => i.id === use);
          if (st) this.hooks.onUse(st);
        } else if (equip) this.hooks.onEquip(equip);
        else if (drop) {
          const st = p.inv.find((i) => i.id === drop);
          if (st) this.hooks.onDrop(st);
        }
        this.renderBag();
      };
    });
  }

  private renderSkills(): void {
    const s = this.state;
    if (!s) return;
    const ids: SkillId[] = ["blunt", "blade", "firearm", "axe", "craft", "fitness"];
    this.panelBody.innerHTML = ids
      .map((id) => {
        const lvl = s.skills[id];
        const xp = s.skills.xp[id];
        const need = xpToNext(lvl);
        const pct = lvl >= 10 ? 100 : clamp((xp / need) * 100, 0, 100);
        const bonus = id === "craft" ? `faster, better building` : id === "fitness" ? `stamina · ${Math.round(lvl * 3)}% damage resist` : `+${Math.round(lvl * 9)}% damage`;
        return `<div class="statline"><span class="label">${SKILL_NAMES[id]}</span><span class="val">level ${lvl}</span></div>
          <div class="bar2" style="margin:4px 0 10px"><i style="width:${pct}%"></i></div>
          <div class="sub" style="margin-bottom:10px;color:var(--ink-faint)">${bonus}</div>`;
      })
      .join("");
    this.panelFoot.innerHTML = `<span>${s.kills} put down</span><span>${s.stats.looted} places searched</span>`;
  }

  openLoot(title: string, items: Stack[]): void {
    this.openPanel("loot", title);
    this.lootTitle = title;
    this.lootItems = items;
    this.renderLoot();
  }

  setLootItems(items: Stack[]): void {
    this.lootItems = items;
    this.renderLoot();
  }

  private renderLoot(): void {
    if (this.openKind !== "loot") return;
    const rows = this.lootItems
      .map((st) => {
        const d = ITEMS[st.id];
        if (!d) return "";
        return `<div class="row">
          <div><div class="name">${d.name}${st.n > 1 ? ` ×${st.n}` : ""}</div><div class="sub">${d.w.toFixed(2)} kg · ${d.cat}</div></div>
          <div><button data-take="${st.id}" class="primary">Take</button></div><div></div>
        </div>`;
      })
      .join("");
    this.panelBody.innerHTML = rows || `<div class="empty">Nothing worth carrying.</div>`;
    this.panelFoot.innerHTML = `<span>${this.lootItems.length} stacks</span><button class="menu-btn" style="min-width:0;padding:6px 14px;font-size:11px" id="take-all">Take all</button>`;
    this.panelBody.querySelectorAll("[data-take]").forEach((el) => {
      const id = (el as HTMLElement).dataset.take as string;
      (el as HTMLButtonElement).onclick = () => {
        const st = this.lootItems.find((i) => i.id === id);
        if (st) this.hooks.onTake(st);
      };
    });
    const all = document.getElementById("take-all");
    if (all) all.onclick = () => this.hooks.onTakeAll();
  }

  openBuild(): void {
    if (!this.state || !this.world) return;
    this.openPanel("build", "Build");
    this.renderBuild();
  }

  private renderBuild(): void {
    if (!this.state || !this.world) return;
    const s = this.state;
    const w = this.world;
    const rows = RECIPES.map((r) => {
      const reason = gateReason(s, w, r);
      const cost = Object.entries(r.cost)
        .map(([id, n]) => {
          const have = countItem(s.player.inv, id);
          return `<span style="color:${have >= n ? "var(--ink-dim)" : "var(--danger)"}">${n}× ${ITEMS[id]?.name ?? id}</span>`;
        })
        .join(" · ");
      const tools = (r.tools ?? []).map((t) => `needs ${ITEMS[t]?.name ?? t}`).join(" · ");
      return `<div class="recipe">
        <div><div class="name">${r.name}</div>
          <div class="cost">${cost}${tools ? " · " + tools : ""}${r.fire ? " · needs a fire" : ""}</div>
          <div class="sub" style="color:var(--ink-faint)">${r.desc}</div>
          ${reason ? `<div class="reason">${reason}</div>` : ""}</div>
        <div class="craft"><button data-craft="${r.id}" class="${reason ? "" : "primary"}" ${reason ? "disabled" : ""}>Make</button></div>
      </div>`;
    }).join("");
    this.panelBody.innerHTML = rows;
    this.panelFoot.innerHTML = `<span>Stand next to a door to barricade it</span><span>${s.stats.crafted} made</span>`;
    this.panelBody.querySelectorAll("[data-craft]").forEach((el) => {
      const id = (el as HTMLElement).dataset.craft as string;
      (el as HTMLButtonElement).onclick = () => {
        this.hooks.onCraft(id);
        this.renderBuild();
      };
    });
  }

  openJournal(): void {
    if (!this.state) return;
    const s = this.state;
    this.openPanel("journal", "Journal");
    const notes = s.notes.filter((n) => n.text.length > 40);
    this.panelBody.innerHTML =
      `<div class="note-entry"><div class="title">Day ${s.day} — ${surviveLabel(s.survived)}</div>
        <div class="body">${s.kills} dead put down. ${s.stats.looted} houses and cars searched. ${s.stats.crafted} things built.</div>
        <div class="when">${s.weather.kind} · morale ${Math.round(s.player.morale * 100)}%</div></div>` +
      (s.lore.length
        ? s.lore.map((l) => `<div class="note-entry"><div class="body" style="font-style:italic">${l}</div></div>`).join("")
        : `<div class="empty">You have not read anything worth keeping.</div>`);
    this.panelFoot.innerHTML = `<span>${notes.length} recent events</span><span>${s.stats.bites} bites</span>`;
  }

  /** Death screen copy, written once and reused. */
  deathStats(s: GameState): Array<[string, string]> {
    return [
      ["Survived", surviveLabel(s.survived)],
      ["Days", `${s.day}`],
      ["Put down", `${s.kills}`],
      ["Places searched", `${s.stats.looted}`],
      ["Things built", `${s.stats.crafted}`],
      ["Bites taken", `${s.stats.bites}`],
    ];
  }

  deathLine(s: GameState): string {
    const lines = [
      "The house is quiet again. The dust settles where you stood.",
      "Somebody will find the boards you nailed up, and understand.",
      "The town keeps its doors. It always did.",
      "It ends the way it began: alone, and slowly.",
    ];
    return lines[(s.kills + s.day) % lines.length] as string;
  }

  propName(kind: string): string {
    return PROP_DEFS[kind as keyof typeof PROP_DEFS]?.name ?? kind;
  }
}

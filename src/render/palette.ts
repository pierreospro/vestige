// One colour table drives every sprite, wall and overlay. Muted, dusty hues
// with cool shadows and warm accents — a quiet apocalypse, not a gore fest.

export const P = {
  // ground
  grass: "#7a9a5e",
  grassDark: "#587448",
  grassLight: "#a3bf7f",
  grassDry: "#a09a63",
  dirt: "#8e7452",
  dirtDark: "#6d573e",
  gravel: "#6f6a60",
  road: "#5a5b61",
  roadDark: "#3b3b40",
  roadLight: "#5b5b60",
  paint: "#b6ad8f",
  sidewalk: "#a8a496",
  concrete: "#8d8a80",
  water: "#33566b",
  waterDeep: "#223c4c",
  waterLight: "#5d8797",
  shore: "#7b7355",
  crop: "#8a7f47",
  rubble: "#5f5a51",

  // structures
  wood: "#87694d",
  woodDark: "#55412e",
  woodLight: "#9c8160",
  plank: "#9a7f5c",
  plaster: "#c2b8a0",
  plasterDark: "#8d8571",
  brick: "#a26a56",
  brickDark: "#6d453a",
  siding: "#9aa08f",
  sidingDark: "#656a61",
  roof: "#4a4a52",
  roofDark: "#33333a",
  roofLight: "#5f5f69",
  metal: "#6d7276",
  metalDark: "#4a4f53",
  glass: "#7e9aa4",
  glassLit: "#c9b483",
  doorWood: "#6a4f36",
  interiorFloor: "#6d5540",
  tileFloor: "#8a8578",
  rug: "#7c4a45",
  rugDark: "#5d3634",

  // nature
  trunk: "#4e3d2d",
  trunkLight: "#65503a",
  leaf: "#4c6a44",
  leafLight: "#6d8f58",
  leafDark: "#3a5238",
  pine: "#3d5a45",
  pineLight: "#527758",
  bush: "#4c6a42",
  flower: "#b98a86",
  rock: "#6b6862",
  rockLight: "#84817a",

  // bodies
  skin: "#c09a76",
  skinShade: "#a17b5b",
  zombieSkin: "#93a081",
  zombieSkinDark: "#6d7a62",
  zombieBlood: "#4a1d1f",
  hair: "#3b2c22",
  hairGrey: "#8e8578",
  coat: "#4e5a52",
  coatLight: "#66756a",
  coatDark: "#37403a",
  jeans: "#3f4a56",
  jeansDark: "#2e3740",
  bag: "#6b513a",

  blood: "#581c1c",
  bloodDark: "#3a1113",

  // light + ui
  lamp: "#ffcf8a",
  fire: "#ff9a4d",
  moon: "#9fb6d8",
  ink: "#e9e3d5",
  inkDim: "#b6ae9c",
  accent: "#c8a15c",
  danger: "#b8543f",
  good: "#7fa35e",
} as const;

export type PaletteKey = keyof typeof P;

/** Multiply two hex colours (used to shade a base colour without new entries). */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
  const b = Math.min(255, Math.round((n & 255) * k));
  return `rgb(${r},${g},${b})`;
}

export function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Sun / ambient tint for a given hour (0..24). */
export interface Grade {
  /** darkness overlay colour and strength */
  night: number;
  nightTint: string;
  /** warm or cool wash over the whole frame */
  wash: string;
  washA: number;
  /** ambient multiplier for sprites */
  ambient: number;
  sunAngle: number;
}

export function gradeAt(hour: number): Grade {
  const h = ((hour % 24) + 24) % 24;
  // key frames: 0 deep night, 5.5 first light, 7 morning, 12 noon, 18.5 golden, 20.5 dusk, 22.5 night
  const keys: Array<[number, number, string, string, number, number]> = [
    // hour, night, nightTint, wash, washA, ambient
    [0, 0.72, "#0a1220", "#1a2740", 0.30, 0.62],
    [4.6, 0.70, "#0a1220", "#243149", 0.26, 0.64],
    [6.0, 0.42, "#152238", "#c98b5e", 0.22, 0.80],
    [7.6, 0.06, "#1b2536", "#ffd9a8", 0.10, 0.98],
    [12, 0.0, "#1b2536", "#fff0cf", 0.04, 1.0],
    [16.5, 0.0, "#1b2536", "#ffe2b0", 0.08, 1.0],
    [18.6, 0.10, "#1d2136", "#ff9b58", 0.24, 0.94],
    [20.2, 0.40, "#121c30", "#a35f48", 0.22, 0.82],
    [21.6, 0.64, "#0c1424", "#2a3550", 0.22, 0.70],
    [24, 0.72, "#0a1220", "#1a2740", 0.30, 0.62],
  ];
  let i = 0;
  while (i < keys.length - 2 && h > (keys[i + 1] as [number, number, string, string, number, number])[0]) i++;
  const a = keys[i] as [number, number, string, string, number, number];
  const b = keys[i + 1] as [number, number, string, string, number, number];
  const t = Math.min(1, Math.max(0, (h - a[0]) / (b[0] - a[0] || 1)));
  const mix = (u: number, v: number) => u + (v - u) * t;
  return {
    night: mix(a[1], b[1]),
    nightTint: t < 0.5 ? a[2] : b[2],
    wash: t < 0.5 ? a[3] : b[3],
    washA: mix(a[4], b[4]),
    ambient: mix(a[5], b[5]),
    sunAngle: ((h - 6) / 12) * Math.PI,
  };
}

export const WEATHER_TINT: Record<string, { wash: string; a: number; dark: number }> = {
  clear: { wash: "#ffe7c0", a: 0.03, dark: 0 },
  overcast: { wash: "#8e9aa8", a: 0.10, dark: 0.06 },
  rain: { wash: "#6d7f90", a: 0.16, dark: 0.12 },
  storm: { wash: "#4d5d70", a: 0.22, dark: 0.20 },
  fog: { wash: "#a9b3b4", a: 0.20, dark: 0.02 },
};

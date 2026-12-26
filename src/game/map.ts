// Seeded island: terrain, buildings, cover and loot spots. Host and joiners build the same map from the seed.
import type { Item } from './data';
import { STATION_RECTS } from './nav';
import { WEAPON_IDS, WEAPONS, AMMO_PACK } from './data';

export const HALF = 420; // playable area is -HALF..HALF

export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box (rotated by angle) or upright cylinder when r > 0. */
export interface Solid {
  x: number; z: number; hx: number; hz: number; r: number; cos: number; sin: number;
  y0: number; y1: number; hp: number; kind: 'wall' | 'roof' | 'tree' | 'rock' | 'crate' | 'shield' | 'car'; id: number; color?: string;
}
export interface Place { name: string; x: number; z: number; r: number; houses: number; }
export const PLACES: Place[] = [
  { name: 'Harbor Town', x: -250, z: 230, r: 75, houses: 14 },
  { name: 'Old Mill', x: 230, z: 250, r: 55, houses: 7 },
  { name: 'Central Yard', x: 0, z: 0, r: 80, houses: 16 },
  { name: 'Red Farms', x: -260, z: -120, r: 65, houses: 8 },
  { name: 'Radar Hill', x: 240, z: -230, r: 55, houses: 7 },
  { name: 'Sunset Village', x: 40, z: -280, r: 65, houses: 11 },
  { name: 'Quarry', x: 270, z: 20, r: 50, houses: 6 },
];
export interface Loot { id: number; x: number; z: number; y: number; item: Item; taken: boolean; }

export const SKIRMISH_CENTER = { x: 0, z: 0 };

let flat = false;
/** The station has a level deck; the island has hills. */
export const setFlat = (v: boolean) => { flat = v; };

export function rawHeight(x: number, z: number) {
  const h = 7 + Math.sin(x * 0.011) * Math.cos(z * 0.013) * 7 + Math.sin((x + z) * 0.023) * 2.5 + Math.cos((x - z) * 0.006) * 4;
  const edge = Math.max(0, Math.hypot(x, z) - 390) / 80;
  return h - edge * edge * 22;
}

/** Terrain flattened inside each settlement so buildings sit level. */
export function height(x: number, z: number) {
  if (flat) return 0;
  let h = rawHeight(x, z);
  for (const p of PLACES) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d >= p.r + 30) continue;
    const flat = Math.max(1.5, rawHeight(p.x, p.z));
    const k = d <= p.r ? 1 : 1 - (d - p.r) / 30;
    h += (flat - h) * k;
  }
  return h;
}

export function randomLoot(r: () => number, rich = false): Item[] {
  const roll = r();
  if (roll < (rich ? 0.6 : 0.4)) {
    const pool = rich ? ['rifle', 'carbine', 'dmr', 'sniper', 'lmg', 'shotgun'] : WEAPON_IDS.filter((id) => id !== 'fists');
    const id = pool[Math.floor(r() * pool.length)];
    const ammo = WEAPONS[id].ammo!;
    return [{ kind: 'gun', id, n: 1 }, { kind: 'ammo', id: ammo, n: AMMO_PACK[ammo] * 2 }];
  }
  const table: Item[] = [
    { kind: 'medkit', n: 2 }, { kind: 'drink', n: 1 }, { kind: 'nade', n: 2 }, { kind: 'smoke', n: 1 }, { kind: 'wall', n: 2 },
    { kind: 'vest', n: rich ? 3 : 1 + Math.floor(r() * 2) }, { kind: 'helmet', n: rich ? 3 : 1 + Math.floor(r() * 2) },
    { kind: 'scope', n: 1 }, { kind: 'bag', n: 1 }, { kind: 'ammo', id: 'light', n: 40 }, { kind: 'ammo', id: 'rifle', n: 40 }, { kind: 'wall', n: 1 }, { kind: 'medkit', n: 1 },
  ];
  return [table[Math.floor(r() * table.length)]];
}

export function buildMap(seed: number) {
  const r = seeded(seed);
  const solids: Solid[] = [];
  const loot: Loot[] = [];
  const cars: { x: number; z: number; heading: number }[] = [];
  const houses: { x: number; z: number; w: number; d: number; color: string }[] = [];
  let id = 1;
  const box = (x: number, z: number, hx: number, hz: number, y0: number, y1: number, kind: Solid['kind'], color?: string) =>
    solids.push({ x, z, hx, hz, r: 0, cos: 1, sin: 0, y0, y1, hp: 0, kind, id: id++, color });
  const round = (x: number, z: number, rad: number, tall: number, kind: Solid['kind']) => {
    const y = height(x, z);
    solids.push({ x, z, hx: rad, hz: rad, r: rad, cos: 1, sin: 0, y0: y - 1, y1: y + tall, hp: 0, kind, id: id++ });
  };
  const drop = (x: number, z: number, rich = false) => {
    for (const [i, item] of randomLoot(r, rich).entries()) loot.push({ id: id++, x: x + i * 0.9, z, y: height(x, z), item, taken: false });
  };

  const colors = ['#c9b79c', '#a9c0c9', '#c98f7a', '#b5c29a', '#d6cfc0', '#9a9fb5'];
  for (const p of PLACES) {
    let made = 0;
    for (let tries = 0; made < p.houses && tries < 300; tries++) {
      const w = 7 + r() * 7, d = 7 + r() * 6;
      const a = r() * Math.PI * 2, dist = Math.sqrt(r()) * p.r * 0.92;
      const x = p.x + Math.cos(a) * dist, z = p.z + Math.sin(a) * dist;
      if (houses.some((h) => Math.abs(h.x - x) < (h.w + w) / 2 + 4 && Math.abs(h.z - z) < (h.d + d) / 2 + 4)) continue;
      made++;
      const y = height(x, z), color = colors[Math.floor(r() * colors.length)];
      houses.push({ x, z, w, d, color });
      const door = Math.floor(r() * 4), top = y + 3.4, t = 0.2, gap = 1.1;
      // Each side is one wall, or two halves around a doorway. A second door faces the first.
      for (let side = 0; side < 4; side++) {
        const alongX = side % 2 === 0, len = (alongX ? w : d) / 2;
        const cx = x + (alongX ? 0 : side === 1 ? w / 2 : -w / 2), cz = z + (alongX ? (side === 0 ? d / 2 : -d / 2) : 0);
        const hasDoor = side === door || side === (door + 2) % 4;
        for (const [from, to] of hasDoor ? [[-len, -gap], [gap, len]] : [[-len, len]]) {
          const mid = (from + to) / 2, half = (to - from) / 2;
          box(cx + (alongX ? mid : 0), cz + (alongX ? 0 : mid), alongX ? half : t, alongX ? t : half, y - 0.5, top, 'wall', color);
        }
        if (hasDoor) box(cx, cz, alongX ? gap : t, alongX ? t : gap, y + 2.4, top, 'wall', color);
      }
      box(x, z, w / 2 + 0.3, d / 2 + 0.3, top, top + 0.25, 'roof', '#6b4a3a');
      drop(x - w * 0.22, z - d * 0.2);
      if (r() < 0.65) drop(x + w * 0.2, z + d * 0.22);
    }
    for (let i = 0; i < p.houses; i++) {
      const x = p.x + (r() - 0.5) * p.r * 2, z = p.z + (r() - 0.5) * p.r * 2;
      if (houses.some((h) => Math.abs(h.x - x) < h.w / 2 + 2 && Math.abs(h.z - z) < h.d / 2 + 2)) continue;
      const y = height(x, z);
      box(x, z, 0.8, 0.8, y - 0.3, y + 1.3, 'crate', '#8a6236');
    }
    cars.push({ x: p.x + p.r * 0.75, z: p.z - p.r * 0.75, heading: r() * 6 });
  }

  const clear = (x: number, z: number) => PLACES.every((p) => Math.hypot(x - p.x, z - p.z) > p.r) && height(x, z) > 0.8;
  for (let i = 0, made = 0; made < 750 && i < 3000; i++) {
    const x = (r() - 0.5) * HALF * 2, z = (r() - 0.5) * HALF * 2;
    if (!clear(x, z)) continue;
    made++;
    if (r() < 0.78) round(x, z, 0.45, 6, 'tree');
    else round(x, z, 1 + r() * 1.3, 1.2 + r(), 'rock');
  }
  for (let i = 0; i < 70; i++) {
    const x = (r() - 0.5) * HALF * 1.8, z = (r() - 0.5) * HALF * 1.8;
    if (height(x, z) > 0.8) drop(x, z);
  }
  return { seed, solids, loot, cars, houses, nextId: id };
}
export type GameMap = ReturnType<typeof buildMap>;

export function stationMap(seed: number): GameMap {
  let id = 1;
  const solids: Solid[] = STATION_RECTS.map(([x0, x1, z0, z1]) => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, r: 0, cos: 1, sin: 0, y0: -1, y1: 7, hp: 0, kind: 'wall', id: id++ }));
  return { seed, solids, loot: [], cars: [], houses: [], nextId: id };
}

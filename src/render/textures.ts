// Surfaces: CC0 photo textures when the build fetched them, otherwise generated here.
import * as THREE from 'three';
import { assetUrl } from './asset';

export type Slot = 'grass' | 'dry' | 'dirt' | 'sand' | 'rock' | 'bark' | 'plaster' | 'planks' | 'roof' | 'metal' | 'fabric' | 'concrete';
export interface Surface { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap?: THREE.Texture; roughness: number; }

const photo = new Map<string, Surface>();
const cache = new Map<Slot, Surface>();

function setup(t: THREE.Texture, color: boolean) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Reads assets/manifest.json. Anything missing or broken silently falls back to the generated version. */
export async function loadAssets() {
  try {
    const res = await fetch(assetUrl('assets/manifest.json'));
    if (!res.ok) return;
    const list = (await res.json()) as Record<string, { color: string; normal: string; rough?: string }>;
    const loader = new THREE.TextureLoader();
    await Promise.all(Object.entries(list).map(async ([slot, f]) => {
      try {
        const [map, normalMap, rough] = await Promise.all([f.color, f.normal, f.rough].map((u) => (u ? loader.loadAsync(assetUrl('assets/' + u)) : undefined)));
        photo.set(slot, { map: setup(map!, true), normalMap: setup(normalMap!, false), roughnessMap: rough && setup(rough, false), roughness: 1 });
      } catch { /* keep the generated surface */ }
    }));
  } catch { /* no manifest */ }
}

// Value noise that wraps at `period`, so every texture tiles without seams.
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function noise(u: number, v: number, period: number) {
  const x = u * period, y = v * period, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const h = (a: number, b: number) => hash(((a % period) + period) % period + period, ((b % period) + period) % period);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  return (h(ix, iy) * (1 - sx) + h(ix + 1, iy) * sx) * (1 - sy) + (h(ix, iy + 1) * (1 - sx) + h(ix + 1, iy + 1) * sx) * sy;
}
function fbm(u: number, v: number, base: number, oct = 4) {
  let s = 0, a = 0.5;
  for (let i = 0; i < oct; i++, a *= 0.5) s += noise(u, v, base << i) * a;
  return s / (1 - a * 2);
}

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => { t = Math.max(0, Math.min(1, t)); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
const shade = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

/** Each recipe returns colour plus a height used to derive the normal map. */
const RECIPES: Record<Slot, { rough: number; bump: number; f: (u: number, v: number) => [RGB, number] }> = {
  grass: { rough: 0.95, bump: 2.5, f: (u, v) => { const n = fbm(u, v, 8), b = fbm(u * 1, v, 64, 2); return [shade(mix([52, 78, 28], [112, 132, 52], n * 1.6 - 0.3), 0.65 + b * 0.7), b]; } },
  dry: { rough: 0.95, bump: 2.5, f: (u, v) => { const n = fbm(u, v, 8), b = fbm(u, v, 64, 2); return [shade(mix([104, 104, 50], [163, 146, 84], n * 1.6 - 0.3), 0.65 + b * 0.7), b]; } },
  dirt: { rough: 1, bump: 3, f: (u, v) => { const n = fbm(u, v, 6), p = noise(u, v, 48); const stone = p > 0.78 ? (p - 0.78) * 4 : 0; return [mix(mix([88, 68, 46], [142, 115, 82], n), [160, 150, 134], stone), n * 0.5 + stone]; } },
  sand: { rough: 1, bump: 1.2, f: (u, v) => { const n = fbm(u, v, 8), g = noise(u, v, 128); return [shade(mix([186, 161, 113], [221, 199, 148], n), 0.9 + g * 0.2), n * 0.7 + g * 0.2]; } },
  rock: { rough: 0.85, bump: 5, f: (u, v) => { const n = fbm(u, v, 4, 5), c = Math.abs(fbm(u, v, 6) - 0.5); const crack = Math.max(0, 1 - c * 22); return [shade(mix([86, 86, 84], [158, 154, 144], n * 1.5 - 0.2), 1 - crack * 0.45), n - crack * 0.35]; } },
  bark: { rough: 1, bump: 5, f: (u, v) => { const n = noise(u + fbm(u, v, 4) * 0.08, v * 0.25, 24), m = fbm(u, v, 16); return [mix([44, 31, 21], [118, 91, 64], n * 0.8 + m * 0.4 - 0.1), n + m * 0.3]; } },
  plaster: { rough: 0.9, bump: 1.4, f: (u, v) => { const n = fbm(u, v, 32, 3), s = fbm(u, v, 4); return [shade([232, 229, 222], 0.84 + s * 0.2 + n * 0.1), n]; } },
  planks: { rough: 0.8, bump: 3, f: (u, v) => { const i = Math.floor(u * 6), gap = Math.abs(u * 6 - Math.round(u * 6)) < 0.035; const g = noise(u + hash(i, 1), v * 0.2 + noise(u, v, 8) * 0.03, 40); const c = shade(mix([108, 76, 46], [172, 130, 82], g), 0.8 + hash(i, 7) * 0.35); return [gap ? shade(c, 0.35) : c, gap ? 0 : 0.6 + g * 0.2]; } },
  roof: { rough: 0.7, bump: 4, f: (u, v) => { const row = Math.floor(v * 8), x = u * 8 + (row % 2) * 0.5, fy = v * 8 - row, fx = x - Math.floor(x); const c = shade([138, 74, 56], 0.75 + hash(Math.floor(x) % 8, row) * 0.4 + fbm(u, v, 32, 2) * 0.15); const edge = fx < 0.05 || fy < 0.08; return [edge ? shade(c, 0.5) : c, edge ? 0 : 0.4 + fy * 0.6]; } },
  metal: { rough: 0.45, bump: 0.8, f: (u, v) => { const n = fbm(u, v, 8), s = noise(u, v * 0.05, 128), rust = Math.max(0, fbm(u, v, 5) - 0.62) * 3; return [mix(shade([196, 198, 202], 0.82 + n * 0.25 + s * 0.08), [128, 78, 44], rust), s * 0.3 + rust]; } },
  fabric: { rough: 1, bump: 1.5, f: (u, v) => { const weave = (Math.sin(u * Math.PI * 256) + Math.sin(v * Math.PI * 256)) * 0.25 + 0.5; const a = fbm(u, v, 5, 3), b = fbm(u + 0.37, v + 0.61, 7, 3); const tone = a > 0.56 ? 0.66 : b > 0.56 ? 1.18 : 0.94; return [shade([244, 244, 232], tone * (0.92 + weave * 0.14)), weave * 0.4]; } },
  concrete: { rough: 0.9, bump: 1.5, f: (u, v) => { const n = fbm(u, v, 6, 5), pit = noise(u, v, 96) > 0.86 ? 1 : 0; return [shade([148, 146, 140], 0.75 + n * 0.5 - pit * 0.2), n - pit * 0.3]; } },
};

function canvasTexture(size: number, data: Uint8ClampedArray<ArrayBuffer>, color: boolean) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  c.getContext('2d')!.putImageData(new ImageData(data, size, size), 0, 0);
  return setup(new THREE.CanvasTexture(c), color);
}

export function surface(slot: Slot): Surface {
  const found = photo.get(slot) ?? cache.get(slot);
  if (found) return found;
  const { f, bump, rough } = RECIPES[slot], N = 256;
  const col = new Uint8ClampedArray(N * N * 4), nor = new Uint8ClampedArray(N * N * 4), hs = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const [c, h] = f(x / N, y / N), i = y * N + x;
    hs[i] = h;
    col.set([c[0], c[1], c[2], 255], i * 4);
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const at = (a: number, b: number) => hs[((b + N) % N) * N + ((a + N) % N)];
    const dx = (at(x - 1, y) - at(x + 1, y)) * bump, dy = (at(x, y + 1) - at(x, y - 1)) * bump, l = Math.hypot(dx, dy, 1);
    nor.set([(dx / l) * 127 + 128, (dy / l) * 127 + 128, (1 / l) * 127 + 128, 255], (y * N + x) * 4);
  }
  const s = { map: canvasTexture(N, col, true), normalMap: canvasTexture(N, nor, false), roughness: rough };
  cache.set(slot, s);
  return s;
}

const materials = new Map<string, THREE.MeshStandardMaterial>();
/** A shared textured material, tinted. */
export function textured(slot: Slot, tint = '#ffffff', metalness = 0) {
  const key = slot + tint + metalness;
  let m = materials.get(key);
  if (!m) {
    const s = surface(slot);
    m = new THREE.MeshStandardMaterial({ color: tint, map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap ?? null, roughness: s.roughness, metalness });
    materials.set(key, m);
  }
  return m;
}

/** Cut-out sprites for leaves and grass blades. */
export function foliage(kind: 'leaves' | 'needles' | 'blades') {
  const c = document.createElement('canvas'), N = 256;
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const count = kind === 'blades' ? 70 : kind === 'leaves' ? 260 : 620;
  for (let i = 0; i < count; i++) {
    const r = (n: number) => hash(i, n);
    const light = 0.7 + r(3) * 0.6 + (i / count) * 0.25;
    g.fillStyle = g.strokeStyle = `rgb(${(kind === 'needles' ? 38 : 68) * light},${(kind === 'needles' ? 72 : 108) * light},${34 * light})`;
    if (kind === 'blades') {
      const x = 20 + r(1) * 216, top = 40 + r(2) * 150, lean = (r(4) - 0.5) * 90;
      g.beginPath(); g.moveTo(x - 4, N); g.quadraticCurveTo(x, (N + top) / 2, x + lean, top); g.quadraticCurveTo(x + 6, (N + top) / 2, x + 4, N); g.fill();
      continue;
    }
    const a = r(1) * Math.PI * 2, d = Math.sqrt(r(2)) * 112, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d * 0.85;
    g.save(); g.translate(x, y); g.rotate(a + (r(4) - 0.5) * 2);
    if (kind === 'leaves') { g.beginPath(); g.ellipse(0, 0, 15, 7, 0, 0, Math.PI * 2); g.fill(); }
    else { g.lineWidth = 2.4; g.beginPath(); g.moveTo(-12, 0); g.lineTo(12, 0); g.stroke(); }
    g.restore();
  }
  return setup(new THREE.CanvasTexture(c), true);
}

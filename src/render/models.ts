// Procedural models: weapons, plants, rocks and vehicles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { GUN_SKINS, WEAPONS } from '../game/data';
import { textured, foliage } from './textures';
import { models } from './models_data';

const mats = new Map<string, THREE.MeshStandardMaterial>();
export const mat = (color: string, metal = 0, rough = metal ? 0.38 : 0.82) => {
  const k = color + metal + rough;
  return mats.get(k) ?? mats.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })).get(k)!;
};

const geos = new Map<string, THREE.BufferGeometry>();
const geo = (key: string, make: () => THREE.BufferGeometry) => geos.get(key) ?? geos.set(key, make()).get(key)!;
/** Shared geometry must survive unloading a match. */
export const isShared = (g: THREE.BufferGeometry) => sharedModel(g) || [...geos.values()].includes(g);

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
};
export const rbox = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0, r = 0.25) =>
  mesh(geo(`r${w},${h},${d},${r}`, () => new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * r)), m, x, y, z);
const tube = (r1: number, r2: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 10) =>
  mesh(geo(`c${r1},${r2},${len},${seg}`, () => new THREE.CylinderGeometry(r1, r2, len, seg)), m, x, y, z);
const ball = (r: number, m: THREE.Material, x = 0, y = 0, z = 0) => mesh(geo(`s${r}`, () => new THREE.SphereGeometry(r, 16, 12)), m, x, y, z);
/** Tapered limb segment hanging down from its joint, with rounded ends. */
function limb(top: number, bottom: number, len: number, m: THREE.Material) {
  const g = new THREE.Group();
  g.add(tube(top, bottom, len, m, 0, -len / 2), ball(top, m), ball(bottom, m, 0, -len));
  return g;
}
/** A solid of revolution, for torsos and heads. */
const lathe = (key: string, profile: [number, number][], m: THREE.Material, depth: number) => {
  const o = mesh(geo(key, () => new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 18)), m);
  o.scale.z = depth;
  return o;
};

/** Bakes the parts of each joint into one mesh per material, so a full lobby stays cheap to draw. */
function flatten(group: THREE.Group) {
  const byMaterial = new Map<THREE.Material, THREE.Mesh[]>();
  for (const o of [...group.children]) {
    const part = o as THREE.Mesh;
    if (part.isMesh && !sharedModel(part.geometry)) (byMaterial.get(part.material as THREE.Material) ?? byMaterial.set(part.material as THREE.Material, []).get(part.material as THREE.Material)!).push(part);
    else if (!part.isMesh) flatten(o as THREE.Group);
  }
  for (const [material, parts] of byMaterial) {
    const baked = parts.map((p) => {
      p.updateMatrix();
      const g = p.geometry.index ? p.geometry.toNonIndexed() : p.geometry.clone();
      return g.applyMatrix4(p.matrix);
    });
    const one = new THREE.Mesh(mergeGeometries(baked), material);
    one.castShadow = true;
    group.remove(...parts);
    group.add(one);
    baked.forEach((g) => g.dispose());
  }
  return group;
}

let uziMat: THREE.MeshStandardMaterial | undefined;
export const sharedModel = (g: THREE.BufferGeometry) => g === models.uzi || [...models.station.values()].includes(g);
export function gunModel(id: string, skin: number) {
  const g = new THREE.Group(), w = WEAPONS[id];
  const body = textured('metal', GUN_SKINS[skin], 0.75), dark = mat('#141518', 0.6, 0.45), grip = mat('#1d1b19');
  const barrel = (r: number, len: number, z: number, y = 0.02) => { const t = tube(r, r, len, dark, 0, y, z); t.rotation.x = Math.PI / 2; return t; };
  const tilted = (o: THREE.Object3D, a: number) => { o.rotation.x = a; return o; };
  if (id === 'smg' && models.uzi) {
    uziMat ??= new THREE.MeshStandardMaterial({ map: models.uziTex, color: new THREE.Color().setScalar(2.2), roughness: 0.5, metalness: 0.3 });
    const o = new THREE.Mesh(models.uzi, uziMat);
    o.scale.setScalar(1.15);
    g.add(o);
    return g;
  }
  if (id === 'fists') {
    g.add(rbox(0.012, 0.075, 0.5, mat('#aeb6bf', 0.95, 0.25), 0, 0, -0.3), rbox(0.09, 0.03, 0.03, dark, 0, 0, -0.04), tilted(tube(0.024, 0.022, 0.17, grip, 0, 0, 0.05), Math.PI / 2));
    return flatten(g);
  }
  const L = w.len;
  g.add(tilted(rbox(0.05, 0.14, 0.07, grip, 0, -0.1, 0.02), 0.28));
  g.add(mesh(geo('guard', () => new THREE.TorusGeometry(0.035, 0.006, 6, 12, Math.PI)), dark, 0, -0.05, -0.05));
  (g.children[1] as THREE.Mesh).rotation.set(Math.PI, Math.PI / 2, 0);
  if (w.slot !== 'primary') {
    if (id === 'magnum') g.add(barrel(0.022, L * 0.6, -L * 0.45), tilted(tube(0.05, 0.05, 0.09, body, 0, 0.005, -0.07), Math.PI / 2), rbox(0.05, 0.08, 0.14, body, 0, 0.01, -0.02));
    else g.add(rbox(0.052, 0.07, L * 0.8, body, 0, 0.02, -L * 0.3), rbox(0.048, 0.04, L * 0.7, dark, 0, -0.03, -L * 0.28), barrel(0.014, 0.05, -L * 0.73));
    return flatten(g);
  }
  g.add(rbox(0.065, 0.11, L * 0.42, body, 0, 0.005, -L * 0.14));
  g.add(rbox(0.07, 0.085, L * 0.28, id === 'dmr' || id === 'shotgun' ? textured('planks', '#b98a62') : dark, 0, 0.005, -L * 0.48));
  g.add(barrel(id === 'sniper' ? 0.022 : 0.017, L * 0.42, -L * 0.8), barrel(0.027, 0.07, -L * 1.02));
  // Stock: comb, butt plate and the tube joining them.
  g.add(tilted(rbox(0.045, 0.06, 0.22, dark, 0, 0.005, 0.15), -0.06), rbox(0.05, 0.15, 0.05, grip, 0, -0.035, 0.27), tilted(rbox(0.035, 0.04, 0.18, dark, 0, -0.065, 0.17), 0.3));
  if (id === 'shotgun') g.add(barrel(0.018, L * 0.55, -L * 0.62, -0.02));
  else if (id === 'lmg') g.add(rbox(0.13, 0.15, 0.13, dark, -0.01, -0.13, -L * 0.22));
  else for (let i = 0; i < 4; i++) g.add(tilted(rbox(0.038, 0.065, 0.075, dark, 0, -0.08 - i * 0.047, -L * 0.24 - i * i * 0.008), -i * 0.11));
  if (w.zoom > 2) g.add(barrel(0.034, 0.24, -0.14, 0.12), barrel(0.045, 0.05, -0.27, 0.12), barrel(0.04, 0.04, -0.02, 0.12), rbox(0.02, 0.05, 0.03, dark, 0, 0.08, -0.14));
  else g.add(rbox(0.014, 0.045, 0.014, dark, 0, 0.08, -L * 0.6), rbox(0.04, 0.035, 0.03, dark, 0, 0.075, 0.02));
  return flatten(g);
}

export function chuteModel(color: string) {
  const g = new THREE.Group();
  const canopy = new THREE.Mesh(geo('canopy', () => new THREE.SphereGeometry(2, 24, 8, 0, Math.PI * 2, 0, Math.PI / 3)),
    new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.6 }));
  canopy.position.y = 2.7;
  g.add(canopy);
  for (const x of [-1.6, 1.6]) for (const z of [-0.6, 0.6]) {
    const cord = tube(0.006, 0.006, 2.3, mat('#222'), x / 2, 2.7, z / 2, 4);
    cord.rotation.set(z * 0.4, 0, -x * 0.36);
    g.add(cord);
  }
  return g;
}

/** Leaf cards scattered around points, with outward normals so the crown shades like a volume. */
function cards(list: { x: number; y: number; z: number; s: number; rx: number; ry: number }[], centre: (y: number) => THREE.Vector3) {
  return mergeGeometries(list.map((c) => {
    const g = new THREE.PlaneGeometry(c.s, c.s);
    g.rotateX(c.rx).rotateY(c.ry).translate(c.x, c.y, c.z);
    const mid = centre(c.y), pos = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).sub(mid).normalize();
      v.y += 0.35;
      v.normalize();
      n.setXYZ(i, v.x, v.y, v.z);
    }
    return g;
  }));
}

const frac = (n: number) => { const s = Math.sin(n) * 43758.5453; return s - Math.floor(s); };

/** Two species, each a trunk mesh and a crown mesh ready for instancing. */
export function treeSpecies(detail: number) {
  const bark = textured('bark');
  const leafMat = (kind: 'leaves' | 'needles') => new THREE.MeshStandardMaterial({ map: foliage(kind), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const k = detail === 0 ? 0.55 : 1;
  const pine = [], oak = [];
  for (let i = 0; i < Math.round(52 * k); i++) {
    const t = i / (52 * k), y = 2 + t * 5.6, reach = (1 - t) * 2 + 0.25, a = i * 2.4;
    pine.push({ x: Math.cos(a) * reach * 0.6, y, z: Math.sin(a) * reach * 0.6, s: (reach * 1.35 + 0.5) / Math.sqrt(k) * 0.9, rx: -Math.PI / 2 + 0.45 + frac(i) * 0.4, ry: Math.PI / 2 - a });
  }
  for (let i = 0; i < Math.round(60 * k); i++) {
    const a = frac(i * 3.7) * Math.PI * 2, b = Math.acos(frac(i * 9.1) * 1.7 - 0.7), r = 1.1 + frac(i * 5.3) * 1.1;
    oak.push({ x: Math.cos(a) * Math.sin(b) * r, y: 4.6 + Math.cos(b) * r * 0.8, z: Math.sin(a) * Math.sin(b) * r, s: (1.5 + frac(i) * 0.7) / Math.sqrt(k) * 0.92, rx: (frac(i * 2.2) - 0.5) * 2, ry: frac(i * 7.7) * 6 });
  }
  const trunk = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts);
  const stem = (h: number, lo: number, hi: number) => new THREE.CylinderGeometry(hi, lo, h, 9, 1).translate(0, h / 2, 0);
  const branch = (y: number, a: number) => new THREE.CylinderGeometry(0.05, 0.13, 2, 5).translate(0, 1, 0).rotateZ(0.9).rotateY(a).translate(0, y, 0);
  return [
    { trunk: trunk([stem(6.8, 0.36, 0.06)]), crown: cards(pine, (y) => new THREE.Vector3(0, y - 0.8, 0)), bark, leaf: leafMat('needles') },
    { trunk: trunk([stem(4.4, 0.42, 0.18), branch(2.6, 0.4), branch(3.1, 2.6), branch(3.4, 4.5)]), crown: cards(oak, () => new THREE.Vector3(0, 4.4, 0)), bark, leaf: leafMat('leaves') },
  ];
}

export function rockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 4), pos = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = Math.sin(v.x * 2.3 + v.y * 1.7) * Math.cos(v.z * 2.9 - v.x) * 0.16 + Math.sin(v.x * 6.1) * Math.sin(v.y * 5.3 + v.z * 4.7) * 0.07;
    v.multiplyScalar(1 + n + (frac(v.x * 13 + v.y * 17 + v.z * 19) - 0.5) * 0.025);
    pos.setXYZ(i, v.x, Math.max(v.y, -0.55), v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function buggy(color: string) {
  const c = new THREE.Group();
  const paint = textured('metal', color, 0.55), dark = mat('#121316', 0.4, 0.5), rubber = mat('#0d0d0e', 0, 0.95), rim = mat('#8c929a', 0.9, 0.3);
  const glass = new THREE.MeshStandardMaterial({ color: '#8fb4c8', metalness: 0.6, roughness: 0.08, transparent: true, opacity: 0.45 });
  c.add(rbox(1.5, 0.45, 3.2, paint, 0, 0.78, 0, 0.3), rbox(1.45, 0.24, 1.05, paint, 0, 1.08, -1, 0.45), rbox(1.4, 0.34, 0.6, paint, 0, 1.12, 1.2, 0.3),
    rbox(1.3, 0.12, 0.14, dark, 0, 0.72, -1.68), rbox(1.3, 0.12, 0.14, dark, 0, 0.72, 1.68), rbox(1.2, 0.14, 0.2, dark, 0, 1.2, -0.45));
  const screen = rbox(1.3, 0.55, 0.03, glass, 0, 1.53, -0.42); screen.rotation.x = 0.25; c.add(screen);
  for (const x of [-0.34, 0.34]) { const seat = rbox(0.44, 0.62, 0.14, mat('#2a2521', 0, 0.7), x, 1.3, 0.62); seat.rotation.x = 0.18; c.add(seat, rbox(0.44, 0.12, 0.44, mat('#2a2521', 0, 0.7), x, 1.05, 0.38)); }
  for (const x of [-0.7, 0.7]) {
    for (const [z, lean] of [[-0.34, 0.3], [0.9, -0.05]]) { const bar = tube(0.045, 0.045, 1.1, dark, x, 1.55, z); bar.rotation.x = lean; c.add(bar); }
    const roof = tube(0.045, 0.045, 1.1, dark, x, 2.08, 0.34); roof.rotation.x = Math.PI / 2; c.add(roof);
  }
  for (const z of [-0.18, 0.86]) { const cross = tube(0.045, 0.045, 1.4, dark, 0, 2.08, z); cross.rotation.z = Math.PI / 2; c.add(cross); }
  for (const x of [-0.52, 0.52]) c.add(ball(0.11, mat('#fff6d6', 0.2, 0.15), x, 0.98, -1.55), rbox(0.2, 0.1, 0.05, mat('#a3201a', 0.2, 0.3), x, 1.12, 1.52));
  for (const x of [-0.94, 0.94]) for (const z of [-1.15, 1.15]) {
    const wheel = new THREE.Group();
    wheel.position.set(x, 0.48, z);
    const tyre = mesh(geo('tyre', () => new THREE.TorusGeometry(0.34, 0.15, 12, 24)), rubber);
    tyre.rotation.y = Math.PI / 2;
    const hub = tube(0.22, 0.22, 0.2, rim, 0, 0, 0, 14); hub.rotation.z = Math.PI / 2;
    wheel.add(tyre, hub);
    c.add(wheel, rbox(0.42, 0.07, 0.9, paint, x, 1.06, z, 0.4));
  }
  return flatten(c);
}

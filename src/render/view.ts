// Everything three.js: island, characters, loot, effects and the third-person camera.
import * as THREE from 'three';
import type { Match, Actor } from '../game/match';
import { height, PLACES, HALF, Solid } from '../game/map';
import { Look, isRoyale, WEAPONS, onStation } from '../game/data';
import { gunModel, mat, treeSpecies, rockGeometry, buggy, isShared } from './models';
import { Figure, isSurvivorGeometry } from './figure';
import { surface, textured, foliage, Slot } from './textures';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildSky, buildTerrain, buildStation, lobbyScene } from './scenery';

const unit = new THREE.BoxGeometry(1, 1, 1);
function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) {
  const b = new THREE.Mesh(unit, m);
  b.scale.set(w, h, d);
  b.position.set(x, y, z);
  return b;
}

/** A box whose texture repeats every `tile` metres, whatever its size. */
function block(w: number, h: number, d: number, x: number, y: number, z: number, tile = 2.5) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let i = 0; i < uv.count; i++) {
    const [fw, fh] = faces[Math.floor(i / 4)];
    uv.setXY(i, (uv.getX(i) * fw) / tile, (uv.getY(i) * fh) / tile);
  }
  return g.translate(x, y, z);
}

function lootModel(kind: string, id: string | undefined, n: number) {
  const g = new THREE.Group();
  const tone = kind === 'gun' ? '#ffb020' : kind === 'medkit' ? '#ff4d4d' : kind === 'vest' || kind === 'helmet' ? (['#8f9aa8', '#4aa3ff', '#c05cff'][n - 1] ?? '#c05cff') : '#5ee07a';
  if (kind === 'gun') { const m = gunModel(id!, 0); m.rotation.y = Math.PI / 2; m.scale.setScalar(1.4); g.add(m); }
  else if (kind === 'medkit') g.add(box(0.42, 0.26, 0.3, mat('#e8e8e8')), box(0.2, 0.27, 0.07, mat('#d22')), box(0.07, 0.27, 0.2, mat('#d22')));
  else if (kind === 'ammo') g.add(box(0.3, 0.18, 0.2, mat(id === 'shell' ? '#b23b2e' : id === 'heavy' ? '#6a3fb0' : id === 'light' ? '#c9a227' : '#2f7d46')));
  else if (kind === 'vest') g.add(box(0.45, 0.5, 0.2, mat(tone)));
  else if (kind === 'helmet') { const h = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(tone)); g.add(h); }
  else g.add(box(0.24, 0.3, 0.24, mat(kind === 'nade' ? '#3d5a2a' : kind === 'smoke' ? '#8b929c' : kind === 'wall' ? '#35a7d8' : kind === 'drink' ? '#e8d23a' : kind === 'scope' ? '#222' : '#7a5c34')));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 20), new THREE.MeshBasicMaterial({ color: tone, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -0.3;
  g.add(ring);
  return g;
}

export class View {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(68, 1, 0.1, 1800);
  private world = new THREE.Group();
  private figures: Figure[] = [];
  private track: { x: number; z: number; vx: number; vz: number; fired: number; reload: number; nades: number; hp: number }[] = [];
  private deadFor: number[] = [];
  private cars: THREE.Group[] = [];
  private loot = new Map<number, THREE.Group>();
  private shields = new Map<number, THREE.Mesh>();
  private fx: { o: THREE.Object3D; life: number; max: number; grow: number }[] = [];
  private nades: THREE.Mesh[] = [];
  private smoke: THREE.Mesh[] = [];
  private zone: THREE.Mesh | null = null;
  private plane: THREE.Group | null = null;
  private sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
  private quality = 1;
  private scale = 1;
  private frames = 0;
  private slow = 0;
  private stamp = 0;
  private time = 0;
  private grass: THREE.InstancedMesh | null = null;
  private grassAt = new THREE.Vector2(1e9, 1e9);
  private grassMat: THREE.MeshStandardMaterial | null = null;
  private sky: THREE.Mesh;
  private hemi = new THREE.HemisphereLight(0xdcecff, 0x54513a, 0.5);
  private show: THREE.Scene;
  private showCam = new THREE.PerspectiveCamera(35, 1, 0.1, 1200);
  private showFig: Figure | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // The sky doubles as the reflection and ambient light source.
    this.sky = buildSky(new THREE.Vector3(45, 70, 30).normalize());
    const probe = new THREE.Scene(), pmrem = new THREE.PMREMGenerator(this.renderer);
    probe.add(this.sky.clone());
    const env = pmrem.fromScene(probe, 0, 0.1, 2000).texture;
    pmrem.dispose();
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.7;
    this.sun.intensity = 2.6;
    this.scene.add(this.sky, this.world, this.sun, this.sun.target, this.hemi);
    this.show = lobbyScene(env);
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  /** Blades of grass that follow the player around. */
  private addGrass() {
    const count = [0, 2600, 6500][this.quality];
    if (!count) return;
    const card = new THREE.PlaneGeometry(0.75, 0.4).translate(0, 0.19, 0);
    const n = card.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    const g = mergeGeometries([card, card.clone().rotateY(Math.PI / 2)]);
    this.grassMat ??= new THREE.MeshStandardMaterial({ map: foliage('blades'), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1 });
    this.grass = new THREE.InstancedMesh(g, this.grassMat, count);
    this.grass.frustumCulled = false;
    this.grass.receiveShadow = true;
    this.grassAt.set(1e9, 1e9);
    this.world.add(this.grass);
  }

  private placeGrass(x: number, z: number) {
    if (!this.grass || Math.hypot(x - this.grassAt.x, z - this.grassAt.y) < 6) return;
    this.grassAt.set(x, z);
    const d = new THREE.Object3D(), side = Math.ceil(Math.sqrt(this.grass.count)), cell = this.quality === 2 ? 0.85 : 1.05;
    const ox = Math.floor(x / cell) - side / 2, oz = Math.floor(z / cell) - side / 2;
    const rnd = (a: number, b: number) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
    for (let i = 0; i < this.grass.count; i++) {
      // Each world cell always gets the same tuft, so nothing flickers as the patch moves.
      const gx = ox + (i % side), gz = oz + Math.floor(i / side);
      const px = (gx + rnd(gx, gz)) * cell, pz = (gz + rnd(gz, gx + 7)) * cell, y = height(px, pz);
      const bare = y < 1.6 || rnd(gx * 3, gz) < 0.15;
      d.position.set(px, bare ? -50 : y - 0.03, pz);
      d.rotation.y = rnd(gx, gz * 5) * 6;
      d.scale.setScalar(0.6 + rnd(gx * 7, gz * 11) * 0.8);
      d.updateMatrix();
      this.grass.setMatrixAt(i, d.matrix);
    }
    this.grass.instanceMatrix.needsUpdate = true;
  }

  setQuality(q: number) {
    this.quality = q;
    this.renderer.shadowMap.enabled = q === 2;
    this.sun.castShadow = q === 2;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    const s = this.sun.shadow.camera;
    s.left = s.bottom = -35; s.right = s.top = 35; s.far = 250;
    this.resize();
  }
  resize() {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, [0.9, 1.3, 1.8][this.quality]) * this.scale);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = this.showCam.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.showCam.updateProjectionMatrix();
  }

  /** Lowers the render resolution when the phone cannot keep up, and restores it when it can. */
  private adapt() {
    const now = performance.now(), took = now - this.stamp;
    this.stamp = now;
    if (took > 250) return;
    this.slow += took;
    if (++this.frames < 45) return;
    const average = this.slow / this.frames;
    this.frames = this.slow = 0;
    const next = average > 24 ? Math.max(0.55, this.scale - 0.15) : average < 18 ? Math.min(1, this.scale + 0.1) : this.scale;
    if (next !== this.scale) { this.scale = next; this.resize(); }
  }

  load(m: Match) {
    this.unload();
    const w = this.world;
    const station = onStation(m.cfg);
    this.sky.visible = !station;
    this.scene.background = station ? new THREE.Color('#02040a') : null;
    this.hemi.intensity = station ? 1.7 : 0.5;
    this.sun.intensity = station ? 1.1 : 2.6;
    if (station) w.add(buildStation());
    else w.add(...buildTerrain(this.quality));

    // Buildings and crates, merged by material so the whole island is a handful of draw calls.
    const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const add = (material: THREE.Material, g: THREE.BufferGeometry) => (batches.get(material) ?? batches.set(material, []).get(material)!).push(g);
    const trim = textured('concrete', '#d9d4c8'), wood = textured('planks', '#8a6c50'), glass = mat('#1f3444', 0.9, 0.08);
    for (const s of m.map.solids) {
      if (station || s.r || s.kind === 'shield') continue;
      const slot: Slot = s.kind === 'roof' ? 'roof' : s.kind === 'crate' ? 'planks' : 'plaster';
      const h = s.y1 - s.y0, y = (s.y0 + s.y1) / 2;
      add(textured(slot, s.kind === 'wall' ? s.color : '#ffffff'), block(s.hx * 2, h, s.hz * 2, s.x, y, s.z, s.kind === 'crate' ? 1.6 : 2.5));
      if (s.kind === 'crate') for (const dy of [-h / 2 + 0.06, h / 2 - 0.06]) add(wood, block(s.hx * 2 + 0.06, 0.12, s.hz * 2 + 0.06, s.x, y + dy, s.z));
      if (s.kind === 'roof') {
        for (const side of [-1, 1]) {
          add(trim, block(s.hx * 2 + 0.12, 0.14, 0.16, s.x, s.y1, s.z + side * s.hz));
          add(trim, block(0.16, 0.14, s.hz * 2 + 0.12, s.x + side * s.hx, s.y1, s.z));
        }
        add(textured('metal', '#9aa0a6', 0.6), block(1.2, 0.5, 0.9, s.x + s.hx * 0.4, s.y1 + 0.25, s.z - s.hz * 0.3));
      }
    }
    for (const h of m.map.houses) {
      const y = height(h.x, h.z);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = h.x + sx * h.w * 0.3, z = h.z + sz * (h.d / 2 + 0.21);
        add(glass, block(1.05, 0.9, 0.03, x, y + 1.7, z));
        add(wood, block(1.25, 0.1, 0.1, x, y + 2.2, z));
        add(trim, block(1.3, 0.1, 0.18, x, y + 1.2, z));
        for (const dx of [-0.57, 0, 0.57]) add(wood, block(dx ? 0.09 : 0.05, 0.95, dx ? 0.1 : 0.06, x + dx, y + 1.7, z));
      }
      for (const side of [-1, 1]) {
        add(trim, block(0.5, 3.4, 0.5, h.x + side * h.w / 2, y + 1.7, h.z - h.d / 2));
        add(trim, block(0.5, 3.4, 0.5, h.x + side * h.w / 2, y + 1.7, h.z + h.d / 2));
      }
      add(textured('planks', '#c4a582'), block(h.w - 0.3, 0.06, h.d - 0.3, h.x, y + 0.02, h.z, 2));
    }
    for (const [material, list] of batches) {
      const mesh = new THREE.Mesh(mergeGeometries(list), material);
      mesh.castShadow = mesh.receiveShadow = true;
      w.add(mesh);
      list.forEach((g) => g.dispose());
    }

    const dummy = new THREE.Object3D();
    const instanced = (list: Solid[], geo: THREE.BufferGeometry, material: THREE.Material, place: (s: Solid) => void) => {
      const mesh = new THREE.InstancedMesh(geo, material, list.length);
      list.forEach((s, i) => {
        dummy.rotation.set(0, 0, 0);
        place(s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      w.add(mesh);
    };
    const trees = m.map.solids.filter((s) => s.kind === 'tree');
    if (!station) treeSpecies(this.quality).forEach((kind, k) => {
      const mine = trees.filter((s) => s.id % 2 === k);
      const at = (s: Solid) => { dummy.position.set(s.x, s.y0 + 0.9, s.z); dummy.scale.setScalar(0.85 + (s.id % 7) * 0.06); dummy.rotation.y = s.id; };
      instanced(mine, kind.trunk, kind.bark, at);
      instanced(mine, kind.crown, kind.leaf, at);
    });
    if (!station) instanced(m.map.solids.filter((s) => s.kind === 'rock'), rockGeometry(), textured('rock'), (s) => {
      dummy.position.set(s.x, s.y0 + 1 + (s.y1 - s.y0 - 1) * 0.25, s.z); dummy.scale.set(s.r * 1.1, (s.y1 - s.y0 - 1) * 0.8, s.r * 1.1); dummy.rotation.y = s.id;
    });
    if (!station) this.addGrass();
    this.figures = m.actors.map((a) => { const f = new Figure(a.look, a.local ? 'hi' : 'lo'); w.add(f.root); return f; });
    this.cars = m.vehicles.map((_, i) => {
      const c = buggy(['#d98a1f', '#2f7fc4', '#b83b3b', '#4d8a46'][i % 4]);
      w.add(c);
      return c;
    });
    this.zone = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 120, 96, 1, true),
      new THREE.MeshBasicMaterial({ color: '#4aa8ff', transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    this.zone.visible = m.cfg.mode !== 'training' && m.cfg.mode !== 'tdm';
    w.add(this.zone);
    if (isRoyale(m.cfg.mode)) {
      this.plane = new THREE.Group();
      const skin = textured('metal', '#c9ced6', 0.6);
      this.plane.add(box(4, 3.5, 20, skin), box(26, 0.4, 4, skin, 0, 1, -1), box(9, 0.3, 2.5, skin, 0, 1.5, 9), box(0.3, 4, 2.5, skin, 0, 3, 9));
      this.plane.rotation.y = Math.atan2(-m.plane.dx, -m.plane.dz);
      w.add(this.plane);
    }
    const fog = isRoyale(m.cfg.mode) ? [380, 520, 700][this.quality] : 350;
    this.scene.fog = station ? new THREE.Fog('#0a1020', 45, 140) : new THREE.Fog('#b9cfdc', fog * 0.3, fog);
  }

  unload() {
    this.world.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry !== unit && !isShared(mesh.geometry) && !isSurvivorGeometry(mesh.geometry)) mesh.geometry.dispose();
    });
    this.world.clear();
    this.loot.clear(); this.shields.clear(); this.fx = []; this.nades = []; this.smoke = [];
    this.figures = []; this.track = []; this.deadFor = []; this.cars = []; this.plane = null; this.zone = null; this.grass = null;
  }

  tracer(from: THREE.Vector3, to: number[]) {
    const g = new THREE.BufferGeometry().setFromPoints([from, new THREE.Vector3(to[0], to[1], to[2])]);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#ffe08a', transparent: true }));
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.13, 6, 4), new THREE.MeshBasicMaterial({ color: '#ffcc55', transparent: true }));
    flash.position.copy(from);
    const spark = flash.clone();
    spark.position.set(to[0], to[1], to[2]);
    for (const o of [line, flash, spark]) { this.world.add(o); this.fx.push({ o, life: 0.07, max: 0.07, grow: 0 }); }
  }
  boom(x: number, y: number, z: number) {
    const o = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ff8a1f', transparent: true }));
    o.position.set(x, y + 0.5, z);
    this.world.add(o);
    this.fx.push({ o, life: 0.45, max: 0.45, grow: 14 });
  }
  beacon(x: number, z: number) {
    const o = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 80, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#ff4040', transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    o.position.set(x, height(x, z) + 40, z);
    this.world.add(o);
    this.fx.push({ o, life: 45, max: 90, grow: 0 });
  }

  /** speeds: metres per second for each actor, used for walk animation. */
  draw(m: Match, speeds: number[], focus: Actor, yaw: number, pitch: number, zoom: number, fpv: boolean, dt: number) {
    this.time += dt;
    this.adapt();
    const c = this.camera;
    for (const a of m.actors) {
      const f = this.figures[a.i];
      if (!f) continue;
      this.deadFor[a.i] = a.state === 'dead' ? (this.deadFor[a.i] ?? 0) + dt : 0;
      const gone = this.deadFor[a.i] > 3 || a.state === 'plane' || (a === focus && fpv);
      const dist = Math.hypot(a.x - c.position.x, a.z - c.position.z);
      // Behind the camera and not close: nothing to draw or animate.
      const behind = a !== focus && dist > 6 && ((a.x - c.position.x) * -Math.sin(yaw) + (a.z - c.position.z) * -Math.cos(yaw)) / dist < 0.15;
      f.root.visible = !gone && !behind && dist < [160, 240, 340][this.quality];
      const t = this.track[a.i] ??= { x: a.x, z: a.z, vx: 0, vz: 0, fired: a.fired, reload: 0, nades: a.nade + a.smoke, hp: a.hp };
      if (dt > 0) { t.vx = (a.x - t.x) / dt; t.vz = (a.z - t.z) / dt; t.x = a.x; t.z = a.z; }
      const threw = a.nade + a.smoke < t.nades, hurt = a.hp < t.hp - 3, shot = a.fired !== t.fired && m.time - a.fired < 0.3;
      t.nades = a.nade + a.smoke; t.hp = a.hp; t.fired = a.fired;
      const gun = m.gunOf(a);
      t.reload = a.reloading > 0 ? Math.min(1, t.reload + dt / Math.max(0.5, WEAPONS[gun.id].reload)) : 0;
      if (!f.root.visible) continue;
      f.root.position.set(a.x, a.y, a.z);
      f.root.rotation.y = a.yaw;
      if (a.car >= 0) f.root.position.y += 0.45;
      // World velocity turned into the character's own frame.
      const sin = Math.sin(a.yaw), cos = Math.cos(a.yaw);
      let vz = -t.vx * sin - t.vz * cos, vx = -t.vx * cos + t.vz * sin;
      const speed = Math.hypot(vx, vz);
      if (speed > 9) { vx *= 9 / speed; vz *= 9 / speed; }
      const close = this.quality === 0 ? 18 : 30;
      f.pose({
        state: a.state, vest: a.vest, helmet: a.helmet, bag: a.bag, crouch: a.crouch, vx, vz, pitch: a.pitch,
        aim: a.ads || m.time - a.fired < 1.2, slide: a.slide > 0, reload: t.reload > 0 ? t.reload : -1, shot, threw, hurt,
        heal: a.healing > 0, revive: a.reviving > 0, drive: a.car >= 0, dance: m.over && a.team === m.winner && a.state === 'alive',
        open: a.y - height(a.x, a.z) < 55, air: a.state === 'alive' && a.y - height(a.x, a.z) > 0.5 && a.vy !== 0,
      }, gun.id, dt, a === focus || dist < close ? 0 : dist < 70 ? 1 / 20 : 1 / 8);
    }
    m.vehicles.forEach((v, i) => {
      const car = this.cars[i];
      if (!car) return;
      car.visible = v.hp > 0;
      car.position.set(v.x, v.y, v.z);
      car.rotation.y = v.heading;
    });
    // Loot meshes exist only near the camera.
    const reach = this.quality === 0 ? 60 : 90;
    for (const [id, o] of this.loot) {
      const l = m.loot.get(id);
      if (!l || Math.hypot(l.x - focus.x, l.z - focus.z) > reach) { this.world.remove(o); this.loot.delete(id); }
    }
    for (const l of m.loot.values()) {
      if (Math.hypot(l.x - focus.x, l.z - focus.z) > reach) continue;
      let o = this.loot.get(l.id);
      if (!o) { o = lootModel(l.item.kind, l.item.id, l.item.n); this.loot.set(l.id, o); this.world.add(o); o.position.set(l.x, l.y + 0.35, l.z); }
      o.rotation.y += dt;
    }
    const shields = m.map.solids.filter((s) => s.kind === 'shield');
    for (const [id, o] of this.shields) if (!shields.some((s) => s.id === id)) { this.world.remove(o); this.shields.delete(id); }
    for (const s of shields) if (!this.shields.has(s.id)) {
      const o = box(s.hx * 2, s.y1 - s.y0, s.hz * 2, new THREE.MeshStandardMaterial({ color: '#59c8f0', transparent: true, opacity: 0.8, metalness: 0.4 }), s.x, (s.y0 + s.y1) / 2, s.z);
      o.rotation.y = -Math.atan2(s.sin, s.cos);
      this.shields.set(s.id, o);
      this.world.add(o);
    }
    while (this.nades.length < m.nades.length) { const n = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), mat('#2f4a22')); this.nades.push(n); this.world.add(n); }
    this.nades.forEach((o, i) => { const n = m.nades[i]; o.visible = !!n; if (n) o.position.set(n.x, n.y, n.z); });
    while (this.smoke.length < m.smokes.length) {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(5, 2), new THREE.MeshStandardMaterial({ color: '#cfd4da', transparent: true, opacity: 0.93, side: THREE.DoubleSide }));
      this.smoke.push(s); this.world.add(s);
    }
    this.smoke.forEach((o, i) => { const s = m.smokes[i]; o.visible = !!s; if (s) { o.position.set(s.x, s.y + 1.5, s.z); o.scale.setScalar(Math.min(1, (14 - s.t) * 0.8 + 0.2)); o.rotation.y += dt * 0.2; } });
    for (const f of this.fx) {
      f.life -= dt;
      if (f.grow) f.o.scale.setScalar(1 + (1 - f.life / f.max) * f.grow);
      ((f.o as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = Math.max(0, f.life / f.max) * 0.9;
      if (f.life <= 0) this.world.remove(f.o);
    }
    this.fx = this.fx.filter((f) => f.life > 0);
    if (this.zone) { this.zone.position.set(m.zone.x, 30, m.zone.z); this.zone.scale.set(Math.max(0.1, m.zone.r), 1, Math.max(0.1, m.zone.r)); }
    if (this.plane) { this.plane.position.set(m.plane.x, 142, m.plane.z); this.plane.visible = m.plane.t < 28; }

    // Camera: over the right shoulder, pulled in when something is behind.
    const fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const air = focus.state === 'plane' || focus.state === 'fall';
    const eye = focus.state === 'plane' ? 147 : m.eye(focus);
    if (fpv) c.position.set(focus.x, eye, focus.z);
    else {
      const side = air || focus.car >= 0 ? 0 : zoom > 1 || onStation(m.cfg) ? 0.5 : 0.75;
      let back = focus.state === 'plane' ? 34 : air ? 7 : focus.car >= 0 ? 8 : zoom > 1 ? 1.9 : 3.3;
      const ox = focus.x + rx * side, oz = focus.z + rz * side, oy = eye + (focus.car >= 0 ? 1 : 0.15);
      if (!air) back = Math.max(0.5, m.raycast(ox, oy, oz, -fx, -fy, -fz, back).d - 0.25);
      c.position.set(ox - fx * back, Math.max(oy - fy * back, height(ox - fx * back, oz - fz * back) + 0.3), oz - fz * back);
    }
    c.lookAt(c.position.x + fx, c.position.y + fy, c.position.z + fz);
    const fov = 68 / zoom;
    c.fov += (fov - c.fov) * Math.min(1, dt * 14);
    c.updateProjectionMatrix();
    this.placeGrass(c.position.x - Math.sin(yaw) * 14, c.position.z - Math.cos(yaw) * 14);
    this.sky.position.copy(c.position);
    this.sun.position.set(focus.x + 45, focus.y + 70, focus.z + 30);
    this.sun.target.position.set(focus.x, focus.y, focus.z);
    this.renderer.render(this.scene, c);
  }

  muzzle(actor: number, out: THREE.Vector3) { return this.figures[actor]?.muzzle(out) ?? null; }

  setShow(look: Look) {
    if (this.showFig) this.show.remove(this.showFig.root);
    this.showFig = new Figure(look, 'hi');
    this.show.add(this.showFig.root);
  }
  drawShow(time: number) {
    this.showFig?.pose({ state: 'alive', vest: 1, helmet: 0, bag: true, crouch: false, vx: 0, vz: 0, pitch: 0, aim: true, slide: false, reload: -1, shot: false, open: false, air: false }, 'rifle', 0.016);
    if (this.showFig) this.showFig.root.rotation.y = 0.45 + Math.sin(time * 0.35) * 0.2;
    this.showCam.position.set(Math.sin(time * 0.12) * 0.2, 1.4, -4.4);
    this.showCam.lookAt(0, 0.98, 0);
    this.renderer.render(this.show, this.showCam);
  }
}

// The whole game simulation. Runs on the solo player or the host; joiners mirror it from snapshots.
import { DIFFICULTY, WEAPONS, AMMO_PACK, SURVIVORS, TEMPERS, MODES, BOT_NAMES, Item, AmmoType, Look, MatchConfig, isRoyale, onStation, isVersus, goalOf } from './data';
import { buildMap, stationMap, setFlat, height, seeded, randomLoot, Solid, Loot, GameMap, HALF } from './map';
import { Bot } from './bots';

export interface Input {
  mx: number; mz: number; // strafe, forward
  yaw: number; pitch: number;
  fire: boolean; ads: boolean; sprint: boolean; crouch: boolean;
  // Press counters, so a lost packet cannot swallow a tap.
  jump: number; reload: number; use: number; heal: number; nade: number; smoke: number; wall: number; skill: number; swap: number;
}
export const noInput = (): Input => ({ mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, ads: false, sprint: false, crouch: false,
  jump: 0, reload: 0, use: 0, heal: 0, nade: 0, smoke: 0, wall: 0, skill: 0, swap: 0 });
const PRESSES = ['jump', 'reload', 'use', 'heal', 'nade', 'smoke', 'wall', 'skill', 'swap'] as const;

export interface Gun { id: string; mag: number; }
export interface Actor {
  i: number; name: string; team: number; look: Look; bot?: Bot; net?: string; local?: boolean;
  x: number; y: number; z: number; vy: number; yaw: number; pitch: number;
  state: 'plane' | 'fall' | 'alive' | 'down' | 'dead';
  hp: number; vest: number; helmet: number; armor: number;
  guns: (Gun | null)[]; slot: number; // 0,1 primary, 2 pistol, 3 melee
  ammo: Record<AmmoType, number>;
  medkit: number; drink: number; nade: number; smoke: number; wall: number; scope: boolean; bag: boolean;
  cool: number; reloading: number; healing: number; boost: number; bloom: number; slide: number;
  skillT: number; skillCd: number; car: number;
  kills: number; damage: number; money: number; respawn: number; place: number; bleed: number; reviving: number;
  input: Input; prev: Input; moved: number; fired: number; hurtBy: number; hurtT: number; ads: boolean; crouch: boolean;
}
export interface Vehicle { x: number; y: number; z: number; heading: number; speed: number; hp: number; driver: number; }
export interface Nade { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; owner: number; smoke: boolean; }
export type GameEvent =
  | { e: 'shot'; a: number; w: string; to: number[][] }
  | { e: 'take'; id: number }
  | { e: 'loot'; l: Loot }
  | { e: 'wall'; s: Solid }
  | { e: 'break'; id: number }
  | { e: 'boom'; x: number; y: number; z: number; smoke: boolean }
  | { e: 'feed'; text: string }
  | { e: 'say'; text: string }
  | { e: 'airdrop'; x: number; z: number }
  | { e: 'scan'; team: number; t: number };

export interface Entry { name: string; look: Look; team: number; net?: string; local?: boolean; bot?: boolean; }

const CELL = 16;
const key = (x: number, z: number) => (Math.floor(x / CELL) + 512) * 1024 + Math.floor(z / CELL) + 512;

export class Match {
  map: GameMap;
  actors: Actor[] = [];
  vehicles: Vehicle[] = [];
  nades: Nade[] = [];
  smokes: { x: number; y: number; z: number; t: number }[] = [];
  events: GameEvent[] = [];
  loot = new Map<number, Loot>();
  time = 0;
  over = false;
  winner = -1;
  rand: () => number;
  zone = { x: 0, z: 0, r: 620, nx: 0, nz: 0, nr: 620, stage: 0, timer: 45, shrinking: false, dps: 0 };
  plane = { x: -HALF, z: 0, dx: 1, dz: 0, t: 0 };
  score = [0, 0];
  round = 1;
  roundTimer = 0;
  buying = false;
  private nextDrop = 90;
  private grid = new Map<number, Solid[]>();
  private nextId: number;

  constructor(readonly cfg: MatchConfig, entries: Entry[], readonly seed: number) {
    setFlat(onStation(cfg));
    this.map = onStation(cfg) ? stationMap(seed) : buildMap(seed);
    this.rand = seeded(seed ^ 0x55aa);
    this.nextId = this.map.nextId + 1000;
    for (const s of this.map.solids) this.index(s);
    for (const l of this.map.loot) this.loot.set(l.id, l);
    const royale = isRoyale(cfg.mode);
    if (!royale) this.loot.clear();
    this.vehicles = royale ? this.map.cars.map((c) => ({ ...c, y: height(c.x, c.z), speed: 0, hp: 500, driver: -1 })) : [];
    const a = this.rand() * Math.PI * 2;
    this.plane = { x: -Math.cos(a) * 430, z: -Math.sin(a) * 430, dx: Math.cos(a), dz: Math.sin(a), t: 0 };
    entries.forEach((e, i) => this.addActor(e, i));
    if (royale) for (const p of this.actors) { p.state = 'plane'; p.x = this.plane.x; p.z = this.plane.z; p.y = 140; }
    else if (cfg.mode === 'training') this.setupTraining();
    else this.startRound();
  }

  private addActor(e: Entry, i: number) {
    const temper = TEMPERS[Math.floor(this.rand() * TEMPERS.length)];
    const p: Actor = {
      i, name: e.name, team: e.team, look: e.look, net: e.net, local: e.local,
      x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, state: 'alive', hp: 100, vest: 0, helmet: 0, armor: 0,
      guns: [null, null, null, { id: 'fists', mag: 0 }], slot: 3, ammo: { light: 0, rifle: 0, shell: 0, heavy: 0 },
      medkit: 0, drink: 0, nade: 0, smoke: 0, wall: 1, scope: false, bag: false,
      cool: 0, reloading: 0, healing: 0, boost: 0, bloom: 0, slide: 0, skillT: 0, skillCd: 0, car: -1,
      kills: 0, damage: 0, money: 800, respawn: 0, place: 0, bleed: 0, reviving: 0,
      input: noInput(), prev: noInput(), moved: 0, fired: 0, hurtBy: -1, hurtT: 0, ads: false, crouch: false,
    };
    if (e.bot) p.bot = new Bot(temper, this.cfg.difficulty, seeded(this.seed + i * 977));
    this.actors.push(p);
  }

  // ---------- spatial helpers ----------
  private index(s: Solid) {
    const ext = s.r || Math.hypot(s.hx, s.hz);
    for (let x = Math.floor((s.x - ext) / CELL); x <= Math.floor((s.x + ext) / CELL); x++)
      for (let z = Math.floor((s.z - ext) / CELL); z <= Math.floor((s.z + ext) / CELL); z++) {
        const k = (x + 512) * 1024 + z + 512;
        (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(s);
      }
  }
  addSolid(s: Solid) { this.map.solids.push(s); this.index(s); }
  removeSolid(id: number) {
    const i = this.map.solids.findIndex((s) => s.id === id);
    if (i < 0) return;
    this.map.solids.splice(i, 1);
    for (const list of this.grid.values()) { const j = list.findIndex((s) => s.id === id); if (j >= 0) list.splice(j, 1); }
  }
  near(x: number, z: number): Solid[] { return this.grid.get(key(x, z)) ?? []; }

  /** Push a circle of the given radius out of any solid it overlaps at this height. */
  collide(p: { x: number; z: number; y: number }, radius: number, tall = 1.7) {
    for (let ox = -1; ox <= 1; ox += 2) for (let oz = -1; oz <= 1; oz += 2)
      for (const s of this.near(p.x + ox * radius, p.z + oz * radius)) {
        if (s.kind === 'roof' || p.y >= s.y1 - 0.35 || p.y + tall <= s.y0) continue;
        const dx = p.x - s.x, dz = p.z - s.z;
        if (s.r) {
          const d = Math.hypot(dx, dz), min = s.r + radius;
          if (d < min && d > 1e-4) { p.x = s.x + (dx / d) * min; p.z = s.z + (dz / d) * min; }
          continue;
        }
        const lx = dx * s.cos + dz * s.sin, lz = -dx * s.sin + dz * s.cos;
        const px = s.hx + radius - Math.abs(lx), pz = s.hz + radius - Math.abs(lz);
        if (px <= 0 || pz <= 0) continue;
        const nx = px < pz ? (lx < 0 ? -px : px) : 0, nz = px < pz ? 0 : lz < 0 ? -pz : pz;
        p.x += nx * s.cos - nz * s.sin;
        p.z += nx * s.sin + nz * s.cos;
      }
  }

  /** Distance to the first solid or ground along a ray. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): { d: number; solid?: Solid } {
    let best = max, hit: Solid | undefined;
    const seen = new Set<number>();
    for (let s = 0; s <= best + CELL; s += CELL / 2) {
      const cx = ox + dx * Math.min(s, max), cz = oz + dz * Math.min(s, max);
      for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
        if (gx && gz) continue;
        for (const q of this.near(cx + gx * 4, cz + gz * 4)) {
          if (seen.has(q.id)) continue;
          seen.add(q.id);
          const d = rayHit(q, ox, oy, oz, dx, dy, dz);
          if (d >= 0 && d < best) { best = d; hit = q; }
        }
      }
    }
    for (let d = 2; d < best; d += 3) if (oy + dy * d < height(ox + dx * d, oz + dz * d)) { best = d; hit = undefined; break; }
    return { d: best, solid: hit };
  }

  eye(p: Actor) { return p.y + (p.state === 'down' ? 0.5 : p.crouch ? 1.1 : 1.6); }

  canSee(a: Actor, b: Actor) {
    const dx = b.x - a.x, dy = this.eye(b) - 0.3 - this.eye(a), dz = b.z - a.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    if (this.smokes.some((s) => segmentNear(a.x, a.z, b.x, b.z, s.x, s.z) < 5)) return false;
    return this.raycast(a.x, this.eye(a), a.z, dx / d, dy / d, dz / d, d).d >= d - 0.5;
  }

  // ---------- events ----------
  emit(e: GameEvent) { this.events.push(e); }

  addLoot(x: number, z: number, item: Item, y = height(x, z)) {
    const l: Loot = { id: this.nextId++, x, z, y, item, taken: false };
    this.loot.set(l.id, l);
    this.emit({ e: 'loot', l });
  }

  // ---------- modes ----------
  private setupTraining() {
    const p = this.actors[0];
    p.x = 0; p.z = 40; p.y = height(0, 40);
    let n = 0;
    for (const id of Object.keys(WEAPONS)) if (id !== 'fists') {
      const x = -16 + n++ * 4, ammo = WEAPONS[id].ammo!;
      this.addLoot(x, 33, { kind: 'gun', id, n: 1 });
      this.addLoot(x, 30, { kind: 'ammo', id: ammo, n: 200 });
    }
    for (const [i, kind] of (['medkit', 'nade', 'smoke', 'wall', 'scope', 'bag'] as const).entries()) this.addLoot(-10 + i * 4, 46, { kind, n: 5 });
    this.addLoot(14, 46, { kind: 'vest', n: 3 });
    this.addLoot(18, 46, { kind: 'helmet', n: 3 });
    for (const d of this.actors.slice(1)) { d.bot = undefined; d.x = (d.i - 4) * 6; d.z = -20 - d.i * 6; d.y = height(d.x, d.z); }
  }

  startRound() {
    const tdm = this.cfg.mode === 'tdm';
    this.buying = !tdm;
    this.roundTimer = tdm ? 0 : 12;
    this.zone = { x: 0, z: 0, r: 95, nx: 0, nz: 0, nr: tdm ? 95 : 15, stage: 0, timer: tdm ? 1e9 : 70, shrinking: false, dps: 8 };
    this.nades = [];
    this.smokes = [];
    for (const s of this.map.solids.filter((q) => q.kind === 'shield')) { this.removeSolid(s.id); this.emit({ e: 'break', id: s.id }); }
    for (const p of this.actors) this.spawnAtBase(p);
    if (!tdm) this.emit({ e: 'say', text: `Round ${this.round}: buy your weapons` });
  }

  private spawnAtBase(p: Actor) {
    const side = p.team === 0 ? -1 : 1;
    p.x = side * 62 + (this.rand() - 0.5) * 16;
    p.z = (this.rand() - 0.5) * 36;
    p.yaw = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    if (onStation(this.cfg)) {
      // Opposite ends of the long corridors, facing the ring hall.
      p.x = (this.rand() - 0.5) * 4.5;
      p.z = side * (28 + this.rand() * 10);
      p.yaw = side > 0 ? 0 : Math.PI;
    }
    p.y = height(p.x, p.z);
    const survived = p.state === 'alive' && this.cfg.mode === 'skirmish' && this.round > 1;
    p.state = 'alive'; p.hp = 100; p.vy = 0; p.reloading = 0; p.healing = 0; p.respawn = 0; p.skillT = 0;
    if (this.cfg.mode === 'tdm') {
      const id = ['rifle', 'smg', 'carbine', 'shotgun', 'dmr'][p.i % 5];
      p.guns = [{ id, mag: WEAPONS[id].mag }, null, { id: 'pistol', mag: 12 }, { id: 'fists', mag: 0 }];
      p.ammo = { light: 200, rifle: 200, shell: 40, heavy: 20 };
      p.slot = 0; p.vest = 1; p.armor = 60; p.helmet = 1; p.medkit = 2; p.wall = 2; p.nade = 1;
    } else if (!survived) {
      p.guns = [null, null, { id: 'pistol', mag: 12 }, { id: 'fists', mag: 0 }];
      p.ammo = { light: 60, rifle: 0, shell: 0, heavy: 0 };
      p.slot = 2; p.vest = 0; p.armor = 0; p.helmet = 0; p.medkit = 1; p.wall = 1; p.nade = 0; p.smoke = 0;
    }
  }

  buy(i: number, what: string) {
    const p = this.actors[i];
    if (!this.buying || p.state !== 'alive') return false;
    const costs: Record<string, number> = { medkit: 200, nade: 300, smoke: 200, wall: 250, vest: 600, helmet: 400 };
    const gun = WEAPONS[what];
    const cost = gun ? gun.price : costs[what];
    if (cost === undefined || p.money < cost) return false;
    p.money -= cost;
    if (gun) {
      this.give(p, { kind: 'gun', id: what, n: 1 }, false);
      p.ammo[gun.ammo!] += gun.mag * 4;
    } else if (what === 'vest') { p.vest = 2; p.armor = 90; }
    else if (what === 'helmet') p.helmet = 2;
    else (p as any)[what]++;
    return true;
  }

  // ---------- items ----------
  private cap(p: Actor, n: number) { return Math.round(n * (p.bag ? 1.6 : 1)); }

  /** Returns true when the item was taken. */
  give(p: Actor, item: Item, dropOld = true): boolean {
    switch (item.kind) {
      case 'gun': {
        const g = WEAPONS[item.id!];
        let slot = g.slot === 'pistol' ? 2 : !p.guns[0] ? 0 : !p.guns[1] ? 1 : p.slot < 2 ? p.slot : 0;
        const old = p.guns[slot];
        if (old && dropOld) this.addLoot(p.x + 1, p.z + 1, { kind: 'gun', id: old.id, n: 1 }, p.y);
        p.guns[slot] = { id: item.id!, mag: g.mag };
        if (p.slot > 1 || p.slot === slot) p.slot = slot;
        p.reloading = 0;
        return true;
      }
      case 'ammo': {
        const k = item.id as AmmoType, max = this.cap(p, AMMO_PACK[k] * 6);
        if (p.ammo[k] >= max) return false;
        p.ammo[k] = Math.min(max, p.ammo[k] + item.n);
        return true;
      }
      case 'vest':
        if (p.vest > item.n || (p.vest === item.n && p.armor >= item.n * 45)) return false;
        p.vest = item.n; p.armor = item.n * 45; return true;
      case 'helmet': if (p.helmet >= item.n) return false; p.helmet = item.n; return true;
      case 'scope': if (p.scope) return false; p.scope = true; return true;
      case 'bag': if (p.bag) return false; p.bag = true; return true;
      default: {
        const max = this.cap(p, { medkit: 5, drink: 4, nade: 3, smoke: 3, wall: 4 }[item.kind]);
        if (p[item.kind] >= max) return false;
        p[item.kind] = Math.min(max, p[item.kind] + item.n);
        return true;
      }
    }
  }

  nearestLoot(p: Actor, reach = 2.6): Loot | undefined {
    let best: Loot | undefined, bd = reach;
    for (const l of this.loot.values()) {
      const d = Math.hypot(l.x - p.x, l.z - p.z);
      if (d < bd && Math.abs(l.y - p.y) < 3) { bd = d; best = l; }
    }
    return best;
  }

  private take(p: Actor, l: Loot) {
    if (!this.give(p, l.item)) return;
    this.loot.delete(l.id);
    this.emit({ e: 'take', id: l.id });
  }

  // ---------- combat ----------
  private shooting = new Map<number, Map<number, number>>();
  /** Only a few bots may fire at the same person at once, so no one is deleted by a crowd. */
  mayShoot(bot: Actor, human: Actor, limit: number) {
    const on = this.shooting.get(human.i) ?? this.shooting.set(human.i, new Map()).get(human.i)!;
    for (const [i, until] of on) if (until < this.time || this.actors[i].state !== 'alive') on.delete(i);
    if (!on.has(bot.i) && on.size >= limit) return false;
    on.set(bot.i, this.time + 1.2);
    return true;
  }

  gunOf(p: Actor) { return p.guns[p.slot] ?? p.guns[3]!; }

  private fire(p: Actor) {
    const gun = this.gunOf(p), g = WEAPONS[gun.id];
    if (p.cool > 0 || p.reloading > 0) return;
    if (g.ammo && gun.mag <= 0) { this.startReload(p); return; }
    if (!g.auto && p.prev.fire && !p.bot) return;
    p.cool = g.rate;
    p.healing = 0;
    p.fired = this.time;
    if (g.ammo) gun.mag--;
    const steady = p.look.survivor === 'wren' && p.skillT > 0;
    // People shoot tighter than bots, and far tighter down the sights.
    const sights = p.ads ? (p.bot ? 0.45 : g.zoom > 2 || p.scope ? 0.08 : 0.25) : p.bot ? 1 : 0.7;
    const spread = (g.spread * (p.crouch ? 0.7 : 1) * (p.moved > 0.5 ? 1.35 : 1) + (steady ? 0 : p.bloom * (p.bot ? 1 : 0.5))) * sights;
    p.bloom = Math.min(0.05, p.bloom + g.spread * 0.45);
    const ey = this.eye(p), ends: number[][] = [];
    for (let n = 0; n < g.pellets; n++) {
      const yaw = p.yaw + (this.rand() - 0.5) * spread * 2, pitch = p.pitch + (this.rand() - 0.5) * spread * 2;
      const cp = Math.cos(pitch);
      const dx = -Math.sin(yaw) * cp, dy = Math.sin(pitch), dz = -Math.cos(yaw) * cp;
      const wall = this.raycast(p.x, ey, p.z, dx, dy, dz, g.range);
      let hit: Actor | undefined, hd = wall.d, head = false;
      for (const q of this.actors) {
        if (q === p || q.team === p.team || (q.state !== 'alive' && q.state !== 'down' && q.state !== 'fall') || q.car >= 0) continue;
        const tall = q.state === 'down' ? 0.7 : q.crouch ? 1.35 : 1.85;
        const t = (q.x - p.x) * dx + (q.z - p.z) * dz; // closest approach on the ground plane
        const flat = dx * dx + dz * dz;
        if (flat < 1e-6) continue;
        const d = t / flat;
        if (d < 0 || d > hd) continue;
        if (Math.hypot(p.x + dx * d - q.x, p.z + dz * d - q.z) > (g.ammo ? (p.bot ? 0.45 : 0.68) : 0.9)) continue;
        const hy = ey + dy * d - q.y;
        if (hy < (p.bot ? -0.1 : -0.25) || hy > tall + (p.bot ? 0.1 : 0.25)) continue;
        hit = q; hd = d; head = hy > tall - 0.35 && !!g.ammo;
      }
      if (hit) {
        const falloff = hd > g.range * 0.6 ? 0.7 : 1;
        this.hurt(hit, g.dmg * falloff * (head ? 1.9 : 1), p, head, g.name);
      } else {
        const car = this.vehicles.find((v) => v.hp > 0 && rayPoint(p.x, ey, p.z, dx, dy, dz, v.x, v.y + 0.9, v.z, wall.d) < 1.6);
        if (car) this.damageCar(car, g.dmg, p);
        else if (wall.solid?.kind === 'shield') this.damageWall(wall.solid, g.dmg);
      }
      ends.push([+(p.x + dx * hd).toFixed(1), +(ey + dy * hd).toFixed(1), +(p.z + dz * hd).toFixed(1)]);
    }
    this.emit({ e: 'shot', a: p.i, w: gun.id, to: ends });
  }

  private damageWall(s: Solid, dmg: number) {
    s.hp -= dmg;
    if (s.hp <= 0) { this.removeSolid(s.id); this.emit({ e: 'break', id: s.id }); }
  }

  private damageCar(v: Vehicle, dmg: number, by: Actor) {
    v.hp -= dmg;
    if (v.hp > 0) return;
    this.emit({ e: 'boom', x: v.x, y: v.y, z: v.z, smoke: false });
    const d = v.driver >= 0 ? this.actors[v.driver] : null;
    v.driver = -1;
    if (d) { d.car = -1; this.hurt(d, 60, by, false, 'an exploding buggy'); }
  }

  hurt(q: Actor, dmg: number, by: Actor | null, head: boolean, cause: string) {
    if (by?.bot && !q.bot) dmg *= DIFFICULTY[this.cfg.difficulty].hurt;
    if (q.state === 'dead' || q.state === 'plane' || this.over || this.buying) return;
    if (q.look.survivor === 'rook' && q.skillT > 0) dmg *= 0.65;
    if (by && head && q.helmet) dmg *= 1 - q.helmet * 0.15;
    else if (by && !head && q.armor > 0) {
      const soak = Math.min(q.armor, dmg * (0.2 + q.vest * 0.1));
      q.armor -= soak; dmg -= soak;
      if (q.armor <= 0) q.vest = 0;
    }
    if (by && by !== q) { by.damage += Math.min(q.hp, dmg); q.hurtBy = by.i; q.hurtT = this.time; }
    q.hp -= dmg;
    q.healing = 0;
    if (q.hp > 0) return;
    const mates = this.actors.some((o) => o !== q && o.team === q.team && o.state === 'alive');
    if (q.state === 'alive' && mates && isRoyale(this.cfg.mode)) {
      q.state = 'down'; q.hp = 100; q.bleed = 0; q.crouch = false;
      this.leaveCar(q);
      this.emit({ e: 'feed', text: `${by?.name ?? cause} knocked ${q.name}` });
      return;
    }
    this.kill(q, by, cause, head);
  }

  private kill(q: Actor, by: Actor | null, cause: string, head = false) {
    q.state = 'dead'; q.hp = 0;
    this.leaveCar(q);
    const credit = by && by !== q ? by : q.hurtBy >= 0 && this.time - q.hurtT < 12 ? this.actors[q.hurtBy] : null;
    if (credit && credit.team !== q.team) {
      credit.kills++;
      credit.money += 500;
      if (this.cfg.mode === 'tdm') this.score[credit.team]++;
    }
    this.emit({ e: 'feed', text: credit ? `${credit.name} eliminated ${q.name} (${cause}${head ? ', headshot' : ''})` : `${q.name} was taken by ${cause}` });
    if (this.cfg.mode === 'tdm') q.respawn = 4;
    if (this.cfg.mode === 'training') q.respawn = 3;
    if (isRoyale(this.cfg.mode)) {
      // Drop a death box of everything carried.
      const items: Item[] = q.guns.slice(0, 3).filter(Boolean).map((g) => ({ kind: 'gun', id: g!.id, n: 1 }));
      for (const k of Object.keys(q.ammo) as AmmoType[]) if (q.ammo[k] > 0) items.push({ kind: 'ammo', id: k, n: q.ammo[k] });
      for (const k of ['medkit', 'nade', 'wall'] as const) if (q[k] > 0) items.push({ kind: k, n: q[k] });
      if (q.vest) items.push({ kind: 'vest', n: q.vest });
      if (q.helmet) items.push({ kind: 'helmet', n: q.helmet });
      items.forEach((it, n) => this.addLoot(q.x + Math.cos(n) * 1.4, q.z + Math.sin(n) * 1.4, it, q.y));
    }
  }

  private startReload(p: Actor) {
    const gun = this.gunOf(p), g = WEAPONS[gun.id];
    if (!g.ammo || p.reloading > 0 || gun.mag >= g.mag || p.ammo[g.ammo] <= 0) return;
    p.reloading = g.reload * (p.look.survivor === 'wren' && p.skillT > 0 ? 0.55 : 1);
  }

  private leaveCar(p: Actor) {
    if (p.car < 0) return;
    const v = this.vehicles[p.car];
    v.driver = -1;
    p.car = -1;
    p.x += Math.cos(v.heading) * 2.2;
    p.z -= Math.sin(v.heading) * 2.2;
  }

  private useSkill(p: Actor) {
    if (p.skillCd > 0 || p.state !== 'alive') return;
    const s = SURVIVORS.find((q) => q.id === p.look.survivor) ?? SURVIVORS[0];
    p.skillCd = s.cooldown;
    p.skillT = s.id === 'sana' || s.id === 'wren' ? 6 : 5;
    if (s.id === 'brick') p.wall = Math.min(6, p.wall + 2);
    if (s.id === 'juno') this.emit({ e: 'scan', team: p.team, t: 5 });
  }

  private placeWall(p: Actor) {
    if (p.wall <= 0) return;
    p.wall--;
    const x = p.x - Math.sin(p.yaw) * 1.8, z = p.z - Math.cos(p.yaw) * 1.8, y = height(x, z);
    const s: Solid = { x, z, hx: 1.7, hz: 0.22, r: 0, cos: Math.cos(-p.yaw), sin: Math.sin(-p.yaw), y0: y - 0.5, y1: y + 2.1, hp: 320, kind: 'shield', id: this.nextId++ };
    this.addSolid(s);
    this.emit({ e: 'wall', s });
  }

  private throwNade(p: Actor, smoke: boolean) {
    if ((smoke ? p.smoke : p.nade) <= 0) return;
    smoke ? p.smoke-- : p.nade--;
    const cp = Math.cos(p.pitch + 0.25);
    this.nades.push({ x: p.x, y: this.eye(p), z: p.z, vx: -Math.sin(p.yaw) * cp * 22, vy: Math.sin(p.pitch + 0.25) * 22 + 2, vz: -Math.cos(p.yaw) * cp * 22, t: 2.2, owner: p.i, smoke });
  }

  private interact(p: Actor) {
    if (p.car >= 0) { this.leaveCar(p); return; }
    const mate = this.actors.find((q) => q.team === p.team && q.state === 'down' && q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 2.5);
    if (mate) { p.reviving = 4; return; }
    const v = this.vehicles.findIndex((c) => c.hp > 0 && c.driver < 0 && Math.hypot(c.x - p.x, c.z - p.z) < 3.5);
    const l = this.nearestLoot(p);
    if (l) this.take(p, l);
    else if (v >= 0) { p.car = v; this.vehicles[v].driver = p.i; p.crouch = false; }
  }

  // ---------- movement ----------
  move(p: Actor, inp: Input, dt: number) {
    p.yaw = inp.yaw;
    p.pitch = Math.max(-1.3, Math.min(1.3, inp.pitch));
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = -fz, rz = fx;
    let mx = inp.mx, mz = inp.mz;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const wx = fx * mz + rx * mx, wz = fz * mz + rz * mx;

    if (p.state === 'plane') return;
    if (p.state === 'fall') {
      const ground = height(p.x, p.z);
      const open = p.y - ground < 55;
      const dive = !open && inp.mz > 0.5 && inp.pitch < -0.4;
      p.y -= (open ? 9 : dive ? 46 : 26) * dt;
      p.x += wx * (open ? 13 : 22) * dt;
      p.z += wz * (open ? 13 : 22) * dt;
      // Settle on a roof when coming down over one.
      let floor = ground;
      for (const s of this.near(p.x, p.z)) if (s.kind === 'roof' && Math.abs(p.x - s.x) < s.hx && Math.abs(p.z - s.z) < s.hz) floor = s.y1;
      if (p.y <= floor) { p.y = floor; p.state = 'alive'; p.vy = 0; }
      return;
    }
    if (p.car >= 0) {
      const v = this.vehicles[p.car];
      v.speed += (inp.mz * 26 - v.speed * 0.9) * dt;
      v.heading -= inp.mx * 1.8 * dt * Math.max(-1, Math.min(1, v.speed / 8));
      const nx = v.x - Math.sin(v.heading) * v.speed * dt, nz = v.z - Math.cos(v.heading) * v.speed * dt;
      const at = { x: nx, z: nz, y: height(nx, nz) };
      this.collide(at, 1.5);
      if (Math.hypot(at.x - nx, at.z - nz) > 0.05) v.speed *= 0.4;
      if (height(at.x, at.z) < -0.5) v.speed = -v.speed * 0.3;
      else { v.x = at.x; v.z = at.z; }
      v.y = height(v.x, v.z);
      p.x = v.x; p.z = v.z; p.y = v.y;
      p.moved = Math.abs(v.speed) / 20;
      return;
    }
    // Crouching out of a sprint becomes a slide.
    if (inp.crouch && !p.crouch && p.state === 'alive' && p.moved > 1.25 && p.vy === 0) p.slide = 0.6;
    p.slide = inp.crouch ? Math.max(0, p.slide - dt) : 0;
    p.crouch = inp.crouch && p.state === 'alive';
    let speed = p.state === 'down' ? 1.3 : p.crouch ? 2.6 : inp.sprint && mz > 0.5 && !p.ads ? 7.4 : 5.2;
    if (p.slide > 0) speed = 5 + p.slide * 8;
    if (p.ads) speed *= 0.6;
    if (p.healing > 0) speed *= 0.5;
    if (p.look.survivor === 'vex' && p.skillT > 0) speed *= 1.45;
    if (p.boost > 0) speed *= 1.1;
    if (p.y < 0) speed *= 0.6; // wading
    const ox = p.x, oz = p.z;
    p.x = Math.max(-HALF - 30, Math.min(HALF + 30, p.x + wx * speed * dt));
    p.z = Math.max(-HALF - 30, Math.min(HALF + 30, p.z + wz * speed * dt));
    this.collide(p, 0.4);
    if (height(p.x, p.z) < -1.6) { p.x = ox; p.z = oz; }
    p.moved = Math.hypot(p.x - ox, p.z - oz) / Math.max(dt, 1e-3) / 5;

    // Floor is the terrain or the top of a crate or rock under the feet.
    let floor = height(p.x, p.z);
    for (const s of this.near(p.x, p.z)) {
      if (s.kind !== 'crate' && s.kind !== 'rock' && s.kind !== 'roof') continue;
      const on = s.r ? Math.hypot(p.x - s.x, p.z - s.z) < s.r : Math.abs(p.x - s.x) < s.hx && Math.abs(p.z - s.z) < s.hz;
      if (on && s.y1 > floor && p.y >= s.y1 - 0.4) floor = s.y1;
    }
    p.vy -= 20 * dt;
    p.y += p.vy * dt;
    if (p.y <= floor) { p.y = floor; p.vy = 0; }
  }

  private act(p: Actor, dt: number) {
    const inp = p.input, was = p.prev;
    const pressed = {} as Record<(typeof PRESSES)[number], boolean>;
    for (const k of PRESSES) pressed[k] = inp[k] > was[k];
    p.ads = inp.ads && p.state === 'alive' && p.car < 0;

    if (p.state === 'plane') { if (pressed.jump && this.plane.t > 2) p.state = 'fall'; }
    if (p.state === 'alive') {
      if (pressed.jump && p.vy === 0 && p.car < 0) { p.vy = 6.8; p.y += 0.02; }
      if (pressed.use) this.interact(p);
      if (pressed.swap) {
        for (let n = 1; n <= 4; n++) { const s = (p.slot + n) % 4; if (p.guns[s]) { p.slot = s; break; } }
        p.reloading = 0; p.cool = 0.25;
      }
      if (pressed.reload) this.startReload(p);
      if (pressed.heal && p.healing <= 0 && p.hp < 100) {
        if (p.medkit > 0) p.healing = 3.5;
        else if (p.drink > 0) { p.drink--; p.boost = 15; }
      }
      if (pressed.wall && p.car < 0) this.placeWall(p);
      if (pressed.nade) this.throwNade(p, false);
      if (pressed.smoke) this.throwNade(p, true);
      if (pressed.skill) this.useSkill(p);
      if (inp.fire && p.car < 0 && !this.buying) this.fire(p);
      const held = this.gunOf(p), spec = WEAPONS[held.id];
      if (spec.ammo && held.mag === 0 && p.reloading <= 0 && p.cool <= 0 && p.ammo[spec.ammo] > 0) this.startReload(p);
      // Walk over ammo and supplies to collect them.
      for (const l of this.loot.values()) {
        const k = l.item.kind;
        // Guns are collected too while a primary slot is empty.
        const spare = !p.bot && k === 'gun' && WEAPONS[l.item.id!].slot === 'primary' && (!p.guns[0] || !p.guns[1]) && !p.guns.some((g) => g?.id === l.item.id);
        if ((k !== 'gun' || spare) && Math.abs(l.x - p.x) < 1.3 && Math.abs(l.z - p.z) < 1.3 && Math.abs(l.y - p.y) < 2) this.take(p, l);
      }
    }

    this.move(p, inp, dt);

    p.cool = Math.max(0, p.cool - dt);
    p.bloom = Math.max(0, p.bloom - dt * 0.09);
    if (p.reloading > 0) {
      p.reloading -= dt;
      if (p.reloading <= 0) {
        const gun = this.gunOf(p), g = WEAPONS[gun.id];
        if (g.ammo) { const n = Math.min(g.mag - gun.mag, p.ammo[g.ammo]); gun.mag += n; p.ammo[g.ammo] -= n; }
      }
    }
    if (p.healing > 0) {
      p.healing -= dt;
      if (p.healing <= 0 && p.medkit > 0) { p.medkit--; p.hp = Math.min(100, p.hp + 65); }
    }
    if (p.boost > 0 && p.state === 'alive') { p.boost -= dt; p.hp = Math.min(100, p.hp + dt * 2.5); }
    if (p.skillT > 0) {
      p.skillT -= dt;
      if (p.look.survivor === 'sana') for (const q of this.actors) if (q.team === p.team && q.state === 'alive' && Math.hypot(q.x - p.x, q.z - p.z) < 12) q.hp = Math.min(100, q.hp + dt * 6);
    }
    p.skillCd = Math.max(0, p.skillCd - dt);
    if (p.reviving > 0) {
      const mate = this.actors.find((q) => q.team === p.team && q.state === 'down' && Math.hypot(q.x - p.x, q.z - p.z) < 3);
      if (!mate || p.state !== 'alive' || p.moved > 0.3) p.reviving = 0;
      else if ((p.reviving -= dt) <= 0) { mate.state = 'alive'; mate.hp = 30; p.reviving = 0; this.emit({ e: 'feed', text: `${p.name} revived ${mate.name}` }); }
    }
    if (p.state === 'down') {
      p.bleed += dt;
      p.hp -= dt * 2.2;
      const mates = this.actors.some((o) => o.team === p.team && o.state === 'alive');
      if (p.hp <= 0 || !mates) this.kill(p, null, 'their wounds');
    }
    p.prev = { ...inp };
  }

  // ---------- main step ----------
  step(dt: number) {
    if (this.over) return;
    this.time += dt;
    const royale = isRoyale(this.cfg.mode);
    if (royale) {
      const pl = this.plane;
      pl.t += dt;
      pl.x += pl.dx * 42 * dt;
      pl.z += pl.dz * 42 * dt;
      for (const p of this.actors) if (p.state === 'plane') {
        p.x = pl.x; p.z = pl.z; p.y = 140;
        if (pl.t > 19) p.state = 'fall';
      }
    }
    if (this.buying) {
      this.roundTimer -= dt;
      for (const p of this.actors) if (p.bot && p.money > 0) p.bot.shop(this, p);
      if (this.roundTimer <= 0) { this.buying = false; this.emit({ e: 'say', text: 'Fight!' }); }
    }
    for (const p of this.actors) {
      if (p.state === 'dead') {
        if (p.respawn > 0 && (p.respawn -= dt) <= 0) {
          if (this.cfg.mode === 'tdm') this.spawnAtBase(p);
          else { p.state = 'alive'; p.hp = 100; }
        }
        continue;
      }
      if (p.bot) p.input = p.bot.think(this, p, dt);
      if (this.buying) p.input = { ...p.input, mx: 0, mz: 0, fire: false };
      this.act(p, dt);
    }
    this.stepWorld(dt);
    this.stepZone(dt);
    this.checkEnd(dt);
  }

  private stepWorld(dt: number) {
    // Shield walls wear out, so tight corridors never stay sealed.
    for (const s of this.map.solids.filter((q) => q.kind === 'shield')) this.damageWall(s, dt * 16);
    for (const v of this.vehicles) {
      if (v.driver < 0) { v.speed *= 1 - dt * 2; continue; }
      const d = this.actors[v.driver];
      if (Math.abs(v.speed) > 8) for (const q of this.actors)
        if (q.team !== d.team && q.state === 'alive' && q.car < 0 && Math.hypot(q.x - v.x, q.z - v.z) < 1.9) { this.hurt(q, Math.abs(v.speed) * 4, d, false, 'a buggy'); v.speed *= 0.6; }
    }
    for (const n of this.nades) {
      n.t -= dt;
      n.vy -= 16 * dt;
      const before = { x: n.x, z: n.z };
      n.x += n.vx * dt; n.z += n.vz * dt; n.y += n.vy * dt;
      const at = { x: n.x, z: n.z, y: n.y };
      this.collide(at, 0.15, 0.3);
      if (at.x !== n.x || at.z !== n.z) { n.x = before.x; n.z = before.z; n.vx *= -0.4; n.vz *= -0.4; }
      const g = height(n.x, n.z) + 0.15;
      if (n.y < g) { n.y = g; n.vy *= -0.35; n.vx *= 0.7; n.vz *= 0.7; }
      if (n.t > 0) continue;
      this.emit({ e: 'boom', x: n.x, y: n.y, z: n.z, smoke: n.smoke });
      if (n.smoke) { this.smokes.push({ x: n.x, y: n.y, z: n.z, t: 14 }); continue; }
      const by = this.actors[n.owner];
      for (const q of this.actors) {
        const d = Math.hypot(q.x - n.x, q.y + 1 - n.y, q.z - n.z);
        if (d < 7 && (q.team !== by.team || q === by) && q.car < 0) this.hurt(q, 120 * (1 - d / 7), by, false, 'a frag');
      }
      for (const s of this.map.solids.filter((q) => q.kind === 'shield' && Math.hypot(q.x - n.x, q.z - n.z) < 6)) this.damageWall(s, 200);
    }
    this.nades = this.nades.filter((n) => n.t > 0);
    for (const s of this.smokes) s.t -= dt;
    this.smokes = this.smokes.filter((s) => s.t > 0);

    if (isRoyale(this.cfg.mode) && (this.nextDrop -= dt) <= 0) {
      this.nextDrop = 100;
      const x = this.zone.nx + (this.rand() - 0.5) * this.zone.nr, z = this.zone.nz + (this.rand() - 0.5) * this.zone.nr;
      randomLoot(this.rand, true).concat({ kind: 'medkit', n: 3 }, { kind: 'vest', n: 3 }, { kind: 'helmet', n: 3 }, { kind: 'scope', n: 1 })
        .forEach((it, i) => this.addLoot(x + Math.cos(i) * 1.5, z + Math.sin(i) * 1.5, it));
      this.emit({ e: 'airdrop', x, z });
      this.emit({ e: 'say', text: 'A supply drop has landed' });
    }
  }

  private stepZone(dt: number) {
    const z = this.zone;
    if (this.cfg.mode === 'training' || this.cfg.mode === 'tdm') return;
    const royale = isRoyale(this.cfg.mode);
    if (royale && this.plane.t < 19) return;
    if (this.buying) return;
    z.timer -= dt;
    if (!z.shrinking && z.timer <= 0) {
      z.shrinking = true;
      z.timer = royale ? 30 : 25;
      if (royale) {
        z.stage++;
        z.nr = [230, 140, 80, 40, 16, 0][z.stage - 1] ?? 0;
        const room = Math.max(0, Math.min(z.r, 420) - z.nr), a = this.rand() * Math.PI * 2, d = Math.sqrt(this.rand()) * room * 0.8;
        z.nx = z.x + Math.cos(a) * d; z.nz = z.z + Math.sin(a) * d;
        z.dps = [1, 2, 3.5, 6, 9, 12][z.stage - 1] ?? 14;
        this.emit({ e: 'say', text: 'The safe zone is shrinking' });
      }
    }
    if (z.shrinking) {
      const k = Math.min(1, dt / Math.max(dt, z.timer + dt));
      z.r += (z.nr - z.r) * k; z.x += (z.nx - z.x) * k; z.z += (z.nz - z.z) * k;
      if (z.timer <= 0) { z.shrinking = false; z.timer = royale ? 35 : 1e9; }
    }
    for (const p of this.actors)
      if ((p.state === 'alive' || p.state === 'down') && Math.hypot(p.x - z.x, p.z - z.z) > z.r) {
        p.hp -= z.dps * dt;
        if (p.hp <= 0) this.kill(p, null, 'the storm');
      }
  }

  private checkEnd(dt: number) {
    const mode = this.cfg.mode;
    if (mode === 'training') return;
    if (mode === 'tdm') {
      if (this.score[0] >= goalOf(this.cfg) || this.score[1] >= goalOf(this.cfg) || this.time > 420) this.finish(this.score[0] >= this.score[1] ? 0 : 1);
      return;
    }
    const alive = new Set(this.actors.filter((p) => p.state !== 'dead' && p.state !== 'down').map((p) => p.team));
    const size = MODES.find((m) => m.id === mode)!.team;
    if (mode === 'skirmish') {
      if (this.roundTimer < -100) return;
      if (this.roundTimer > -0.001 && this.buying) return;
      if (alive.size > 1) return;
      this.roundTimer -= dt;
      if (this.roundTimer > -3) return;
      const win = alive.size ? [...alive][0] : 0;
      this.score[win]++;
      if (this.score[win] >= 4) { this.finish(win); return; }
      for (const p of this.actors) p.money += p.team === win ? 2000 : 1400;
      this.round++;
      this.startRound();
      return;
    }
    // Battle royale: record placement as each team is wiped out.
    const standing = new Set(this.actors.filter((p) => p.state !== 'dead').map((p) => p.team));
    for (const p of this.actors) if (p.state === 'dead' && !p.place && !standing.has(p.team)) p.place = standing.size + 1;
    if (standing.size <= 1 && this.actors.length > size) this.finish([...standing][0] ?? -1);
  }

  private finish(team: number) {
    this.over = true;
    this.winner = team;
    for (const p of this.actors) if (p.team === team) p.place = 1;
    else if (!p.place) p.place = 2;
  }
}

type Human = { name: string; look: Look; net?: string; local?: boolean; team?: number };

/**
 * Who plays on which side. In team fights the host picks player-versus-player or friends
 * against bots; AI fill then decides whether bots also take the empty friendly slots.
 */
export function fillEntries(cfg: MatchConfig, humans: Human[], aiFill: boolean): Entry[] {
  const offset = Math.floor(Math.random() * BOT_NAMES.length);
  const out: Entry[] = [];
  const bot = (team: number) => {
    const i = out.length;
    out.push({
      name: cfg.mode === 'training' ? `Target ${i}` : BOT_NAMES[(offset + i) % BOT_NAMES.length],
      look: { survivor: SURVIVORS[i % SURVIVORS.length].id, outfit: (i * 3) % 8, gun: i % 6, chute: i % 6 },
      team, bot: true,
    });
  };
  if (isVersus(cfg.mode)) {
    const coop = cfg.teams === 'coop';
    humans.forEach((h, i) => out.push({ ...h, team: coop ? 0 : h.team ?? i % 2 }));
    const count = (t: number) => out.filter((e) => e.team === t).length;
    const size = Math.max(cfg.size ?? 4, count(0), count(1));
    for (const t of [0, 1]) {
      // The enemy side of a friends-versus-AI match is always bots.
      if (aiFill || (coop && t === 1)) for (let n = count(t); n < size; n++) bot(t);
    }
    return out;
  }
  const size = MODES.find((m) => m.id === cfg.mode)!.team;
  humans.forEach((h, i) => out.push({ ...h, team: Math.floor(i / size) }));
  const total = !aiFill ? out.length : cfg.mode === 'training' ? 7 : Math.max(cfg.total, out.length);
  while (out.length < total) bot(Math.floor(out.length / size));
  return out;
}

function segmentNear(ax: number, az: number, bx: number, bz: number, px: number, pz: number) {
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}

function rayPoint(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, px: number, py: number, pz: number, max: number) {
  const t = Math.max(0, Math.min(max, (px - ox) * dx + (py - oy) * dy + (pz - oz) * dz));
  return Math.hypot(ox + dx * t - px, oy + dy * t - py, oz + dz * t - pz);
}

function rayHit(s: Solid, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): number {
  if (s.r) {
    const fx = ox - s.x, fz = oz - s.z, a = dx * dx + dz * dz, b = fx * dx + fz * dz, c = fx * fx + fz * fz - s.r * s.r;
    const disc = b * b - a * c;
    if (disc < 0 || a < 1e-9) return -1;
    const t = (-b - Math.sqrt(disc)) / a, y = oy + dy * t;
    return t >= 0 && y >= s.y0 && y <= s.y1 ? t : -1;
  }
  const rx = ox - s.x, rz = oz - s.z;
  const o = [rx * s.cos + rz * s.sin, oy - (s.y0 + s.y1) / 2, -rx * s.sin + rz * s.cos];
  const d = [dx * s.cos + dz * s.sin, dy, -dx * s.sin + dz * s.cos];
  const h = [s.hx, (s.y1 - s.y0) / 2, s.hz];
  let near = 0, far = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (Math.abs(o[i]) > h[i]) return -1; continue; }
    let a = (-h[i] - o[i]) / d[i], b = (h[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a); far = Math.min(far, b);
    if (near > far) return -1;
  }
  return near > 0 ? near : -1;
}

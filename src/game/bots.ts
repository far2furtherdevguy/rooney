// Bots use the same Input as players: they look, walk, shoot, heal and make mistakes.
import { WEAPONS, DIFFICULTY, Temper, isRoyale, onStation } from './data';
import { waypoint, randomSpot } from './nav';
import { PLACES, height } from './map';
import type { Match, Actor, Input } from './match';
import { noInput } from './match';

export class Bot {
  private out: Input = noInput();
  private target = -1;
  private seenFor = 0;
  private lastSeen: { x: number; z: number; t: number } | null = null;
  private goal: { x: number; z: number } | null = null;
  private think_ = 0;
  private strafe = 1;
  private strafeT = 0;
  private errYaw = 0;
  private errPitch = 0;
  private stuck = 0;
  private detour = 0;
  private jumpAt = -1;
  private last = { x: 0, z: 0 };
  private skip = new Set<number>();
  private lootId = -1;
  private lootT = 0;
  private burst = 0;
  private via: { x: number; z: number } | null = null;
  private viaT = 0;
  private missYaw = 0;
  private missPitch = 0;
  private missT = 0;
  private sight = false;
  private sightT = 0;
  private sightFor = -1;

  constructor(readonly temper: Temper, private level: number, private rand: () => number) {}

  shop(m: Match, p: Actor) {
    const want = p.money >= 2900 && this.temper.tag === 'Marksman' ? 'sniper' : p.money >= 2100 ? 'rifle' : p.money >= 1400 ? (this.temper.aggression > 0.6 ? 'shotgun' : 'smg') : '';
    if (want && !p.guns[0]) m.buy(p.i, want);
    if (p.money >= 1000 && !p.vest) m.buy(p.i, 'vest');
    if (p.money >= 900) m.buy(p.i, 'helmet');
  }

  think(m: Match, p: Actor, dt: number): Input {
    const out = this.out, diff = DIFFICULTY[this.level];
    out.fire = false; out.mx = 0; out.mz = 0; out.ads = false; out.sprint = false; out.crouch = false;
    if (p.state === 'plane') {
      if (this.jumpAt < 0) this.jumpAt = 2.5 + this.rand() * 14;
      if (m.plane.t > this.jumpAt) out.jump = p.prev.jump + 1;
      return out;
    }
    if (p.state === 'fall') {
      if (!this.goal) {
        const spot = [...PLACES].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[this.rand() < 0.7 ? 0 : 1];
        this.goal = { x: spot.x + (this.rand() - 0.5) * spot.r * 1.6, z: spot.z + (this.rand() - 0.5) * spot.r * 1.6 };
      }
      this.face(p, this.goal.x - p.x, this.goal.z - p.z, dt);
      out.mz = 1;
      return out;
    }

    this.think_ -= dt;
    if (this.think_ <= 0) { this.think_ = 0.3 + this.rand() * 0.2; this.decide(m, p); }

    const armed = p.guns.slice(0, 3).some((g) => g && (g.mag > 0 || p.ammo[WEAPONS[g.id].ammo!] > 0));
    const foe = this.target >= 0 ? m.actors[this.target] : null;
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafe = -this.strafe; this.strafeT = 0.5 + this.rand() * 1.4; }

    // Swap to the best loaded gun for the distance.
    const dist = foe ? Math.hypot(foe.x - p.x, foe.z - p.z) : 50;
    let best = p.slot, score = -1;
    p.guns.forEach((g, s) => {
      if (!g) return;
      const w = WEAPONS[g.id];
      const loaded = !w.ammo || g.mag > 0 || p.ammo[w.ammo] > 0;
      const fit = !w.ammo ? (dist < 3 ? 1 : 0.01) : loaded ? (dist < w.range * 0.8 ? (w.dmg * w.pellets) / Math.max(0.2, w.rate) : 1) : 0;
      if (fit > score) { score = fit; best = s; }
    });
    if (best !== p.slot && p.reloading <= 0 && this.rand() < dt * 3) out.swap = p.prev.swap + 1;

    // Line of sight is costly, so it is checked ten times a second rather than every tick.
    if (foe && (m.time >= this.sightT || this.sightFor !== foe.i)) { this.sight = m.canSee(p, foe); this.sightFor = foe.i; this.sightT = m.time + 0.1; }
    if (foe && foe.state !== 'dead' && this.sight) {
      this.seenFor += dt;
      this.lastSeen = { x: foe.x, z: foe.z, t: m.time };
      const w = WEAPONS[m.gunOf(p).id];
      const skill = this.temper.aim * diff.aim;
      const human = !foe.bot;
      if (human) {
        // Against people: a fresh mistake every so often, big on first sight, never zero.
        this.missT -= dt;
        if (this.missT <= 0) {
          this.missT = 0.25 + this.rand() * 0.35;
          const size = diff.error * (1.35 - Math.min(1, skill) * 0.5) * (1 + 1.6 * Math.exp(-this.seenFor)) + Math.min(1.5, foe.moved) * 0.03 + (foe.crouch ? 0.012 : 0);
          this.missYaw = (this.rand() - 0.5) * size * 2;
          this.missPitch = (this.rand() - 0.5) * size;
        }
        this.errYaw += (this.missYaw - this.errYaw) * Math.min(1, dt * 7);
        this.errPitch += (this.missPitch - this.errPitch) * Math.min(1, dt * 7);
      } else {
        // Aim error wanders and tightens the longer the target stays in view.
        const spread = ((1.15 - Math.min(1, skill)) * 0.11) / (1 + this.seenFor * 0.8) + 0.006 + foe.moved * 0.012;
        this.errYaw += ((this.rand() - 0.5) * spread * 2 - this.errYaw) * Math.min(1, dt * 4);
        this.errPitch += ((this.rand() - 0.5) * spread - this.errPitch) * Math.min(1, dt * 4);
      }
      this.face(p, foe.x - p.x, foe.z - p.z, dt, 9, this.errYaw);
      out.pitch = Math.atan2(foe.y + (foe.state === 'down' ? 0.4 : 1.1) - m.eye(p), dist) + this.errPitch;
      // People also get time to notice being spotted, longer when far away or crouched.
      const react = this.temper.reaction * diff.react + (human ? diff.notice + dist / 220 + (foe.crouch ? 0.3 : 0) : 0);
      this.burst -= dt;
      if (this.burst < -0.35 - (1 - skill) * 0.5 - (human ? 0.45 : 0)) this.burst = 0.2 + this.rand() * (human ? 0.45 : 0.7);
      if (armed && this.seenFor > react && dist < w.range && this.burst > 0 && Math.abs(angle(out.yaw, p.yaw)) < 0.2 && (!human || m.mayShoot(p, foe, diff.crowd))) out.fire = w.auto || p.cool <= 0;
      out.ads = dist > 25;
      out.mx = this.strafe * (dist < 60 ? 0.8 : 0.2);
      const rush = this.temper.aggression > 0.6;
      out.mz = !armed ? (rush && dist < 6 ? 1 : -1) : dist > w.range * 0.6 ? 1 : dist < 8 && !rush ? -0.7 : rush ? 0.6 : 0;
      if (!armed && dist < 2.4) { out.fire = true; out.mz = 1; }
      out.crouch = !rush && dist > 40;
      if (this.temper.aggression > 0.5 && dist < 30 && this.rand() < dt * 0.25) out.jump = p.prev.jump + 1;
      // Under fire: throw up cover, use the skill, sometimes a frag.
      if (m.time - p.hurtT < 0.3 && p.hp < 70 && this.rand() < this.temper.caution * dt * 5) out.wall = p.prev.wall + 1;
      if (p.skillCd <= 0 && (p.hp < 75 || dist < 25)) out.skill = p.prev.skill + 1;
      if (p.nade && dist > 12 && dist < 32 && this.rand() < dt * 0.12) out.nade = p.prev.nade + 1;
    } else {
      this.seenFor = Math.max(0, this.seenFor - dt * 2);
      out.pitch = 0;
      let goal = this.goal;
      if (this.lastSeen && m.time - this.lastSeen.t < 6 && this.temper.aggression > 0.4 && armed) goal = this.lastSeen;
      if (m.time - p.hurtT < 1 && p.hurtBy >= 0 && !foe) { this.target = p.hurtBy; this.face(p, m.actors[p.hurtBy].x - p.x, m.actors[p.hurtBy].z - p.z, dt, 6); }
      if (goal) {
        const d = Math.hypot(goal.x - p.x, goal.z - p.z);
        // Path finding is refreshed a few times a second, not every tick.
        if (onStation(m.cfg) && (!this.via || m.time > this.viaT || Math.hypot(this.via.x - p.x, this.via.z - p.z) < 1.2)) {
          this.via = waypoint(p.x, p.z, goal.x, goal.z);
          this.viaT = m.time + 0.5;
        }
        const via = onStation(m.cfg) && this.via ? this.via : goal;
        const dx = via.x - p.x, dz = via.z - p.z;
        if (d > 1) {
          this.face(p, dx, dz, dt, 6, this.detour > 0 ? this.strafe * 1.3 : 0);
          out.mz = 1;
          out.sprint = d > 14;
        }
        this.stuck = Math.hypot(p.x - this.last.x, p.z - this.last.z) < dt * 1.5 && d > 2 ? this.stuck + dt : 0;
        if (this.stuck > 0.5) { this.detour = 1.2; this.stuck = 0; out.jump = p.prev.jump + 1; this.strafe = this.rand() < 0.5 ? -1 : 1; }
      }
    }
    this.detour -= dt;
    this.last = { x: p.x, z: p.z };

    if (p.car < 0) {
      const gun = m.gunOf(p), w = WEAPONS[gun.id];
      if (w.ammo && gun.mag === 0) out.reload = p.prev.reload + 1;
      else if (w.ammo && !foe && gun.mag < w.mag * 0.5 && this.rand() < dt) out.reload = p.prev.reload + 1;
      if (p.hp < (foe ? 30 : 75) && p.healing <= 0 && (p.medkit || p.drink) && this.rand() < dt * 2) {
        out.heal = p.prev.heal + 1;
        if (foe && this.rand() < this.temper.caution) out.wall = p.prev.wall + 1;
      }
      if (p.healing > 0) { out.fire = false; out.crouch = true; }
    }
    return out;
  }

  private decide(m: Match, p: Actor) {
    // Pick the closest visible enemy within view.
    const sight = this.temper.tag === 'Marksman' ? 150 : 100;
    let best = -1, bd = sight;
    for (const q of m.actors) {
      if (q.team === p.team || (q.state !== 'alive' && q.state !== 'down')) continue;
      const d = Math.hypot(q.x - p.x, q.z - p.z) * (q.state === 'down' ? 1.6 : 1);
      if (d >= bd) continue;
      const inView = Math.abs(angle(Math.atan2(p.x - q.x, p.z - q.z), p.yaw)) < 1.4;
      const heard = m.time - q.fired < 1.5 && d < 60;
      if ((inView || heard || d < 12 || p.hurtBy === q.i && m.time - p.hurtT < 3) && m.canSee(p, q)) { best = q.i; bd = d; }
    }
    if (best !== this.target && best >= 0) this.seenFor = 0;
    if (best >= 0 || (this.target >= 0 && m.actors[this.target].state === 'dead')) this.target = best;
    else if (this.target >= 0 && (!this.lastSeen || m.time - this.lastSeen.t > 5)) this.target = -1;

    const z = m.zone, mode = m.cfg.mode;
    const outside = Math.hypot(p.x - z.nx, p.z - z.nz) > z.nr * 0.85;
    const mate = m.actors.find((q) => q.team === p.team && q.state === 'down' && q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 40);
    if (mate && best < 0) {
      this.goal = { x: mate.x, z: mate.z };
      if (Math.hypot(mate.x - p.x, mate.z - p.z) < 2.2) { this.goal = null; if (p.reviving <= 0) this.out.use = p.prev.use + 1; }
      return;
    }
    if (!isRoyale(mode)) {
      if (!this.goal || Math.hypot(this.goal.x - p.x, this.goal.z - p.z) < 3 || this.rand() < 0.02) {
        if (onStation(m.cfg)) {
          // Hunt an opponent's rough position, or wander.
          const foes = m.actors.filter((q) => q.team !== p.team && q.state === 'alive');
          const prey = foes[Math.floor(this.rand() * foes.length)];
          this.goal = prey && this.rand() < 0.5 + this.temper.aggression * 0.5 ? { x: prey.x, z: prey.z } : randomSpot(this.rand);
          return;
        }
        const push = this.temper.aggression * (p.team === 0 ? 40 : -40);
        this.goal = { x: push + (this.rand() - 0.5) * Math.min(60, z.r), z: (this.rand() - 0.5) * Math.min(70, z.r * 1.4) };
      }
      return;
    }
    if (outside && z.stage > 0) { this.goal = { x: z.nx + (this.rand() - 0.5) * z.nr * 0.8, z: z.nz + (this.rand() - 0.5) * z.nr * 0.8 }; return; }

    // Loot: head for something useful, giving up on items that cannot be reached.
    const primaries = p.guns.slice(0, 2).filter(Boolean).length;
    let want: { x: number; z: number; id: number } | undefined, wd = 45 + this.temper.looting * 50;
    for (const l of m.loot.values()) {
      if (this.skip.has(l.id)) continue;
      const it = l.item;
      const need = it.kind === 'gun' ? primaries < 2 && !(p.guns[0]?.id === it.id) && !(WEAPONS[it.id!].slot === 'pistol' && (p.guns[2] || primaries))
        : it.kind === 'ammo' ? p.guns.some((g) => g && WEAPONS[g.id].ammo === it.id) && p.ammo[it.id as 'light'] < 90
        : it.kind === 'vest' ? p.vest < it.n : it.kind === 'helmet' ? p.helmet < it.n : it.kind === 'medkit' ? p.medkit < 3 : it.kind === 'wall' ? p.wall < 2 : false;
      if (!need) continue;
      const d = Math.hypot(l.x - p.x, l.z - p.z);
      if (d < wd) { wd = d; want = l; }
    }
    if (want) {
      if (this.lootId !== want.id) { this.lootId = want.id; this.lootT = m.time; }
      else if (m.time - this.lootT > 14) this.skip.add(want.id);
      this.goal = { x: want.x, z: want.z };
      if (wd < 2.4) this.out.use = p.prev.use + 1;
      return;
    }
    if (!this.goal || Math.hypot(this.goal.x - p.x, this.goal.z - p.z) < 4 || this.rand() < 0.01) {
      // Stick with a human or bot leader in team modes, otherwise roam toward the zone.
      const leader = m.actors.find((q) => q.team === p.team && q.state === 'alive' && q !== p && !q.bot);
      if (leader) this.goal = { x: leader.x + (this.rand() - 0.5) * 10, z: leader.z + (this.rand() - 0.5) * 10 };
      else if (this.temper.caution > 0.9 && this.rand() < 0.6) this.goal = null;
      else {
        const x = z.nx + (this.rand() - 0.5) * Math.min(300, z.nr), y = z.nz + (this.rand() - 0.5) * Math.min(300, z.nr);
        this.goal = height(x, y) > 0 ? { x, z: y } : { x: z.nx, z: z.nz };
      }
    }
  }

  private face(p: Actor, dx: number, dz: number, dt: number, rate = 5, offset = 0) {
    const want = Math.atan2(-dx, -dz) + offset;
    this.out.yaw = p.yaw + Math.max(-rate * dt, Math.min(rate * dt, angle(want, p.yaw)));
  }
}

const angle = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

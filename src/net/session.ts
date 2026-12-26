// Host-authoritative LAN play over UDP. State is resent constantly; one-off events are
// numbered and repeated until each joiner acknowledges them.
import { Transport, makeTransport } from './transport';
import type { Look, MatchConfig } from '../game/data';
import { Match, Entry, Input, GameEvent } from '../game/match';
import { Bot } from '../game/bots';
import { TEMPERS } from '../game/data';

const VERSION = 1;
export const MAX_PLAYERS = 8;
export interface Player { id: string; name: string; look: Look; addr: string; seen: number; input?: Input; ack: number; bought: number; buys?: [number, string][]; }
export interface Lobby {
  host: string;
  players: { id: string; name: string; look: Look; team?: number }[];
  cfg: MatchConfig;
  aiFill: boolean; // chosen by the host
  matchId: number; // 0 while waiting
  entries?: Entry[];
  seed: number;
}
export interface Found { addr: string; name: string; players: number; busy: boolean; seen: number; }
type Msg = { v: number; t: string; [k: string]: any };
const n = (v: number) => Math.round(v * 100) / 100;
const STATES = ['plane', 'fall', 'alive', 'down', 'dead'] as const;
const SELF = ['vest', 'helmet', 'armor', 'guns', 'slot', 'ammo', 'medkit', 'drink', 'nade', 'smoke', 'wall', 'scope', 'bag', 'reloading', 'healing', 'skillT', 'skillCd', 'kills', 'damage', 'money', 'place', 'reviving', 'hurtBy'] as const;

export class Session {
  private tp: Transport = makeTransport();
  private timer = 0;
  private teams = new Map<string, number>();
  private lastHost = 0;
  private log: { n: number; e: GameEvent }[] = [];
  private eventN = 0;
  private gotEvent = 0;
  private seq = 0;
  private remote = new Map<number, { x: number; y: number; z: number; yaw: number; vx: number; vz: number; at: number }>();
  private lastSeq: number[] = [];
  private buys: [number, string][] = [];
  isHost = false;
  me = { id: '', name: '', look: null as unknown as Look };
  addresses: string[] = [];
  hostAddr = '';
  players: Player[] = [];
  lobby: Lobby | null = null;
  found = new Map<string, Found>();
  error = '';
  onSnapshot: (s: any) => void = () => {};
  onEvent: (e: GameEvent) => void = () => {};

  async host(me: Session['me'], cfg: MatchConfig) {
    this.me = me;
    this.isHost = true;
    this.lobby = { host: me.name, players: [], cfg, aiFill: false, matchId: 0, seed: 1 };
    this.listPlayers();
    this.addresses = await this.tp.open(true, (f, d) => this.receive(f, d));
    this.timer = window.setInterval(() => this.hostTick(), 400);
  }
  async browse(me: Session['me']) {
    this.me = me;
    this.addresses = await this.tp.open(false, (f, d) => this.receive(f, d));
    this.timer = window.setInterval(() => this.clientTick(), 400);
    this.clientTick();
  }
  join(addr: string) { this.hostAddr = addr; this.lastHost = Date.now(); this.error = ''; this.clientTick(); }
  private msg(t: string, extra: object = {}) { return JSON.stringify({ v: VERSION, t, ...extra }); }

  private hostTick() {
    const l = this.lobby!, now = Date.now();
    if (!l.matchId) this.players = this.players.filter((p) => now - p.seen < 5000);
    this.listPlayers();
    this.tp.broadcast(this.beacon());
    this.pushLobby();
  }
  private listPlayers() {
    const all = [{ id: this.me.id, name: this.me.name, look: this.me.look }, ...this.players.map(({ id, name, look }) => ({ id, name, look }))];
    // Newcomers go to the smaller side; after that they stay where the host put them.
    const on = (t: number) => all.filter((p) => this.teams.get(p.id) === t).length;
    for (const p of all) if (!this.teams.has(p.id)) this.teams.set(p.id, on(0) <= on(1) ? 0 : 1);
    this.lobby!.players = all.map((p) => ({ ...p, team: this.teams.get(p.id) }));
  }
  /** Host only: move a player to the other side. */
  swapTeam(id: string) {
    this.teams.set(id, 1 - (this.teams.get(id) ?? 0));
    this.listPlayers();
    this.pushLobby();
  }
  private beacon() { return this.msg('beacon', { name: this.me.name, players: this.lobby!.players.length, busy: !!this.lobby!.matchId }); }
  pushLobby() {
    const data = this.msg('lobby', { l: this.lobby });
    for (const p of this.players) this.tp.send(p.addr, data);
  }
  private clientTick() {
    const now = Date.now();
    for (const [k, f] of this.found) if (now - f.seen > 3000) this.found.delete(k);
    if (this.hostAddr) {
      this.tp.send(this.hostAddr, this.msg('hello', { id: this.me.id, name: this.me.name, look: this.me.look }));
      if (now - this.lastHost > 6000) this.error = 'Lost contact with the host.';
    } else this.tp.broadcast(this.msg('who'));
  }

  private receive(from: string, data: string) {
    let m: Msg;
    try { m = JSON.parse(data); } catch { return; }
    if (m.v !== VERSION) return;
    if (this.isHost) this.fromClient(from, m);
    else this.fromHost(from, m);
  }
  private fromClient(from: string, m: Msg) {
    if (m.t === 'who') return this.tp.send(from, this.beacon());
    let p = this.players.find((q) => q.id === m.id);
    if (m.t === 'hello' && m.id !== this.me.id) {
      if (!p) {
        if (this.players.length >= MAX_PLAYERS - 1) return this.tp.send(from, this.msg('full'));
        p = { id: String(m.id), name: String(m.name).slice(0, 14), look: m.look, addr: from, seen: 0, ack: 0, bought: 0 };
        this.players.push(p);
        this.listPlayers();
      }
      p.addr = from;
    }
    if (!p || p.addr !== from) return;
    p.seen = Date.now();
    if (m.t === 'input') {
      p.input = m.i;
      p.ack = m.ack;
      p.buys = m.buys;
    }
    if (m.t === 'bye') this.players = this.players.filter((q) => q !== p);
  }
  private fromHost(from: string, m: Msg) {
    if (m.t === 'beacon') {
      this.found.set(from, { addr: from, name: String(m.name).slice(0, 14), players: Number(m.players) || 1, busy: !!m.busy, seen: Date.now() });
      return;
    }
    if (!this.hostAddr) return;
    this.hostAddr = from;
    this.lastHost = Date.now();
    this.error = '';
    if (m.t === 'lobby') this.lobby = m.l;
    if (m.t === 'full') this.error = 'That game is full.';
    if (m.t === 'ended') this.error = 'The host closed the game.';
    if (m.t === 'snap' && m.r === this.lobby?.matchId) this.onSnapshot(m);
    if (m.t === 'events' && m.r === this.lobby?.matchId) for (const x of m.list) if (x.n === this.gotEvent + 1) { this.gotEvent = x.n; this.onEvent(x.e); }
  }

  newMatch() {
    this.remote.clear(); this.log = []; this.eventN = 0; this.gotEvent = 0; this.lastSeq = []; this.buys = [];
    for (const p of this.players) { p.ack = 0; p.bought = 0; p.input = undefined; p.buys = []; }
  }

  // ----- joiner -----
  /** Every tick: glide the other players between snapshots, running ahead a little. */
  smooth(match: Match, dt: number) {
    const now = performance.now() / 1000, k = Math.min(1, dt * 14);
    for (const [i, t] of this.remote) {
      const a = match.actors[i];
      if (!a) continue;
      const lead = Math.min(0.1, now - t.at), x = t.x + t.vx * lead, z = t.z + t.vz * lead;
      if (Math.hypot(x - a.x, z - a.z) > 6) { a.x = x; a.z = z; a.y = t.y; }
      else { a.x += (x - a.x) * k; a.z += (z - a.z) * k; a.y += (t.y - a.y) * k; }
      a.yaw += Math.atan2(Math.sin(t.yaw - a.yaw), Math.cos(t.yaw - a.yaw)) * k;
    }
  }
  buy(what: string) { this.buys.push([Date.now(), what]); }
  sendInput(i: Input) { this.tp.send(this.hostAddr, this.msg('input', { id: this.me.id, i, ack: this.gotEvent, buys: this.buys.slice(-8) })); }

  /** Apply a host snapshot to the joiner's copy of the match. */
  apply(match: Match, s: any, mine: number) {
    // Each packet carries a slice of the players; drop slices that arrive out of order.
    if (s.q <= (this.lastSeq[s.from] ?? 0)) return;
    this.lastSeq[s.from] = s.q;
    for (const d of s.a) {
      const [i, x, y, z, yaw, pitch, st, hp, car, flags, gun, vest, helmet] = d;
      const a = match.actors[i];
      if (!a) continue;
      if (i === mine) {
        // Our own position is predicted locally; the host's copy is a little old, so only real drift is corrected.
        const err = Math.hypot(x - a.x, z - a.z);
        const k = err > 4 || st !== 2 || car >= 0 ? 1 : err > 1.2 ? 0.08 : 0.01;
        a.x += (x - a.x) * k; a.z += (z - a.z) * k;
        if (!(st === 2 && car < 0 && !(flags & 8))) a.y = y;
      } else {
        const now = performance.now() / 1000, last = this.remote.get(i);
        const gap = last ? Math.max(0.03, now - last.at) : 1;
        const moved = last && Math.hypot(x - last.x, z - last.z) < 6;
        this.remote.set(i, { x, y, z, yaw, vx: moved ? (x - last!.x) / gap : 0, vz: moved ? (z - last!.z) / gap : 0, at: now });
      }
      if (i !== mine) {
        a.pitch = pitch;
        a.crouch = !!(flags & 1);
        if (flags & 2) a.fired = match.time;
        a.slide = flags & 16 ? Math.max(a.slide, 0.2) : 0;
        if (i !== mine) a.reloading = flags & 4 ? a.reloading || 0.01 : 0;
        a.vest = vest; a.helmet = helmet;
        a.guns[a.slot] = { id: gun, mag: 1 };
      }
      a.state = STATES[st]; a.hp = hp; a.car = car;
    }
    if (s.g) {
      const { me, ...g } = s.g;
      match.time = g.time; match.over = g.over; match.winner = g.winner; match.score = g.score; match.round = g.round;
      match.buying = g.buying; match.roundTimer = g.roundTimer;
      Object.assign(match.zone, g.zone);
      Object.assign(match.plane, g.plane);
      g.cars.forEach((c: number[], i: number) => { const v = match.vehicles[i]; if (v) [v.x, v.y, v.z, v.heading, v.speed, v.hp] = c; });
      match.nades = g.nades; match.smokes = g.smokes;
      if (me) Object.assign(match.actors[mine], me);
    }
  }

  // ----- host -----
  /** Feed joiners' input into the match and cover for dropped players. */
  applyInputs(match: Match, aiFill: boolean) {
    for (const a of match.actors) {
      if (!a.net || a.net === this.me.id) continue;
      const p = this.players.find((q) => q.id === a.net);
      if (p && Date.now() - p.seen < 4000) {
        a.bot = undefined;
        if (p.input) a.input = p.input;
        for (const [num, what] of p.buys ?? []) if (num > p.bought) { p.bought = num; match.buy(a.i, String(what)); }
      } else if (aiFill) a.bot ??= new Bot(TEMPERS[a.i % TEMPERS.length], match.cfg.difficulty, Math.random);
      else {
        a.input = { ...a.input, mx: 0, mz: 0, fire: false };
        if (a.state !== 'dead' && a.state !== 'plane') match.hurt(a, 1000, null, false, 'disconnecting');
      }
    }
  }
  record(events: GameEvent[]) { for (const e of events) this.log.push({ n: ++this.eventN, e }); }

  sendSnapshot(match: Match) {
    this.seq++;
    const rows = match.actors.map((a) => [a.i, n(a.x), n(a.y), n(a.z), n(a.yaw), n(a.pitch), STATES.indexOf(a.state), Math.ceil(a.hp), a.car,
      (a.crouch ? 1 : 0) | (match.time - a.fired < 0.2 ? 2 : 0) | (a.reloading > 0 ? 4 : 0) | (a.vy !== 0 ? 8 : 0) | (a.slide > 0 ? 16 : 0), match.gunOf(a).id, a.vest, a.helmet]);
    const global = {
      time: n(match.time), over: match.over, winner: match.winner, score: match.score, round: match.round, buying: match.buying, roundTimer: n(match.roundTimer),
      zone: match.zone, plane: match.plane, nades: match.nades, smokes: match.smokes,
      cars: match.vehicles.map((v) => [n(v.x), n(v.y), n(v.z), n(v.heading), n(v.speed), Math.ceil(v.hp)]),
    };
    // Keep every packet small: players are split into groups.
    const chunks: string[] = [];
    for (let from = 0; from < rows.length; from += 14) chunks.push(JSON.stringify(rows.slice(from, from + 14)));
    for (const p of this.players) {
      const a = match.actors.find((q) => q.net === p.id);
      chunks.forEach((c, k) => this.tp.send(p.addr, this.msg('snap', { r: this.lobby!.matchId, q: this.seq, from: k, a: JSON.parse(c) })));
      const me = a ? Object.fromEntries(SELF.map((f) => [f, a[f]])) : null;
      this.tp.send(p.addr, this.msg('snap', { r: this.lobby!.matchId, q: this.seq, from: 99, a: [], g: { ...global, me } }));
      const pending = this.log.slice(p.ack, p.ack + 30);
      // Split so that a burst of loot drops never makes an oversized packet.
      for (let i = 0; i < pending.length; i += 10) this.tp.send(p.addr, this.msg('events', { r: this.lobby!.matchId, list: pending.slice(i, i + 10) }));
    }
  }

  close() {
    window.clearInterval(this.timer);
    if (this.isHost) for (const p of this.players) this.tp.send(p.addr, this.msg('ended'));
    else if (this.hostAddr) this.tp.send(this.hostAddr, this.msg('bye', { id: this.me.id }));
    setTimeout(() => this.tp.close(), 100);
  }
}

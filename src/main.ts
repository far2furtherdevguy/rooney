// Menus, game loop, HUD and glue.
import qrcode from 'qrcode-generator';
import { TCP_PORT, canServe } from './net/transport';
import { loadAssets } from './render/textures';
import { loadModels } from './render/models_data';
import { loadSurvivor } from './render/figure';
import { STATION_RECTS } from './game/nav';
import { onStation, isVersus, goalOf } from './game/data';
import type { Lobby } from './net/session';
import { icon } from './ui/controls';
import './ui/style.css';
import { View } from './render/view';
import { Sound } from './audio';
import { Controls } from './ui/controls';
import { Match, Actor, Input, GameEvent, fillEntries, Entry } from './game/match';
import { MODES, SURVIVORS, OUTFITS, GUN_SKINS, CHUTES, WEAPONS, DIFFICULTY, ITEM_NAMES, MatchConfig, Mode, Look, isRoyale } from './game/data';
import { PLACES } from "./game/map";
import { load, store, tier, missions, MISSIONS } from './game/save';
import { Session, MAX_PLAYERS } from './net/session';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const save = load();
await Promise.all([loadAssets(), loadModels(), loadSurvivor()]);
const view = new View($<HTMLCanvasElement>('game'));
const sound = new Sound();
const controls = new Controls($('pads'), save);
view.setQuality(save.settings.quality);
view.setShow(save.look);
sound.volume = save.settings.volume;
addEventListener('pointerdown', () => sound.start());
if (new URLSearchParams(location.search).has('tab')) { save.id += Math.floor(Math.random() * 999); save.name = 'Guest'; }

interface Game {
  match: Match; me: number; watch: number;
  feed: { text: string; t: number }[]; msg: string; msgT: number; hitT: number; hurtT: number; scanT: number;
  prev: { x: number; z: number; hp: number }[]; speeds: number[];
  send: number; stepDist: number; done: boolean; bigMap: boolean; lastBuy: boolean; rewarded: boolean;
  from: { x: number; z: number; t: number } | null; kills: number; cardT: number;
  target: number; wasAds: boolean; beat: boolean; hudT: number; head: boolean;
}
let game: Game | null = null;
let session: Session | null = null;
let screen = 'main';
const cfg: MatchConfig = { mode: 'solo', total: 30, difficulty: 1 };

// ---------------------------------------------------------------- menus
function show(html: string, cls = '') { $('ui').innerHTML = `<div class="screen ${cls}">${html}</div>`; }
function on(sel: string, fn: (el: HTMLElement) => void, event = 'click') {
  $('ui').querySelectorAll<HTMLElement>(sel).forEach((el) => el.addEventListener(event, () => fn(el)));
}
const field = (label: string, key: string, list: [string | number, string][], value: string | number) =>
  `<div class="row"><label>${label}</label><select data-k="${key}">${list.map(([v, t]) => `<option value="${v}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>`;
const parse = (v: string) => (v === 'true' ? true : v === 'false' ? false : /^[\d.]+$/.test(v) ? Number(v) : v);
const back = '<button id="back">Back</button>';

function mainMenu() {
  screen = 'main';
  session?.close();
  session = null;
  view.setShow(save.look);
  const today = new Date().toDateString();
  const mode = MODES.find((m) => m.id === cfg.mode)!;
  show(`<header>
      <div class="chip profile"><span class="avatar" style="background:${SURVIVORS.find((x) => x.id === save.look.survivor)?.color}">${esc(save.name.slice(0, 1).toUpperCase())}</span>
        <span><b>${esc(save.name)}</b><small>${tier(save.rank)} · ${save.rank}</small></span></div>
      <h1>LAST<em>FALL</em></h1>
      <div class="chip"><i class="coin"></i><b>${save.coins}</b></div>
      <button id="settings" aria-label="Settings">⚙</button>
    </header>
    <nav>
      <button id="survivors">Survivors</button><button id="wardrobe">Wardrobe</button><button id="missions">Missions</button>
      <button id="multi">Play with friends</button>
    </nav>
    <aside>
      <button id="daily" ${save.daily === today ? 'disabled' : ''}>${save.daily === today ? 'Daily reward claimed' : 'Daily reward · 300'}</button>
      <small>${save.matches} matches · ${save.wins} wins · ${save.kills} elims</small>
    </aside>
    <footer>
      <button id="modes"><small>Mode ▾</small><b>${mode.name}</b></button>
      <button class="primary" id="start">START</button>
    </footer>`, 'lobby');
  on('#start', () => solo());
  on('#modes', modesMenu);
  on('#multi', multiMenu);
  on('#survivors', survivorsMenu);
  on('#wardrobe', wardrobe);
  on('#missions', missionsMenu);
  on('#settings', settingsMenu);
  on('#daily', () => { save.coins += 300; save.daily = today; store(save); mainMenu(); });
}

const arenaField = (c: MatchConfig) =>
  (c.mode === 'tdm' ? field('Arena', 'arena', [['island', 'Island outpost'], ['station', 'Orbital station']], c.arena ?? 'island') : '');
const sizeField = (c: MatchConfig) =>
  (isVersus(c.mode) ? field('Team size', 'size', [1, 2, 3, 4].map((x) => [x, `${x} v ${x}`]), c.size ?? 4) : '');
const matchFields = (c: MatchConfig) => sizeField(c) + arenaField(c) +
  (isRoyale(c.mode) ? field('Players in match', 'total', [12, 20, 30, 40].map((x) => [x, String(x)]), c.total) : '') +
  field('Bot skill', 'difficulty', DIFFICULTY.map((d, i) => [i, d.name]), c.difficulty);

function modesMenu() {
  screen = 'modes';
  show(`<h2>Game modes</h2><div class="grid">${MODES.map((m) => `<button data-m="${m.id}" class="${cfg.mode === m.id ? 'sel' : ''}">${m.name}<small>${m.info}</small></button>`).join('')}</div>
    ${matchFields(cfg)}<div class="row">${back}<button class="primary" id="go">Start</button></div>`);
  on('[data-m]', (el) => { cfg.mode = el.dataset.m as Mode; modesMenu(); });
  on('select[data-k]', (el) => { (cfg as any)[el.dataset.k!] = parse((el as HTMLSelectElement).value); }, 'change');
  on('#back', mainMenu);
  on('#go', solo);
}

function survivorsMenu() {
  screen = 'survivors';
  view.setShow(save.look);
  show(`<h2>Survivors · ${save.coins} coins</h2><p>Each has one active skill (★ button).</p><div class="col">${SURVIVORS.map((s) =>
    `<button data-s="${s.id}" class="${save.look.survivor === s.id ? 'sel' : ''}"><b style="color:${s.color}">${s.name}</b> · ${s.skill}<br><small>${s.info} Cooldown ${s.cooldown} s.${save.owned.includes(s.id) ? '' : ` Unlock: ${s.price} coins`}</small></button>`).join('')}${back}</div>`);
  on('#back', mainMenu);
  on('[data-s]', (el) => {
    const s = SURVIVORS.find((q) => q.id === el.dataset.s)!;
    if (!save.owned.includes(s.id)) {
      if (save.coins < s.price) return;
      save.coins -= s.price;
      save.owned.push(s.id);
    }
    save.look.survivor = s.id;
    store(save);
    survivorsMenu();
  });
}

function wardrobe() {
  screen = 'wardrobe';
  view.setShow(save.look);
  const row = (label: string, key: keyof Look, colors: string[]) =>
    `<small>${label}</small><div class="row">${colors.map((c, i) => `<button class="swatch ${save.look[key] === i ? 'sel' : ''}" style="background:${c}" data-c="${key}:${i}"></button>`).join('')}</div>`;
  show(`<h2>Wardrobe</h2><p>Cosmetic only.</p>${row('Outfit', 'outfit', OUTFITS)}${row('Weapon finish', 'gun', GUN_SKINS)}${row('Parachute', 'chute', CHUTES)}<div class="row">${back}</div>`);
  on('[data-c]', (el) => { const [k, i] = el.dataset.c!.split(':'); (save.look as any)[k] = Number(i); store(save); wardrobe(); });
  on('#back', mainMenu);
}

function missionsMenu() {
  screen = 'missions';
  const m = missions(save);
  show(`<h2>Daily missions</h2><div class="col">${MISSIONS.map((q) => {
    const got = m.claimed.includes(q.id), have = Math.min(q.need, m[q.id]);
    return `<button data-q="${q.id}" ${got || have < q.need ? 'disabled' : ''}>${q.name} · ${have}/${q.need}<br><small>${got ? 'Claimed' : `Reward ${q.reward} coins`}</small></button>`;
  }).join('')}${back}</div>`);
  on('#back', mainMenu);
  on('[data-q]', (el) => { const q = MISSIONS.find((x) => x.id === el.dataset.q)!; m.claimed.push(q.id); save.coins += q.reward; store(save); missionsMenu(); });
}

function settingsMenu() {
  screen = 'settings';
  const s = save.settings, yn: [string, string][] = [['true', 'On'], ['false', 'Off']];
  show(`<h2>Settings</h2><div class="row"><label>Name</label><input id="name" maxlength="14" value="${esc(save.name)}"></div>
    ${field('Look sensitivity', 'sens', [[0.5, 'Low'], [0.75, 'Medium-low'], [1, 'Normal'], [1.4, 'High'], [1.9, 'Very high']], s.sens)}
    ${field('Aim assist', 'aimAssist', [[0, 'Off'], [1, 'Normal'], [2, 'Strong']], s.aimAssist)}
    ${field('Auto fire on target', 'autoFire', yn, String(s.autoFire))}
    ${field('Graphics', 'quality', [[0, 'Low (fastest)'], [1, 'Medium'], [2, 'High (shadows)']], s.quality)}
    ${field('Volume', 'volume', [[0, 'Mute'], [0.4, 'Low'], [0.8, 'Normal'], [1, 'Loud']], s.volume)}
    ${field('Vibration', 'vibrate', yn, String(s.vibrate))}
    ${field('Camera', 'camera', [['third', 'Over the shoulder'], ['first', 'First person']], s.camera)}
    <div class="row">${back}<button id="layout">Move buttons</button><button id="reset">Reset buttons</button></div>
    <p>Left thumb moves; push far to sprint, then tap crouch to slide. Drag the right side to look, or drag the fire button to aim while shooting. Tap the weapon box to switch. Empty guns reload and ammo is picked up on its own.</p>`);
  on('select[data-k]', (el) => {
    (s as any)[el.dataset.k!] = parse((el as HTMLSelectElement).value);
    store(save);
    view.setQuality(s.quality);
    sound.setVolume(s.volume);
  }, 'change');
  on('#name', (el) => { save.name = (el as HTMLInputElement).value.trim() || 'Player'; store(save); }, 'input');
  on('#back', mainMenu);
  on('#reset', () => { s.layout = {}; store(save); });
  on('#layout', () => {
    screen = 'layout';
    $('ui').innerHTML = '<div id="top"><button id="smaller">Smaller</button><button id="bigger">Bigger</button><button class="primary" id="done">Done</button></div>';
    controls.mount(true);
    on('#smaller', () => controls.resize(-2));
    on('#bigger', () => controls.resize(2));
    on('#done', () => { controls.clear(); settingsMenu(); });
  });
}

// ---------------------------------------------------------------- multiplayer
const me = () => ({ id: save.id, name: save.name, look: save.look });
function newSession() {
  const s = new Session();
  joined = 0;
  s.onSnapshot = (snap) => { if (game && game.me >= 0) s.apply(game.match, snap, game.me); };
  s.onEvent = (e) => { if (game) { applyWorld(game.match, e); react(e); } };
  return s;
}

function multiMenu() {
  screen = 'multi';
  session?.close();
  session = null;
  show(`<h2>Multiplayer</h2><p>One phone turns on its hotspot and hosts. Friends connect to that Wi-Fi and join. A shared router also works.</p>
    <div class="col"><button class="primary" id="host">Host a game</button><button id="join">Find games</button>${back}</div><p id="err"></p>`);
  const fail = (e: unknown) => { session?.close(); session = null; if ($('err')) $('err').textContent = String((e as Error)?.message ?? e); };
  on('#back', mainMenu);
  on('#host', async () => {
    session = newSession();
    try { await session.host(me(), { mode: 'squad', total: 30, difficulty: 1 }); hostLobby(); } catch (e) { fail(e); }
  });
  on('#join', async () => {
    session = newSession();
    try { await session.browse(me()); joinMenu(); } catch (e) { fail(e); }
  });
}

const survivorName = (id?: string) => SURVIVORS.find((x) => x.id === id)?.name ?? '';
const playerRow = (p: Lobby['players'][number], extra = '') => `<tr class="${p.id === save.id ? 'me' : ''}"><td>${esc(p.name)}</td><td>${survivorName(p.look?.survivor)}</td><td>${extra}</td></tr>`;

/** Lobby list: two named sides in team fights, one list otherwise. */
function roster(l: Lobby, host: boolean) {
  if (!isVersus(l.cfg.mode)) return `<table>${l.players.map((p) => playerRow(p)).join('')}</table>`;
  const coop = l.cfg.teams === 'coop';
  const humans = (t: number) => l.players.filter((p) => (coop ? 0 : p.team ?? 0) === t);
  const size = l.cfg.size ?? 4;
  return [0, 1].map((t) => {
    const here = humans(t), bots = l.aiFill || (coop && t === 1) ? Math.max(0, size - here.length) : 0;
    const title = coop ? (t ? 'Enemy AI' : 'Your squad') : t ? 'Red team' : 'Blue team';
    const swap = (id: string) => (host && !coop ? `<button data-swap="${esc(id)}">Switch</button>` : '');
    return `<h3>${title} <small>${here.length} player${here.length === 1 ? '' : 's'}${bots ? ` + ${bots} bot${bots === 1 ? '' : 's'}` : ''}</small></h3><table>${here.map((p) => playerRow(p, swap(p.id))).join('')}</table>`;
  }).join('');
}

/** Why the match cannot start yet, or nothing. */
function blocked(l: Lobby, entries: Entry[]) {
  const size = l.cfg.size ?? 4;
  if (isVersus(l.cfg.mode) && [0, 1].some((t) => entries.filter((e) => e.team === t).length > size)) return `Too many players on one side for ${size} v ${size}. Pick a bigger team size or switch someone.`;
  if (new Set(entries.map((e) => e.team)).size < 2) return 'You need two sides. Wait for a friend, switch someone to the other team, or turn AI on.';
  return '';
}

/** What the host tells friends: the app finds the game; browsers open its address. */
function howToJoin(addresses: string[]) {
  if (!canServe) return '<p>This browser can only host for other windows on this device. Host from the app to let phones join.</p>';
  const lan = addresses.filter((a) => /^\d+(\.\d+){3}$/.test(a)).sort((a, b) => Number(b.startsWith('192.168.')) - Number(a.startsWith('192.168.')));
  if (!lan.length) return '<p>Turn on your hotspot or Wi-Fi, then go back and host again.</p>';
  const link = (a: string) => `http://${a}:${TCP_PORT}`;
  const q = qrcode(0, 'M');
  q.addData(link(lan[0]));
  q.make();
  return `<p>Friends with the app see this game by themselves.<br>No app? Scan this, or open <b>${lan.map(link).map(esc).join('</b> or <b>')}</b> in Chrome.</p>
    <img alt="Join link" src="${q.createDataURL(4, 8)}" style="background:#fff;border-radius:8px;image-rendering:pixelated">`;
}

function hostLobby() {
  screen = 'host';
  const s = session!, l = s.lobby!, versus = isVersus(l.cfg.mode), coop = versus && l.cfg.teams === 'coop';
  const fill: [string, string][] = coop
    ? [['false', 'Off, only friends in your squad'], ['true', 'On, bots fill your squad too']]
    : [['false', 'Off, real players only'], ['true', 'On, bots fill empty spots']];
  show(`<h2>Your game</h2>${howToJoin(s.addresses)}
    ${field('Mode', 'mode', MODES.filter((m) => m.multi).map((m) => [m.id, m.name]), l.cfg.mode)}
    ${versus ? field('Match type', 'teams', [['pvp', 'Players vs players'], ['coop', 'Friends vs AI']], l.cfg.teams ?? 'pvp') : ''}
    ${l.aiFill || coop ? matchFields(l.cfg) : sizeField(l.cfg) + arenaField(l.cfg)}
    ${field('AI fill', 'aiFill', fill, String(l.aiFill))}
    <div id="players">${roster(l, true)}</div>
    <p id="err"></p><div class="row">${back}<button class="primary" id="go">Start match</button></div>`);
  wireSwaps();
  on('select[data-k]', (el) => {
    const k = el.dataset.k!, v = parse((el as HTMLSelectElement).value);
    if (k === 'aiFill') l.aiFill = v as boolean; else (l.cfg as any)[k] = v;
    hostLobby();
    s.pushLobby();
  }, 'change');
  on('#back', multiMenu);
  on('#go', () => {
    const entries = fillEntries(l.cfg, l.players.map((p) => ({ name: p.name, look: p.look, net: p.id, team: p.team })), l.aiFill);
    const why = blocked(l, entries);
    if (why) { $('err').textContent = why; return; }
    l.entries = entries;
    l.seed = Math.floor(Math.random() * 1e6);
    l.matchId = Date.now();
    s.newMatch();
    s.pushLobby();
    start(l.cfg, entries.map((e) => ({ ...e, local: e.net === save.id })), l.seed);
  });
}
function wireSwaps() {
  on('[data-swap]', (el) => { session!.swapTeam(el.dataset.swap!); hostLobby(); });
}

function joinMenu() {
  screen = 'join';
  show(`<h2>Find games</h2><p>Connect to the host's hotspot or Wi-Fi first.</p><div class="col" id="found"></div>
    <div class="row"><input id="ip" placeholder="Or type host address"><button id="manual">Join</button></div>${back}`);
  on('#back', multiMenu);
  on('#manual', () => { const v = $<HTMLInputElement>('ip').value.trim(); if (v) { session!.join(v); clientLobby(); } });
}

let seenLobby = '', joined = 0;
function clientLobby() {
  screen = 'client';
  const l = session!.lobby;
  seenLobby = JSON.stringify(l);
  const kind = l && isVersus(l.cfg.mode) ? ` · ${l.cfg.size ?? 4} v ${l.cfg.size ?? 4} · ${l.cfg.teams === 'coop' ? 'Friends vs AI' : 'Players vs players'}` : '';
  show(`<h2>${l ? `${esc(l.host)}'s game` : 'Connecting…'}</h2>
    ${l ? `<p>${MODES.find((m) => m.id === l.cfg.mode)!.name}${kind}<br>AI fill: ${l.aiFill ? 'on' : 'off'}</p>${roster(l, false)}<p>${l.matchId ? 'A match is running. You will join the next one.' : 'Waiting for the host to start.'}</p>` : ''}
    <p id="err">${esc(session!.error)}</p><div class="row">${back}</div>`);
  on('#back', multiMenu);
}

setInterval(() => {
  const s = session;
  if (!s) return;
  if (screen === 'join') {
    const html = [...s.found.values()].map((f) => `<button data-a="${esc(f.addr)}">${esc(f.name)}'s game · ${f.players}/${MAX_PLAYERS}${f.busy ? ' · in match' : ''}</button>`).join('') || '<p>Searching…</p>';
    const el = $('found');
    if (el && el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; on('[data-a]', (b) => { s.join(b.dataset.a!); clientLobby(); }); }
  } else if (screen === 'host') {
    const el = $('players'), html = roster(s.lobby!, true);
    if (el && el.dataset.h !== html) { el.dataset.h = html; el.innerHTML = html; wireSwaps(); }
  } else if (screen === 'client') {
    if (JSON.stringify(s.lobby) !== seenLobby) clientLobby();
    else if ($('err')) $('err').textContent = s.error;
    const l = s.lobby;
    if (l?.matchId && l.matchId !== joined && l.entries?.some((e) => e.net === save.id)) {
      joined = l.matchId;
      s.newMatch();
      start(l.cfg, l.entries.map((e) => ({ ...e, local: e.net === save.id })), l.seed);
    }
  } else if (!s.isHost && game) {
    if (s.error) { const why = s.error; leave(); mainMenu(); alert(why); }
    else if (s.lobby && !s.lobby.matchId) { quitMatch(); clientLobby(); }
  }
}, 250);

// ---------------------------------------------------------------- match
function solo() {
  session = null;
  const entries = fillEntries(cfg, [{ name: save.name, look: save.look, local: true }], true);
  start(cfg, entries, Math.floor(Math.random() * 1e6));
}

function start(c: MatchConfig, entries: Entry[], seed: number) {
  const match = new Match({ ...c }, entries, seed);
  match.events = [];
  const mine = Math.max(0, entries.findIndex((e) => e.local));
  game = { match, me: mine, watch: mine, feed: [], msg: isRoyale(c.mode) ? 'Tap ⤒ to jump from the plane' : '', msgT: 5, hitT: 0, hurtT: 0, scanT: 0,
    prev: match.actors.map((a) => ({ x: a.x, z: a.z, hp: a.hp })), from: null, kills: 0, cardT: 0, speeds: [], send: 0, stepDist: 0, done: false, bigMap: false, lastBuy: false, rewarded: false, target: -1, wasAds: false, beat: false, hudT: 0, head: false };
  screen = 'match';
  view.load(match);
  $('hud').hidden = false;
  $('map').className = '';
  const a = match.actors[mine];
  controls.yaw = isRoyale(c.mode) ? Math.atan2(-match.plane.dx, -match.plane.dz) : a.yaw;
  controls.pitch = -0.1;
  controls.mount();
  $('nums').textContent = '';
  matchBar();
}

function matchBar() {
  $('ui').innerHTML = `<div id="top"><button id="menu">☰</button></div>`;
  on('#menu', pauseMenu);
}
function pauseMenu() {
  controls.release();
  if (document.pointerLockElement) document.exitPointerLock();
  controls.active = false;
  show(`<h2>${session ? 'Menu' : 'Paused'}</h2><div class="col"><button class="primary" id="resume">Resume</button>
    ${session?.isHost ? '<button id="lobby">End match for everyone</button>' : ''}<button id="quit">Leave match</button></div>`, 'center');
  screen = 'pause';
  on('#resume', resume);
  on('#lobby', toLobby);
  on('#quit', () => { leave(); mainMenu(); });
}
function resume() { screen = 'match'; controls.active = true; matchBar(); }

function shopMenu() {
  const g = game!, a = g.match.actors[g.me];
  screen = 'shop';
  controls.release();
  if (document.pointerLockElement) document.exitPointerLock();
  const goods: [string, string, number][] = [...Object.entries(WEAPONS).filter(([, w]) => w.price).map(([k, w]) => [k, w.name, w.price] as [string, string, number]),
    ['vest', 'Vest Lv2', 600], ['helmet', 'Helmet Lv2', 400], ['medkit', 'Med kit', 200], ['nade', 'Frag', 300], ['smoke', 'Smoke', 200], ['wall', 'Shield wall', 250]];
  show(`<h2>Round ${g.match.round} · $<span id="cash">${a.money}</span></h2><div class="grid">${goods.map(([k, t, p]) => `<button data-b="${k}">${t}<small>$${p}</small></button>`).join('')}</div><div class="row"><button class="primary" id="done">Done</button></div>`, 'center');
  on('[data-b]', (el) => {
    const what = el.dataset.b!;
    if (session && !session.isHost) { session.buy(what); el.classList.add('sel'); }
    else if (g.match.buy(g.me, what)) { el.classList.add('sel'); $('cash').textContent = String(a.money); }
  });
  on('#done', resume);
}

function quitMatch() {
  game = null;
  view.unload();
  controls.clear();
  $('hud').hidden = true;
}
function leave() { quitMatch(); session?.close(); session = null; }
function toLobby() {
  const l = session!.lobby!;
  l.matchId = 0;
  l.entries = undefined;
  session!.pushLobby();
  quitMatch();
  hostLobby();
}

/** Joiners replay the host's world changes on their own copy. */
function applyWorld(m: Match, e: GameEvent) {
  if (e.e === 'take') m.loot.delete(e.id);
  if (e.e === 'loot') m.loot.set(e.l.id, e.l);
  if (e.e === 'wall') m.addSolid(e.s);
  if (e.e === 'break') m.removeSolid(e.id);
}

/** Sounds, effects and messages for one match event. */
function react(e: GameEvent) {
  const g = game!, m = g.match, mine = m.actors[g.watch];
  if (e.e === 'shot') {
    const a = m.actors[e.a];
    const dx = a.x - mine.x, dz = a.z - mine.z, d = Math.hypot(dx, dz);
    sound.shot(e.w, d, d ? (dx * Math.cos(controls.yaw) - dz * Math.sin(controls.yaw)) / d : 0);
    a.fired = m.time;
    if (e.w !== 'fists' && d < 250) {
      const from = view.camera.position.clone().set(a.x - Math.sin(a.yaw) * 0.8 + Math.cos(a.yaw) * 0.2, m.eye(a) - 0.3, a.z - Math.cos(a.yaw) * 0.8 - Math.sin(a.yaw) * 0.2);
      view.muzzle(e.a, from);
      for (const to of e.to) view.tracer(from, to);
    }
  }
  if (e.e === 'boom') {
    const d = Math.hypot(e.x - mine.x, e.z - mine.z);
    sound.boom(d);
    if (!e.smoke) view.boom(e.x, e.y, e.z);
  }
  if (e.e === 'take') sound.pickup();
  if (e.e === 'feed') { g.feed.push({ text: e.text, t: 6 }); g.feed = g.feed.slice(-5); }
  if (e.e === 'say') { g.msg = e.text; g.msgT = 3; sound.beep(); }
  if (e.e === 'airdrop') view.beacon(e.x, e.z);
  if (e.e === 'scan' && e.team === m.actors[g.me].team) g.scanT = e.t;
}

/** Where to look, from the camera, to put the crosshair on a world point. */
function lookAt(x: number, y: number, z: number) {
  const c = view.camera.position, dx = x - c.x, dy = y - c.y, dz = z - c.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.asin(dy / Math.max(0.01, Math.hypot(dx, dy, dz))) };
}
const chestOf = (q: Actor) => q.y + (q.state === 'down' ? 0.4 : q.crouch ? 0.85 : 1.2);

/**
 * What the crosshair is on. Shots are then aimed from the character to that point.
 * Aim assist also turns the view toward a nearby visible enemy while aiming or firing.
 */
function aim(g: Game, a: Actor, inp: Input, dt: number, snap: boolean) {
  const m = g.match, c = view.camera.position, level = save.settings.aimAssist;
  const fx = -Math.sin(inp.yaw) * Math.cos(inp.pitch), fy = Math.sin(inp.pitch), fz = -Math.cos(inp.yaw) * Math.cos(inp.pitch);
  const skip = Math.hypot(a.x - c.x, a.z - c.z);
  const sx = c.x + fx * skip, sy = c.y + fy * skip, sz = c.z + fz * skip;
  const gun = WEAPONS[m.gunOf(a).id];
  let d = m.raycast(sx, sy, sz, fx, fy, fz, 300).d, foe: Actor | null = null, assist: Actor | null = null;
  let best = [0, 0.1, 0.19][level] / Math.sqrt(controls.zoom);
  for (const q of m.actors) {
    if (q.team === a.team || (q.state !== 'alive' && q.state !== 'down') || q.car >= 0) continue;
    const dx = q.x - sx, dy = chestOf(q) - sy, dz = q.z - sz;
    const t = dx * fx + dy * fy + dz * fz;
    if (t <= 0 || t > d + 1) continue;
    const off = Math.hypot(dx - fx * t, dy - fy * t, dz - fz * t);
    if (Math.hypot(dx - fx * t, dz - fz * t) < 0.55 && Math.abs(dy - fy * t) < 0.9) { foe = q; d = t; }
    const ang = off / t;
    if (ang < best && m.canSee(a, q)) { best = ang; assist = q; }
  }
  let tx = sx + fx * d, ty = sy + fy * d, tz = sz + fz * d;
  if (assist && level) {
    const want = lookAt(assist.x, chestOf(assist), assist.z);
    // Opening the sights jumps most of the way; after that it follows gently.
    const k = snap ? [0, 0.6, 0.92][level] : Math.min(1, dt * [0, 1.8, 4][level]);
    controls.yaw += Math.atan2(Math.sin(want.yaw - controls.yaw), Math.cos(want.yaw - controls.yaw)) * k;
    controls.pitch += (want.pitch - controls.pitch) * k;
    if (!foe && d > 1) { tx = assist.x; ty = chestOf(assist); tz = assist.z; }
  }
  const dx = tx - a.x, dy = ty - m.eye(a), dz = tz - a.z, len = Math.hypot(dx, dy, dz);
  if (len > 1.5) { inp.yaw = Math.atan2(-dx, -dz); inp.pitch = Math.asin(dy / len); }
  const target = foe ?? (level === 2 ? assist : null);
  g.target = target && Math.hypot(target.x - a.x, target.z - a.z) <= gun.range ? target.i : -1;
}

function results() {
  const g = game!, m = g.match, a = m.actors[g.me];
  if (g.done) return;
  g.done = true;
  controls.release();
  controls.active = false;
  if (document.pointerLockElement) document.exitPointerLock();
  screen = 'results';
  const royale = isRoyale(m.cfg.mode);
  const won = m.over && m.winner === a.team;
  const teams = new Set(m.actors.map((x) => x.team)).size;
  const place = won ? 1 : a.place || 2;
  if (!g.rewarded) {
    g.rewarded = true;
    const top = won || (royale && place <= 5);
    const coins = 50 + a.kills * 40 + (won ? 300 : top ? 120 : 0);
    const points = a.kills * 12 + (won ? 80 : royale ? Math.round((1 - place / teams) * 50) - 15 : -10);
    const q = missions(save);
    q.kills += a.kills; q.matches++; if (top) q.top++;
    save.coins += coins; save.rank = Math.max(0, save.rank + points); save.matches++; save.kills += a.kills; if (won) save.wins++;
    store(save);
    g.msg = `+${coins} coins · ${points >= 0 ? '+' : ''}${points} rank`;
  }
  const rows = [...m.actors].sort((x, y) => y.kills - x.kills || y.damage - x.damage).slice(0, 10);
  show(`<h2>${won ? 'VICTORY — last one standing' : royale ? `You placed #${place} of ${teams}` : m.over ? 'Defeat' : 'Eliminated'}</h2>
    <p>${a.kills} eliminations · ${Math.round(a.damage)} damage · ${g.msg}</p>
    <table>${rows.map((x) => `<tr class="${x.i === g.me ? 'me' : ''}"><td>${esc(x.name)}${x.bot ? ` <small>${x.bot.temper.tag}</small>` : ''}</td><td>${x.kills} elim</td><td>${Math.round(x.damage)} dmg</td></tr>`).join('')}</table>
    <div class="row">${!m.over ? '<button id="watch">Spectate</button>' : ''}
    ${session ? (session.isHost ? '<button class="primary" id="lobby">Back to lobby</button>' : '<p>The host controls the lobby.</p>') : '<button class="primary" id="again">Play again</button>'}<button id="quit">Main menu</button></div>`, 'center');
  on('#watch', resume);
  on('#again', () => { quitMatch(); solo(); });
  on('#lobby', toLobby);
  on('#quit', () => { leave(); mainMenu(); });
}

// ---------------------------------------------------------------- HUD
function drawMap(g: Game) {
  const m = g.match, cv = $<HTMLCanvasElement>('map'), c = cv.getContext('2d')!, a = m.actors[g.watch];
  const versus = !isRoyale(m.cfg.mode);
  const indoor = onStation(m.cfg);
  const span = indoor ? 92 : g.bigMap ? 900 : versus ? 220 : 260;
  const cx = g.bigMap || versus ? 0 : a.x, cz = g.bigMap || versus ? 0 : a.z;
  const k = 300 / span, X = (x: number) => 150 + (x - cx) * k, Z = (z: number) => 150 + (z - cz) * k;
  const dot = (x: number, z: number, r: number, color: string) => { c.fillStyle = color; c.beginPath(); c.arc(X(x), Z(z), r, 0, 7); c.fill(); };
  c.clearRect(0, 0, 300, 300);
  if (indoor) {
    c.fillStyle = '#071a2e';
    c.fillRect(0, 0, 300, 300);
    c.fillStyle = '#8fb4d4';
    for (const r of STATION_RECTS) c.fillRect(X(r[0]), Z(r[2]), (r[1] - r[0]) * k + 1, (r[3] - r[2]) * k + 1);
  } else dot(0, 0, 430 * k, '#5f8f46');
  c.fillStyle = '#d9d2c3';
  for (const h of m.map.houses) c.fillRect(X(h.x - h.w / 2), Z(h.z - h.d / 2), h.w * k, h.d * k);
  if (g.bigMap) { c.fillStyle = '#fff'; c.font = 'bold 9px sans-serif'; c.textAlign = 'center'; for (const p of PLACES) c.fillText(p.name, X(p.x), Z(p.z - p.r * 0.7)); }
  const ring = (x: number, z: number, r: number, color: string) => { c.strokeStyle = color; c.lineWidth = 2; c.beginPath(); c.arc(X(x), Z(z), Math.max(0, r * k), 0, 7); c.stroke(); };
  if (m.cfg.mode !== 'tdm' && m.cfg.mode !== 'training') { ring(m.zone.x, m.zone.z, m.zone.r, '#4aa8ff'); if (m.zone.stage || !isRoyale(m.cfg.mode)) ring(m.zone.nx, m.zone.nz, m.zone.nr, '#fff'); }
  if (isRoyale(m.cfg.mode) && m.plane.t < 25) { c.strokeStyle = '#ffd23a'; c.setLineDash([6, 5]); c.beginPath(); c.moveTo(X(m.plane.x), Z(m.plane.z)); c.lineTo(X(m.plane.x + m.plane.dx * 900), Z(m.plane.z + m.plane.dz * 900)); c.stroke(); c.setLineDash([]); }
  for (const v of m.vehicles) if (v.hp > 0) dot(v.x, v.z, 2.5, '#ffd23a');
  for (const q of m.actors) {
    if (q === a || q.state === 'dead') continue;
    const mate = q.team === a.team;
    // Enemies show briefly when they shoot, or while scanned.
    if (mate) dot(q.x, q.z, 4, '#3df06a');
    else if (m.time - q.fired < 1 || (g.scanT > 0 && Math.hypot(q.x - a.x, q.z - a.z) < 80)) dot(q.x, q.z, 4, '#ff3b30');
  }
  c.save();
  c.translate(X(a.x), Z(a.z));
  c.rotate(-controls.yaw);
  c.fillStyle = '#ff7a1a';
  c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 7); c.lineTo(-6, 7); c.fill();
  c.restore();
}

/** Floating damage figure over whoever we just hit. */
function damageNumber(q: Actor, amount: number) {
  const v = view.camera.position.clone().set(q.x, q.y + 1.9, q.z).project(view.camera);
  if (v.z > 1) return;
  const el = document.createElement('span');
  el.textContent = String(Math.round(amount));
  el.style.left = `${(v.x * 0.5 + 0.5) * 100}%`;
  el.style.top = `${(-v.y * 0.5 + 0.5) * 100}%`;
  el.addEventListener('animationend', () => el.remove());
  $('nums').appendChild(el);
}

function compass() {
  const heading = ((-controls.yaw * 180) / Math.PI % 360 + 360) % 360;
  const marks = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  $('compass').innerHTML = marks.map((m, i) => {
    const d = ((i * 45 - heading + 540) % 360) - 180;
    return Math.abs(d) < 75 ? `<i style="left:${50 + d / 1.5}%">${m}</i>` : '';
  }).join('');
}

/** Show only the buttons that can do something right now. */
function pads(a: Actor, gun: { mag: number }, hint: string) {
  const w = WEAPONS[(a.guns[a.slot] ?? a.guns[3]!).id], alive = a.state === 'alive' && a.car < 0;
  const set = (id: string, visible: boolean, label = '') => {
    const el = $(`pad-${id}`);
    if (!el) return;
    el.style.display = visible ? '' : 'none';
    const b = el.querySelector('b')!;
    if (b.textContent !== label) b.textContent = label;
  };
  const frag = a.nade > 0, throwable = $('pad-nade');
  if (throwable && throwable.dataset.kind !== (frag ? 'nade' : 'smoke')) {
    throwable.dataset.kind = frag ? 'nade' : 'smoke';
    throwable.innerHTML = icon(frag ? 'nade' : 'smoke');
  }
  set('nade', alive && (frag || a.smoke > 0), String(frag ? a.nade : a.smoke));
  set('heal', alive && a.hp < 100 && a.medkit + a.drink > 0, String(a.medkit + a.drink));
  set('reload', alive && !!w.ammo && gun.mag < w.mag && a.ammo[w.ammo] > 0);
  set('wall', alive && a.wall > 0, String(a.wall));
  set('skill', alive, a.skillCd > 0 ? String(Math.ceil(a.skillCd)) : '');
  set('use', !!hint);
}

/** The parts of the HUD that must move smoothly. */
function sight(g: Game, a: Actor, zoom: number) {
  const m = g.match, w = WEAPONS[m.gunOf(a).id], foe = g.target >= 0 ? m.actors[g.target] : null;
  const gap = Math.round(3 + (w.spread * (a.ads ? 0.3 : 1) + a.bloom * 0.6 + Math.min(1, a.moved) * 0.008) * 260);
  const cross = $('cross');
  cross.style.setProperty('--gap', `${gap}px`);
  cross.classList.toggle('foe', !!foe);
  cross.style.display = zoom >= 3 ? 'none' : '';
  $('hitmark').style.opacity = String(Math.max(0, g.hitT * 6));
  $('hitmark').classList.toggle('head', g.head);
  const bar = $('foe');
  if (foe && foe.state !== 'dead') {
    bar.style.display = 'block';
    bar.firstElementChild!.textContent = `${foe.name} · ${Math.round(Math.hypot(foe.x - a.x, foe.z - a.z))} m`;
    (bar.lastElementChild!.firstElementChild as HTMLElement).style.width = `${Math.max(0, foe.hp)}%`;
  } else bar.style.display = 'none';
}

function hud(g: Game, dt: number) {
  const m = g.match, a = m.actors[g.watch], own = g.watch === g.me, z = m.zone;
  g.msgT -= dt; g.hitT -= dt; g.hurtT -= dt; g.scanT -= dt; g.cardT -= dt;
  if (g.from) g.from.t -= dt;
  if ((g.hudT -= dt) > 0) return;
  g.hudT = 0.1;
  for (const f of g.feed) f.t -= dt;
  g.feed = g.feed.filter((f) => f.t > 0);
  const alive = m.actors.filter((q) => q.state !== 'dead').length;
  const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
  const me = m.actors[g.me];
  let top = '';
  if (isRoyale(m.cfg.mode)) top = `Alive ${alive}   Elim ${me.kills}\n${me.state === 'plane' ? 'In the plane' : me.state === 'fall' ? 'Dropping' : m.plane.t < 19 ? 'Land and loot' : `${z.shrinking ? 'Zone closing' : 'Zone holds'} ${clock(z.timer)}`}${Math.hypot(a.x - z.x, a.z - z.z) > z.r ? '\n⚠ OUTSIDE THE ZONE' : ''}`;
  else if (m.cfg.mode === 'skirmish') top = `${m.score[me.team]} : ${m.score[1 - me.team]}   Round ${m.round}\n${m.buying ? `Buy time ${Math.ceil(m.roundTimer)}` : `Elim ${me.kills}`}`;
  else if (m.cfg.mode === 'tdm') top = `${m.score[me.team]} : ${m.score[1 - me.team]}   first to ${goalOf(m.cfg)}\n${clock(420 - m.time)}`;
  else top = 'Training ground';
  $('stats').textContent = top;
  $('feed').textContent = g.feed.map((f) => f.text).join('\n');
  $('msg').textContent = !own ? `Spectating ${a.name}` : g.msgT > 0 ? g.msg : a.state === 'down' ? 'You are knocked down — crawl to a teammate' : '';
  const gun = m.gunOf(a), w = WEAPONS[gun.id];
  $('hp').style.width = `${Math.max(0, a.hp)}%`;
  $('hp').style.background = a.hp < 35 || a.state === 'down' ? '#ff4030' : '#fff';
  $('armor').style.width = `${Math.min(100, a.armor / 1.35)}%`;
  $('team').textContent = m.actors.filter((q) => q !== a && q.team === a.team).map((q) => `${q.name}  ${q.state === 'dead' ? '✖' : q.state === 'down' ? 'DOWN' : `${Math.ceil(q.hp)}hp`}`).join('\n');
  $('weapon').innerHTML = `<small>${w.name}${a.vest ? ` · Vest ${a.vest}` : ''}${a.helmet ? ` · Helmet ${a.helmet}` : ''}</small>${w.ammo ? `<b>${gun.mag}</b> / ${a.ammo[w.ammo]}` : '<b>—</b>'}`;
  let hint = '';
  if (own && a.state === 'alive') {
    const mate = m.actors.find((q) => q !== a && q.team === a.team && q.state === 'down' && Math.hypot(q.x - a.x, q.z - a.z) < 2.5);
    const loot = m.nearestLoot(a);
    const car = m.vehicles.some((v) => v.hp > 0 && v.driver < 0 && Math.hypot(v.x - a.x, v.z - a.z) < 3.5);
    hint = a.car >= 0 ? '✋ Get out' : mate ? `✋ Revive ${mate.name}` : loot ? `✋ Take ${loot.item.kind === 'gun' ? WEAPONS[loot.item.id!].name : ITEM_NAMES[loot.item.kind]}` : car ? '✋ Drive' : '';
  }
  $('hint').textContent = hint;
  pads(a, gun, own ? hint : '');
  compass();
  $('killcard').style.opacity = g.cardT > 0 ? '1' : '0';
  const dir = $('from');
  if (g.from && g.from.t > 0) {
    dir.style.opacity = String(Math.min(1, g.from.t * 2));
    dir.style.transform = `rotate(${controls.yaw - Math.atan2(a.x - g.from.x, a.z - g.from.z)}rad)`;
  } else dir.style.opacity = '0';
  const busy = a.healing > 0 ? [1 - a.healing / 3.5, 'Healing'] : a.reloading > 0 ? [1 - a.reloading / w.reload, 'Reloading'] : a.reviving > 0 ? [1 - a.reviving / 4, 'Reviving'] : null;
  $('progress').style.display = busy ? 'block' : 'none';
  if (busy) { ($('progress').children[0] as HTMLElement).style.width = `${Math.max(0, Math.min(1, busy[0] as number)) * 100}%`; $('progress').children[1].textContent = busy[1] as string; }
  $('hpn').textContent = `${Math.max(0, Math.ceil(a.hp))}${a.armor > 0 ? ` + ${Math.ceil(a.armor)}` : ''}`;
  $('hurt').style.opacity = String(Math.max(a.hp < 30 ? 0.4 : 0, g.hurtT * 2));
  drawMap(g);
}
$('map').addEventListener('pointerdown', () => { if (game) { game.bigMap = !game.bigMap; $('map').className = game.bigMap ? 'big' : ''; } });
$('weapon').addEventListener('pointerdown', () => controls.press('swap'));

// ---------------------------------------------------------------- loop
const STEP = 1 / 60;
let last = performance.now(), acc = 0, clock = 0;

function tick(g: Game, dt: number) {
  const m = g.match, client = !!session && !session.isHost, a = m.actors[g.me];
  const inp = screen === 'match' || screen === 'shop' ? controls.read() : { ...controls.read(), fire: false, mx: 0, mz: 0 };
  if (a.state === 'alive' && a.car < 0 && g.watch === g.me && screen === 'match') {
    const snap = inp.ads && !g.wasAds, auto = save.settings.autoFire;
    if (inp.fire || inp.ads || auto) aim(g, a, inp, dt, snap);
    else g.target = -1;
    // Auto fire releases every other tick so single-shot guns keep firing.
    if (auto && g.target >= 0 && !inp.fire) inp.fire = (g.beat = !g.beat) || WEAPONS[m.gunOf(a).id].auto;
  } else g.target = -1;
  g.wasAds = inp.ads;
  controls.onTarget = g.target >= 0;
  if (client) {
    g.send -= dt;
    if (g.send <= 0) { session!.sendInput(inp); g.send = 1 / 30; }
    session!.smooth(m, dt);
    // Predict our own movement; the host corrects it.
    if (a.state === 'alive' || a.state === 'fall' || a.state === 'down') { a.input = inp; m.move(a, inp, dt); }
    m.time += dt;
    for (const s of m.smokes) s.t -= dt;
  } else {
    a.input = inp;
    session?.applyInputs(m, session.lobby!.aiFill);
    m.step(dt);
    session?.record(m.events);
    for (const e of m.events) react(e);
    m.events = [];
    if (session) {
      g.send -= dt;
      if (g.send <= 0) { session.sendSnapshot(m); g.send = m.over ? 0.25 : 1 / 20; }
    }
  }
}

function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  if (!game) return view.drawShow(clock);
  const g = game, m = g.match;
  const paused = !session && (screen === 'pause' || screen === 'results' && m.over);
  if (!paused) {
    acc = Math.min(acc + dt, 0.1); // never try to catch up so much that the next frame is late too
    while (acc >= STEP) { tick(g, STEP); acc -= STEP; }
  }
  const me = m.actors[g.me];
  // Follow a living teammate, or anyone, once we are out.
  if (me.state !== 'dead') g.watch = g.me;
  else if (m.actors[g.watch].state === 'dead') g.watch = (m.actors.find((q) => q.team === me.team && q.state !== 'dead') ?? m.actors.find((q) => q.state !== 'dead') ?? me).i;
  const a = m.actors[g.watch];

  // Feedback from changes in health (works for host and joiner alike).
  m.actors.forEach((q, i) => {
    const p = g.prev[i], d = Math.hypot(q.x - p.x, q.z - p.z);
    g.speeds[i] = (g.speeds[i] ?? 0) * 0.8 + (d / Math.max(dt, 0.001)) * 0.2;
    if (q.hp < p.hp - 3) {
      if (i === g.watch) {
        g.hurtT = 0.5; sound.hurt(); if (save.settings.vibrate) navigator.vibrate?.(40);
        const by = m.actors[q.hurtBy];
        if (by) g.from = { x: by.x, z: by.z, t: 1.2 };
      } else if (q.team !== me.team && m.time - me.fired < 0.25) {
        g.hitT = 0.2; g.head = p.hp - q.hp > 45; sound.hit(g.head);
        damageNumber(q, p.hp - q.hp);
      }
    }
    g.prev[i] = { x: q.x, z: q.z, hp: q.hp };
  });
  if (me.kills > g.kills) { g.cardT = 1.8; $('killcard').textContent = `ELIMINATION  ×${me.kills}`; }
  g.kills = me.kills;
  if (a.state === 'alive' && a.car < 0) {
    g.stepDist += g.speeds[g.watch] * dt;
    if (g.stepDist > 2.2) { g.stepDist = 0; sound.step(g.speeds[g.watch] > 6); }
  }

  const w = WEAPONS[m.gunOf(a).id];
  const ads = controls.read().ads && a.state === 'alive' && a.car < 0 && g.watch === g.me;
  const zoom = ads ? (a.scope && w.slot === 'primary' ? Math.max(4, w.zoom) : w.zoom) : 1;
  const fpv = zoom >= 3 || (save.settings.camera === 'first' && a.state === 'alive' && a.car < 0);
  $('scope').style.display = zoom >= 3 ? 'block' : 'none';
  const yaw = controls.yaw, pitch = a.state === 'plane' ? Math.min(controls.pitch, -0.25) : controls.pitch;
  controls.zoom = zoom;
  view.draw(m, g.speeds, a, yaw, pitch, zoom, fpv, paused ? 0 : dt);
  sight(g, a, zoom);
  hud(g, dt);

  // Open the shop at the start of each skirmish round.
  if (m.buying && !g.lastBuy && me.state === 'alive' && screen === 'match') shopMenu();
  if (!m.buying && screen === 'shop') resume();
  g.lastBuy = m.buying;
  if (m.over && screen !== 'results') { g.done = false; results(); }
  else if (!m.over && me.state === 'dead' && isRoyale(m.cfg.mode) && !g.done && (screen === 'match') && !m.actors.some((q) => q.team === me.team && q.state === 'alive')) results();
}

addEventListener('gameback', () => {
  if (screen === 'match') pauseMenu();
  else for (const id of ['resume', 'done', 'back', 'quit']) { const el = $(id); if (el) { el.click(); break; } }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && game && screen === 'match' && !session) pauseMenu(); });

mainMenu();
requestAnimationFrame(frame);
(window as any).lastfall = { get game() { return game; }, get session() { return session; }, controls, view };

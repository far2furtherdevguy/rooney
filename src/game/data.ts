// Weapons, items, survivors and modes. All names and designs are original to this game.
export type AmmoType = 'light' | 'rifle' | 'shell' | 'heavy';

export interface Weapon {
  name: string; slot: 'primary' | 'pistol' | 'melee'; ammo?: AmmoType;
  dmg: number; rate: number; mag: number; reload: number; range: number;
  spread: number; pellets: number; auto: boolean; zoom: number; price: number; len: number;
}
const w = (name: string, slot: Weapon['slot'], ammo: AmmoType | undefined, dmg: number, rate: number, mag: number, reload: number, range: number, spread: number, pellets: number, auto: boolean, zoom: number, price: number, len: number): Weapon =>
  ({ name, slot, ammo, dmg, rate, mag, reload, range, spread, pellets, auto, zoom, price, len });

export const WEAPONS: Record<string, Weapon> = {
  fists: w('Machete', 'melee', undefined, 34, 0.55, 0, 0, 2.2, 0, 1, false, 1, 0, 0.6),
  pistol: w('P9 Sidearm', 'pistol', 'light', 22, 0.24, 12, 1.2, 80, 0.016, 1, false, 1.25, 300, 0.3),
  magnum: w('Bison .50', 'pistol', 'heavy', 52, 0.5, 6, 2.0, 100, 0.012, 1, false, 1.35, 800, 0.36),
  smg: w('Hornet SMG', 'primary', 'light', 18, 0.075, 32, 1.7, 90, 0.035, 1, true, 1.35, 1200, 0.6),
  rifle: w('KR-7 Rifle', 'primary', 'rifle', 31, 0.12, 30, 2.3, 200, 0.022, 1, true, 1.7, 2100, 0.95),
  carbine: w('Falcon Carbine', 'primary', 'rifle', 26, 0.095, 30, 2.0, 180, 0.017, 1, true, 1.8, 2000, 0.85),
  shotgun: w('Breacher 12', 'primary', 'shell', 13, 0.85, 7, 2.8, 35, 0.085, 8, false, 1.15, 1400, 0.85),
  dmr: w('Lynx DMR', 'primary', 'rifle', 48, 0.32, 15, 2.4, 260, 0.007, 1, false, 3, 2400, 1.05),
  sniper: w('Longbow AX', 'primary', 'heavy', 92, 1.4, 5, 3.2, 380, 0.003, 1, false, 5, 2900, 1.25),
  lmg: w('Ox LMG', 'primary', 'rifle', 27, 0.1, 80, 4.6, 180, 0.036, 1, true, 1.5, 2600, 1.1),
};
export const WEAPON_IDS = Object.keys(WEAPONS);
export const AMMO_PACK: Record<AmmoType, number> = { light: 40, rifle: 40, shell: 10, heavy: 10 };

export type ItemKind = 'gun' | 'ammo' | 'medkit' | 'drink' | 'nade' | 'smoke' | 'wall' | 'vest' | 'helmet' | 'scope' | 'bag';
export interface Item { kind: ItemKind; id?: string; n: number; }
export const ITEM_NAMES: Record<ItemKind, string> = { gun: 'Gun', ammo: 'Ammo', medkit: 'Med kit', drink: 'Energy drink', nade: 'Frag', smoke: 'Smoke', wall: 'Shield wall', vest: 'Vest', helmet: 'Helmet', scope: '4x scope', bag: 'Backpack' };

export interface Survivor { id: string; name: string; skill: string; info: string; cooldown: number; price: number; color: string; }
export const SURVIVORS: Survivor[] = [
  { id: 'rook', name: 'Rook', skill: 'Iron Skin', info: 'Take 35% less damage for 5 s.', cooldown: 45, price: 0, color: '#3d7bd9' },
  { id: 'vex', name: 'Vex', skill: 'Sprint Burst', info: 'Run 45% faster for 5 s.', cooldown: 35, price: 0, color: '#e2553b' },
  { id: 'sana', name: 'Sana', skill: 'Field Medic', info: 'Heal you and nearby teammates over 6 s.', cooldown: 50, price: 1500, color: '#35b77a' },
  { id: 'juno', name: 'Juno', skill: 'Pulse Scan', info: 'Show enemies within 80 m on the map.', cooldown: 45, price: 2500, color: '#a457d6' },
  { id: 'brick', name: 'Brick', skill: 'Quick Fortify', info: 'Gain two shield walls.', cooldown: 60, price: 3500, color: '#d8a12c' },
  { id: 'wren', name: 'Wren', skill: 'Steady Hand', info: 'No bullet spread growth and faster reload for 6 s.', cooldown: 45, price: 5000, color: '#d94f8a' },
];

export const OUTFITS = ['#2f3542', '#556b2f', '#8c5a2b', '#1e3a5f', '#6e1f2b', '#e6e6e6', '#111111', '#c96b1c'];
export const GUN_SKINS = ['#2b2e33', '#c9a227', '#b02a37', '#1f8a9e', '#6c3fb5', '#d9d9d9'];
export const CHUTES = ['#ff5a1f', '#2a9df4', '#f5d000', '#8e44ad', '#2ecc71', '#eeeeee'];
export interface Look { survivor: string; outfit: number; gun: number; chute: number; }

export type Mode = 'solo' | 'duo' | 'squad' | 'skirmish' | 'tdm' | 'training';
export const MODES: { id: Mode; name: string; info: string; team: number; multi: boolean }[] = [
  { id: 'solo', name: 'Battle Royale Solo', info: 'Drop, loot, survive. Last one standing.', team: 1, multi: true },
  { id: 'duo', name: 'Battle Royale Duo', info: 'Pairs. Knocked partners can be revived.', team: 2, multi: true },
  { id: 'squad', name: 'Battle Royale Squad', info: 'Teams of four.', team: 4, multi: true },
  { id: 'skirmish', name: 'Skirmish (buy rounds)', info: '1v1 to 4v4. Buy weapons each round. First to 4 rounds.', team: 4, multi: true },
  { id: 'tdm', name: 'Team Deathmatch', info: '1v1 to 4v4 with respawns.', team: 4, multi: true },
  { id: 'training', name: 'Training Ground', info: 'Every weapon, practice targets, no zone.', team: 1, multi: false },
];
export const isRoyale = (m: Mode) => m === 'solo' || m === 'duo' || m === 'squad';

export const BOT_NAMES = ['Zed', 'Amara', 'Kofi', 'Mika', 'Tariq', 'Ivy', 'Bolt', 'Nkem', 'Rafa', 'Suki', 'Odin', 'Lola', 'Chidi', 'Pax', 'Dre', 'Yara', 'Koda', 'Femi', 'Nova', 'Ren', 'Uche', 'Mara', 'Jax', 'Zara', 'Obi', 'Kai', 'Lumi', 'Tobe', 'Sol', 'Ada', 'Hex', 'Ife', 'Milo', 'Vera', 'Emeka', 'Rio', 'Tess', 'Bayo', 'Nyx', 'Sami'];

export interface Temper { tag: string; aim: number; reaction: number; aggression: number; caution: number; looting: number; }
export const TEMPERS: Temper[] = [
  { tag: 'Rusher', aim: 0.6, reaction: 0.45, aggression: 0.95, caution: 0.15, looting: 0.2 },
  { tag: 'Camper', aim: 0.7, reaction: 0.55, aggression: 0.2, caution: 0.95, looting: 0.4 },
  { tag: 'Marksman', aim: 0.9, reaction: 0.5, aggression: 0.45, caution: 0.7, looting: 0.5 },
  { tag: 'Looter', aim: 0.5, reaction: 0.65, aggression: 0.35, caution: 0.6, looting: 0.95 },
  { tag: 'Rookie', aim: 0.3, reaction: 0.9, aggression: 0.5, caution: 0.3, looting: 0.5 },
  { tag: 'Veteran', aim: 0.82, reaction: 0.35, aggression: 0.65, caution: 0.75, looting: 0.5 },
];
export const DIFFICULTY = [
  // The last four apply only when a bot fights a person: extra reaction time (s), aim error (radians),
  // damage dealt, and how many bots may shoot at the same person at once.
  { name: 'Easy', aim: 0.6, react: 1.6, notice: 0.8, error: 0.095, hurt: 0.4, crowd: 1 },
  { name: 'Normal', aim: 0.85, react: 1.1, notice: 0.5, error: 0.065, hurt: 0.55, crowd: 2 },
  { name: 'Hard', aim: 1.1, react: 0.8, notice: 0.25, error: 0.038, hurt: 0.8, crowd: 3 },
];

export interface MatchConfig { mode: Mode; total: number; difficulty: number; arena?: 'island' | 'station'; teams?: 'pvp' | 'coop'; size?: number; }
export const isVersus = (m: Mode) => m === 'skirmish' || m === 'tdm';
/** Smaller team fights need fewer eliminations. */
export const goalOf = (c: MatchConfig) => [10, 20, 25, 30][(c.size ?? 4) - 1] ?? 30;
export const onStation = (c: MatchConfig) => c.mode === 'tdm' && c.arena === 'station';

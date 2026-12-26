import type { Look } from './data';

export interface Save {
  id: string; name: string; coins: number; owned: string[]; look: Look;
  rank: number; matches: number; wins: number; kills: number; daily: string;
  missions: { date: string; kills: number; matches: number; top: number; claimed: string[] };
  settings: { sens: number; aimAssist: number; autoFire: boolean; quality: number; volume: number; vibrate: boolean; layout: Record<string, { x: number; y: number; s: number }>; layoutVersion: number; camera: 'third' | 'first' };
}

const fresh = (): Save => ({
  id: Math.random().toString(36).slice(2, 10), name: 'Player', coins: 1000, owned: ['rook', 'vex'],
  look: { survivor: 'rook', outfit: 0, gun: 0, chute: 0 }, rank: 0, matches: 0, wins: 0, kills: 0, daily: '',
  missions: { date: '', kills: 0, matches: 0, top: 0, claimed: [] },
  settings: { sens: 1, aimAssist: 2, autoFire: false, quality: (navigator as any)?.deviceMemory <= 4 || (globalThis.navigator?.hardwareConcurrency ?? 8) <= 4 ? 0 : 1, volume: 0.8, vibrate: true, layout: {}, layoutVersion: 2, camera: 'third' },
});

export function load(): Save {
  const base = fresh();
  try {
    const s = JSON.parse(localStorage.getItem('lastfall-save') ?? 'null');
    if (s) {
      // Saved button positions from the older, busier layout no longer fit.
      if (s.settings && s.settings.layoutVersion !== 2) s.settings = { ...s.settings, layout: {}, layoutVersion: 2 };
      const out = { ...base, ...s, settings: { ...base.settings, ...s.settings } };
      if (typeof out.settings.aimAssist === 'boolean') out.settings.aimAssist = out.settings.aimAssist ? 2 : 0;
      return out;
    }
  } catch { /* storage unavailable */ }
  return base;
}
export function store(s: Save) {
  try { localStorage.setItem('lastfall-save', JSON.stringify(s)); } catch { /* storage full */ }
}

export const TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Legend'];
export const tier = (rank: number) => TIERS[Math.min(TIERS.length - 1, Math.floor(rank / 300))];

export const MISSIONS = [
  { id: 'kills', name: 'Get 10 eliminations', need: 10, reward: 400 },
  { id: 'matches', name: 'Play 3 matches', need: 3, reward: 300 },
  { id: 'top', name: 'Finish top 5 or win a match', need: 1, reward: 500 },
] as const;

export function missions(s: Save) {
  const today = new Date().toDateString();
  if (s.missions.date !== today) s.missions = { date: today, kills: 0, matches: 0, top: 0, claimed: [] };
  return s.missions;
}

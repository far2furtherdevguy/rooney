// Headless check: bot-only matches in every mode must end with a winner.
import { Match, fillEntries } from '../src/game/match';
import { MatchConfig, Mode } from '../src/game/data';

let failed = 0;
for (const [mode, total, arena] of [['solo', 30], ['duo', 30], ['squad', 40], ['skirmish', 8], ['tdm', 8], ['tdm', 8, 'station']] as [Mode, number, 'station'?][]) {
  const cfg: MatchConfig = { mode, total, difficulty: 1, arena };
  const m = new Match(cfg, fillEntries(cfg, [], true), 1234);
  const causes: Record<string, number> = {};
  let shots = 0, bad = false;
  const start = Date.now();
  while (!m.over && m.time < 900) {
    m.step(1 / 30);
    for (const e of m.events) {
      if (e.e === 'shot') shots++;
      if (e.e === 'feed') { const c = e.text.match(/\((.*?)[,)]|taken by (.*)/); if (c) causes[c[1] ?? c[2]] = (causes[c[1] ?? c[2]] ?? 0) + 1; }
    }
    m.events = [];
    if (m.actors.some((a) => !Number.isFinite(a.x + a.y + a.z + a.hp))) { bad = true; break; }
  }
  console.log(`${(arena ?? mode).padEnd(9)} t=${m.time.toFixed(0)}s over=${m.over} shots=${shots} score=${m.score} cpu=${Date.now() - start}ms`, JSON.stringify(causes));
  if (bad || !m.over || !shots) { failed++; console.log('  ^ FAIL'); }
}
if (failed) process.exit(1);
console.log('all matches finished');

// Team sizes and friends-versus-AI line up as the lobby promises.
const look = { survivor: 'rook', outfit: 0, gun: 0, chute: 0 };
const two = [{ name: 'A', look, team: 0 }, { name: 'B', look, team: 1 }];
const mates = [{ name: 'A', look }, { name: 'B', look }];
const sides = (c: MatchConfig, h: typeof two | typeof mates, fill: boolean) => {
  const e = fillEntries(c, h, fill);
  return [0, 1].map((t) => `${e.filter((x) => x.team === t && !x.bot).length}h${e.filter((x) => x.team === t && x.bot).length}b`).join(' v ');
};
const cases: [string, MatchConfig, typeof two | typeof mates, boolean, string][] = [
  ['1v1 pvp', { mode: 'skirmish', total: 8, difficulty: 1, size: 1 }, two, false, '1h0b v 1h0b'],
  ['1v1 pvp, fill on', { mode: 'tdm', total: 8, difficulty: 1, size: 1 }, two, true, '1h0b v 1h0b'],
  ['friends vs AI', { mode: 'skirmish', total: 8, difficulty: 1, size: 4, teams: 'coop' }, mates, false, '2h0b v 0h4b'],
  ['friends + bots vs AI', { mode: 'skirmish', total: 8, difficulty: 1, size: 4, teams: 'coop' }, mates, true, '2h2b v 0h4b'],
];
for (const [name, c, h, fill, want] of cases) {
  const got = sides(c, h, fill), m = new Match(c, fillEntries(c, h.map((x) => ({ ...x })), fill), 77);
  // Give idle humans a bot brain so the match can play to the end.
  const { Bot } = await import('../src/game/bots');
  const { TEMPERS } = await import('../src/game/data');
  for (const a of m.actors) a.bot ??= new Bot(TEMPERS[a.i % TEMPERS.length], 1, Math.random);
  while (!m.over && m.time < 900) { m.step(1 / 30); m.events = []; }
  console.log(`${name.padEnd(22)} ${got}  over=${m.over} score=${m.score}`);
  if (got !== want || !m.over) { console.log('  ^ FAIL, wanted', want); process.exit(1); }
}

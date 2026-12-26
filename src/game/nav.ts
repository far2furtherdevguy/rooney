// Grid path finding for the station's rooms and corridors.
import station from './station.json';

export const STATION_RECTS = station.rects as [number, number, number, number][];
const X0 = -23, Z0 = -46, W = 47, H = 95;
const blocked = (x: number, z: number, m: number) => STATION_RECTS.some((r) => x > r[0] - m && x < r[1] + m && z > r[2] - m && z < r[3] + m);

let free: Uint8Array | null = null;
let open: number[] = [];
/** Cells reachable from the middle of the station. */
function grid() {
  if (free) return free;
  free = new Uint8Array(W * H);
  const clear = new Uint8Array(W * H);
  for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) clear[i * H + j] = blocked(X0 + i, Z0 + j, 0.45) ? 0 : 1;
  const start = (0 - X0) * H + (34 - Z0), queue = [start];
  free[start] = 1;
  for (let n = 0; n < queue.length; n++) for (const next of around(queue[n], clear)) if (!free[next]) { free[next] = 1; queue.push(next); }
  open = queue;
  return free;
}
function around(k: number, ok: Uint8Array) {
  const i = Math.floor(k / H), j = k % H, out: number[] = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const x = i + a, z = j + b;
    if ((a || b) && x >= 0 && z >= 0 && x < W && z < H && ok[x * H + z] && (!a || !b || (ok[x * H + j] && ok[i * H + z]))) out.push(x * H + z);
  }
  return out;
}
function nearest(x: number, z: number) {
  grid();
  let best = open[0], bd = Infinity;
  for (const k of open) {
    const d = (X0 + Math.floor(k / H) - x) ** 2 + (Z0 + (k % H) - z) ** 2;
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}
const point = (k: number) => ({ x: X0 + Math.floor(k / H), z: Z0 + (k % H) });
export const randomSpot = (rand: () => number) => { grid(); return point(open[Math.floor(rand() * open.length)]); };

const walkable = (ax: number, az: number, bx: number, bz: number) => {
  const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.4);
  for (let i = 1; i <= n; i++) if (blocked(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, 0.4)) return false;
  return true;
};

/** The next point to walk toward on the way from a to b. */
export function waypoint(ax: number, az: number, bx: number, bz: number) {
  if (walkable(ax, az, bx, bz)) return { x: bx, z: bz };
  const ok = grid(), from = nearest(ax, az), to = nearest(bx, bz);
  const prev = new Int32Array(W * H).fill(-1), queue = [to];
  prev[to] = to;
  for (let n = 0; n < queue.length && prev[from] < 0; n++) for (const next of around(queue[n], ok)) if (prev[next] < 0) { prev[next] = queue[n]; queue.push(next); }
  if (prev[from] < 0) return { x: bx, z: bz };
  let k = from, best = point(prev[from]);
  for (let step = 0; step < 8 && k !== to; step++) {
    k = prev[k];
    const p = point(k);
    if (walkable(ax, az, p.x, p.z)) best = p;
  }
  return best;
}

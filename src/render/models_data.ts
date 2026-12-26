// Binary meshes for the SMG and the orbital station.
import * as THREE from 'three';
import { assetUrl } from './asset';

export const models: { uzi?: THREE.BufferGeometry; uziTex?: THREE.Texture; station: Map<string, THREE.BufferGeometry>; stationTex: Map<string, THREE.Texture> } =
  { station: new Map(), stationTex: new Map() };

const bin = async (url: string) => {
  const res = await fetch(assetUrl(url.slice(2)));
  if (!res.ok) throw new Error(url);
  return res.arrayBuffer();
};
function soup(b: ArrayBuffer) {
  const n = new Uint32Array(b, 0, 1)[0], g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b, 4, n * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b, 4 + n * 12, n * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(b, 4 + n * 24, n * 2), 2));
  return g;
}
async function texture(url: string, color = true) {
  const t = await new THREE.TextureLoader().loadAsync(assetUrl(url.slice(2)));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export const STATION_PARTS = ['shell', 'outside', 'windows', 'rail', 'column', 'holo', 'radar', 'holoGreen', 'holoGround', 'bot', 'texts', 'doors'];

export async function loadModels() {
  const [uzi, uziTex] = await Promise.all([bin('./models/uzi.bin'), texture('./models/uzi.jpg')]);
  models.uzi = soup(uzi);
  models.uziTex = uziTex;
  await Promise.all([
    ...STATION_PARTS.map(async (k) => models.station.set(k, soup(await bin(`./models/station/${k}.bin`)))),
    ...['shell_c', 'shell_n', 'out_c', 'rail_c', 'col_c', 'bot_c'].map(async (k) => models.stationTex.set(k, await texture(`./models/station/${k}.jpg`, k.endsWith('_c')))),
  ]);
}

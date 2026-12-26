// Survivors: Quaternius "Universal Animation Library" mannequin and clips, plus layered moves
// the library lacks (rifle hold, reload, strafe, slide, crawl, freefall, parachute, throw, heal).
import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { OUTFITS, SURVIVORS, CHUTES, WEAPONS, Look } from '../game/data';
import { gunModel, rbox, mat, chuteModel } from './models';
import { textured } from './textures';
import { assetUrl } from './asset';

export interface Pose {
  state: string; vest: number; helmet: number; bag: boolean; crouch: boolean;
  /** Metres per second relative to the facing direction: x is to the left, z forward. */
  vx: number; vz: number; pitch: number; aim: boolean; slide: boolean;
  /** 0..1 while reloading, otherwise -1. */
  reload: number;
  shot: boolean; open: boolean; air: boolean;
  heal?: boolean; revive?: boolean; drive?: boolean; threw?: boolean; hurt?: boolean; dance?: boolean;
}

let hi: GLTF, lo: GLTF;
const clips = new Map<string, THREE.AnimationClip>();
const LOWER = /^(root|pelvis|thigh|calf|foot|ball)/;

export async function loadSurvivor() {
  const loader = new GLTFLoader();
  [hi, lo] = await Promise.all([loader.loadAsync(assetUrl('models/survivor.glb')), loader.loadAsync(assetUrl('models/survivor_lo.glb'))]);
  // Every clip also exists as legs only and torso only, so they can be mixed.
  for (const c of hi.animations) {
    clips.set(c.name, c);
    for (const [tag, legs] of [['legs', true], ['body', false]] as const)
      clips.set(`${c.name}/${tag}`, new THREE.AnimationClip(`${c.name}/${tag}`, c.duration, c.tracks.filter((t) => LOWER.test(t.name) === legs)));
  }
}

const geometries = new Map<string, THREE.BufferGeometry>();
const skinMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.05 });

/** One vertex-coloured mesh per look: the model's two parts merged, so one draw call each. */
function outfit(scene: THREE.Object3D, key: string, look: Look) {
  let g = geometries.get(key);
  if (g) return g;
  scene.updateMatrixWorld(true);
  const cloth = new THREE.Color(OUTFITS[look.outfit]), accent = new THREE.Color(SURVIVORS.find((s) => s.id === look.survivor)?.color ?? '#3d7bd9');
  const skin = new THREE.Color(['#8d5a3b', '#c68b5e', '#e0ac82', '#5c3a27'][look.outfit % 4]);
  const shade = (k: number) => cloth.clone().multiplyScalar(k);
  const boots = new THREE.Color('#1c1a17'), glove = new THREE.Color('#24262a'), trousers = shade(0.5).lerp(new THREE.Color('#3b3f36'), 0.45);
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const src = m.geometry, n = src.attributes.position.count, joint = (m.material as THREE.Material).name === 'M_Joints';
    const read = (name: string, size: number, out: Float32Array | Uint16Array) => {
      const a = src.attributes[name];
      for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
      return new THREE.BufferAttribute(out, size);
    };
    const part = new THREE.BufferGeometry();
    part.setAttribute('position', read('position', 3, new Float32Array(n * 3)));
    part.setAttribute('normal', read('normal', 3, new Float32Array(n * 3)));
    part.setAttribute('skinIndex', read('skinIndex', 4, new Uint16Array(n * 4)));
    part.setAttribute('skinWeight', read('skinWeight', 4, new Float32Array(n * 4)));
    part.setIndex(src.index!.clone());
    const col = new Float32Array(n * 3), v = new THREE.Vector3(), si = part.attributes.skinIndex, sw = part.attributes.skinWeight;
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
      const bone = m.skeleton.bones[si.getComponent(i, best)].name;
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      let c = shade(0.95);
      if (/^Head/.test(bone)) c = v.y > 1.72 || v.z < -0.03 ? new THREE.Color('#1d140f') : skin;
      else if (/^neck/.test(bone)) c = skin;
      else if (/^(hand|index|middle|ring|pinky|thumb)/.test(bone)) c = glove;
      else if (/^lowerarm/.test(bone)) c = look.outfit % 2 ? skin : shade(0.8);
      else if (/^upperarm/.test(bone)) c = v.y > 1.38 && Math.abs(v.x) < 0.3 ? accent : shade(0.82);
      else if (/^(thigh|calf)/.test(bone)) c = trousers;
      else if (/^(foot|ball)/.test(bone)) c = boots;
      else if (bone === 'pelvis') c = v.y > 0.98 ? glove : trousers;
      // Broken camouflage on the cloth, darker moulding on the joints.
      const camo = c !== skin && c !== glove && Math.sin(v.x * 23 + Math.sin(v.y * 17) * 2) * Math.sin(v.y * 29 + v.z * 31) > 0.2 ? 1.14 : 0.94;
      const k = camo * (joint ? 0.72 : 1);
      col.set([c.r * k, c.g * k, c.b * k], i * 3);
    }
    part.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(part);
  });
  g = mergeGeometries(parts)!;
  geometries.set(key, g);
  return g;
}
export const isSurvivorGeometry = (g: THREE.BufferGeometry) => [...geometries.values()].includes(g);

/** Grip and fore-end of each gun, in the gun's own space. */
const GRIPS: Record<string, { grip: number[]; fore: number[] }> = {
  smg: { grip: [0, -0.045, 0.05], fore: [0, -0.01, -0.13] },
  pistol: { grip: [0, -0.08, 0.02], fore: [0, -0.1, 0.01] },
  magnum: { grip: [0, -0.08, 0.02], fore: [0, -0.1, 0.01] },
};

const TOUCHED = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'Head', ...['l', 'r'].flatMap((s) =>
  [`upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, ...['index', 'middle', 'ring', 'pinky', 'thumb'].flatMap((f) => [1, 2, 3].map((n) => `${f}_0${n}_${s}`))])];

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const [a, b, c, d, e, t1, pole] = [V(), V(), V(), V(), V(), V(), V()];
const [q1, q2, q3] = [Q(), Q(), Q()];
const tilt = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

/** Turn a bone by a rotation given in world space. */
function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.parent!.getWorldQuaternion(q2);
  q3.copy(q2).invert().multiply(q).multiply(q2);
  bone.quaternion.premultiply(q3);
  bone.updateWorldMatrix(false, true);
}
const basis = (forward: THREE.Vector3, side: THREE.Vector3, out: THREE.Quaternion) => {
  const x = forward.clone().normalize(), z = x.clone().cross(side).normalize(), y = z.clone().cross(x);
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
};

interface Arm { upper: THREE.Object3D; lower: THREE.Object3D; hand: THREE.Object3D; bind: THREE.Quaternion; }

export class Figure {
  root = new THREE.Group();
  private tilt = new THREE.Group();
  private turn = new THREE.Group();
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private bones: Record<string, THREE.Object3D> = {};
  private rest: [THREE.Object3D, THREE.Quaternion][] = [];
  private curl: [THREE.Object3D, THREE.Quaternion][] = [];
  private arms!: { l: Arm; r: Arm };
  private gun = new THREE.Group();
  private gear: { vest: THREE.Object3D[]; helmet: THREE.Object3D[]; pack: THREE.Object3D[] } = { vest: [], helmet: [], pack: [] };
  private chute: THREE.Object3D;
  private gunKey = '';
  private pending = 0;
  private vx = 0;
  private vz = 0;
  private twist = 0;
  private aimT = 0;
  private crouchT = 0;
  private slideT = 0;
  private kick = 0;
  private swing = -1;
  private swap = -1;
  private toss = -1;
  private flinch = 0;
  private dead = false;
  private crawlPhase = 0;

  constructor(private look: Look, lod: 'hi' | 'lo' = 'lo') {
    const source = lod === 'hi' ? hi : lo, model = cloneSkinned(source.scene);
    const meshes: THREE.SkinnedMesh[] = [];
    model.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh); else this.bones[o.name] = o; });
    const body = new THREE.SkinnedMesh(outfit(source.scene, `${lod}-${look.outfit}-${look.survivor}`, look), skinMat);
    meshes[0].parent!.add(body);
    body.position.copy(meshes[0].position);
    body.quaternion.copy(meshes[0].quaternion);
    body.scale.copy(meshes[0].scale);
    body.bind(meshes[0].skeleton, meshes[0].bindMatrix);
    body.castShadow = true;
    // A generous fixed sphere lets off-screen players be skipped by the renderer.
    body.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    body.frustumCulled = false;
    meshes.forEach((m) => m.removeFromParent());

    this.turn.rotation.y = Math.PI;
    this.turn.add(model);
    this.tilt.add(this.turn);
    this.chute = chuteModel(CHUTES[look.chute]);
    this.root.add(this.tilt, this.chute, this.gun);
    this.root.updateMatrixWorld(true);

    // Gear is placed in model space, then handed to the bone that carries it.
    const carry = (o: THREE.Object3D, bone: string, list: THREE.Object3D[], x: number, y: number, z: number) => {
      o.position.set(x, y, z);
      this.turn.add(o);
      o.updateMatrixWorld(true);
      this.bones[bone].attach(o);
      list.push(o);
    };
    const webbing = textured('fabric', '#59634a'), pouch = textured('fabric', '#444d3a'), shell = textured('metal', '#56643f', 0.25);
    const at = (bone: string) => this.turn.worldToLocal(this.bones[bone].getWorldPosition(V()));
    const chest = at('spine_03'), head = at('Head');
    carry(rbox(0.38, 0.3, 0.27, webbing, 0, 0, 0, 0.35), 'spine_03', this.gear.vest, 0, chest.y - 0.02, chest.z + 0.02);
    for (const x of [-0.11, 0, 0.11]) carry(rbox(0.09, 0.11, 0.055, pouch), 'spine_03', this.gear.vest, x, chest.y - 0.1, chest.z + 0.17);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), shell);
    dome.scale.set(1, 1.05, 1.15);
    carry(dome, 'Head', this.gear.helmet, 0, head.y + 0.1, head.z + 0.01);
    carry(rbox(0.29, 0.36, 0.17, textured('fabric', '#86704a'), 0, 0, 0, 0.4), 'spine_03', this.gear.pack, 0, chest.y - 0.03, chest.z - 0.2);
    for (const x of [-0.035, 0.035]) carry(rbox(0.035, 0.018, 0.012, mat('#15100c')), 'Head', [], x, head.y + 0.1, head.z + 0.105);

    for (const s of ['l', 'r'] as const) {
      const hand = this.bones[`hand_${s}`], wrist = hand.getWorldPosition(V());
      const fingers = this.bones[`middle_01_${s}`].getWorldPosition(V()).sub(wrist);
      const side = this.bones[`index_01_${s}`].getWorldPosition(V()).sub(this.bones[`pinky_01_${s}`].getWorldPosition(V()));
      // How the hand bone sits relative to "where the fingers point".
      const bind = basis(fingers, side, Q()).invert().multiply(hand.getWorldQuaternion(Q()));
      (this.arms ??= {} as { l: Arm; r: Arm })[s] = { upper: this.bones[`upperarm_${s}`], lower: this.bones[`lowerarm_${s}`], hand, bind };
    }
    this.mixer = new THREE.AnimationMixer(model);
    for (const name of TOUCHED) if (this.bones[name]) this.rest.push([this.bones[name], this.bones[name].quaternion.clone()]);
    // Finger curl comes from the library's pistol pose.
    for (const track of clips.get('Pistol_Idle_Loop')!.tracks) {
      const m = track.name.match(/^((index|middle|ring|pinky|thumb)_0\d_[lr])\.quaternion/);
      if (m && this.bones[m[1]]) this.curl.push([this.bones[m[1]], new THREE.Quaternion().fromArray(track.values as unknown as number[])]);
    }
  }

  /** World position of the muzzle, or null when empty handed. */
  muzzle(out: THREE.Vector3) {
    if (!this.gun.visible || !this.root.visible) return null;
    this.gun.updateWorldMatrix(true, false);
    return this.gun.localToWorld(out.set(0, 0.02, -(WEAPONS[this.gunKey]?.len ?? 0.4)));
  }

  private action(name: string) {
    let x = this.actions.get(name);
    if (!x) {
      x = this.mixer.clipAction(clips.get(name)!);
      x.weight = 0;
      this.actions.set(name, x);
    }
    return x;
  }

  /** `every` is the seconds between animation updates, larger for distant players. */
  pose(p: Pose, gunId: string, dt: number, every = 0) {
    if (p.shot) { if (gunId === 'fists') this.swing = 0; else this.kick = 1; }
    if (p.threw) this.toss = 0;
    if (p.hurt) this.flinch = 1;
    this.pending += dt;
    if (this.pending < every && this.gunKey === gunId) return;
    dt = this.pending;
    this.pending = 0;

    if (gunId !== this.gunKey) {
      if (this.gunKey) this.swap = 0;
      this.gunKey = gunId;
      this.gun.clear();
      this.gun.add(gunModel(gunId, this.look.gun));
    }
    const ease = (v: number, to: number, rate: number) => v + (to - v) * Math.min(1, dt * rate);
    this.vx = ease(this.vx, p.vx, 12);
    this.vz = ease(this.vz, p.vz, 12);
    this.aimT = ease(this.aimT, p.aim ? 1 : 0, 10);
    this.crouchT = ease(this.crouchT, p.crouch ? 1 : 0, 10);
    this.slideT = ease(this.slideT, p.slide ? 1 : 0, 14);
    this.kick = Math.max(0, this.kick - dt * 8);
    this.flinch = Math.max(0, this.flinch - dt * 5);
    if (this.swing >= 0 && (this.swing += dt * 1.9) > 1) this.swing = -1;
    if (this.swap >= 0 && (this.swap += dt * 3.5) > 1) this.swap = -1;
    if (this.toss >= 0 && (this.toss += dt * 2) > 1) this.toss = -1;

    const speed = Math.hypot(this.vx, this.vz), moving = speed > 0.4;
    const dead = p.state === 'dead', down = p.state === 'down', fall = p.state === 'fall' && !p.open, hang = p.state === 'fall' && p.open;
    const melee = gunId === 'fists', kneel = (p.revive || (p.heal && !moving)) && !dead && !down;

    // Which way the hips face: toward the movement, with the torso turned back to the aim.
    let heading = moving && !dead && !down && !p.drive && !fall && !hang ? Math.atan2(this.vx, this.vz) : 0, reverse = 1;
    if (Math.abs(heading) > 1.75) { heading -= Math.sign(heading) * Math.PI; reverse = -1; }
    this.twist = ease(this.twist, Math.max(-1.3, Math.min(1.3, heading)), 10);

    // ---- clip weights ----
    const want = new Map<string, [number, number]>(); // name -> weight, time scale
    const set = (name: string, w: number, scale = 1) => { if (w > 0.001) want.set(name, [w + (want.get(name)?.[0] ?? 0), scale]); };
    const both = (clip: string, w: number, scale = 1, upper = w) => { set(`${clip}/legs`, w, scale); set(`${clip}/body`, upper, scale); };
    if (dead) set('Death01', 1);
    else if (p.drive) set('Driving_Loop', 1);
    else if (kneel) set('Fixing_Kneeling', 1, 1.2);
    else {
      // An overriding torso clip takes the upper body away from the legs' clip.
      const attack = melee && this.swing >= 0 ? Math.min(1, this.swing * 8, (1 - this.swing) * 5) : 0;
      const u = 1 - attack;
      if (attack) set('Sword_Attack/body', attack, 1.6);
      if (p.dance) set('Dance_Loop', 1);
      else if (down) both('Crouch_Fwd_Loop', 1, moving ? 0.9 : 0.001);
      else if (p.air || fall || hang) both('Jump_Loop', 1, 0.6, u);
      else if (this.slideT > 0.5) both('Jump_Loop', 1, 0.001, u);
      else if (this.crouchT > 0.5) {
        if (moving) both('Crouch_Fwd_Loop', 1, reverse * Math.min(2.2, speed / 1.5), u);
        else both('Crouch_Idle_Loop', 1, 1, u);
      } else if (!moving) both(melee ? 'Sword_Idle' : 'Idle_Loop', 1, 1, u);
      else {
        const walk = Math.max(0, 1 - Math.abs(speed - 1.6) / 2.2), sprint = Math.max(0, Math.min(1, (speed - 5.4) / 1.4)), jog = Math.max(0.001, 1 - walk - sprint);
        const total = walk + jog + sprint;
        both('Walk_Loop', walk / total, reverse * Math.max(0.6, speed / 1.8), (walk / total) * u);
        both('Jog_Fwd_Loop', jog / total, reverse * Math.max(0.8, Math.min(1.7, speed / 4.4)), (jog / total) * u);
        both('Sprint_Loop', sprint / total, reverse * Math.min(1.5, speed / 6.5), (sprint / total) * u);
      }
    }

    for (const [bone, q] of this.rest) bone.quaternion.copy(q);
    for (const name of want.keys()) {
      const act = this.action(name);
      if (!act.isRunning()) {
        act.reset();
        if (name === 'Death01' || name.startsWith('Sword_Attack')) { act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true; }
        act.play();
      }
    }
    const jumpToDeath = dead !== this.dead;
    this.dead = dead;
    for (const [name, act] of this.actions) {
      const [w, scale] = want.get(name) ?? [0, act.timeScale];
      act.weight = ease(act.weight, w, jumpToDeath ? 30 : 12);
      act.timeScale = scale;
      if (!w && act.weight < 0.01) act.stop();
    }
    this.mixer.update(dt);
    for (const pair of this.rest) pair[1].copy(pair[0].quaternion);

    // ---- whole-body attitude ----
    const lean = fall ? -1.3 : down ? -1.2 : hang ? -0.15 : this.slideT * 0.95;
    this.tilt.rotation.x = ease(this.tilt.rotation.x, dead ? 0 : lean, 12);
    this.tilt.position.y = ease(this.tilt.position.y, fall ? 0.9 : down ? 0.12 : -this.slideT * 0.12, 12);
    this.tilt.position.z = ease(this.tilt.position.z, down ? 0.55 : this.slideT * -0.35, 12);
    this.turn.rotation.y = Math.PI + this.twist;
    this.chute.visible = hang;
    for (const [list, on] of [[this.gear.vest, p.vest > 0], [this.gear.helmet, p.helmet > 0], [this.gear.pack, p.bag]] as const) for (const o of list) o.visible = on;
    this.gun.visible = !dead && !down && !fall && !hang && !p.drive && !kneel && !p.dance && this.toss < 0;
    if (dead || p.drive || kneel || p.dance) return;

    // ---- layered bone work (skipped for very distant players) ----
    this.root.updateWorldMatrix(true, true);
    const rootQ = this.root.getWorldQuaternion(q1.clone());
    const right = V().set(1, 0, 0).applyQuaternion(rootQ);
    const spine = (name: string, yaw: number, pitch: number) => {
      const q = Q().setFromAxisAngle(right, pitch).multiply(Q().setFromAxisAngle(UP, yaw));
      rotateWorld(this.bones[name], q);
    };
    const straight = !down && !fall && !hang;
    spine('spine_01', -this.twist * 0.6, straight ? -this.slideT * 0.6 : 0);
    spine('spine_02', -this.twist * 0.4, (straight ? p.pitch * 0.35 : 0) + this.flinch * 0.12);
    spine('spine_03', 0, straight ? p.pitch * 0.25 : 0);
    if (down || fall) spine('Head', 0, 0.8);
    if (every > 0.1) { this.gun.visible = false; return; }

    const local = (x: number, y: number, z: number, out: THREE.Vector3) => this.root.localToWorld(out.set(x, y, z));
    const shoulders = this.root.worldToLocal(this.arms.l.upper.getWorldPosition(V()).add(this.arms.r.upper.getWorldPosition(V())).multiplyScalar(0.5));

    if (down) {
      if (moving) this.crawlPhase += dt * 5;
      for (const [s, side] of [['l', -1], ['r', 1]] as const) {
        const reach = Math.sin(this.crawlPhase + (side > 0 ? Math.PI : 0));
        this.reach(this.arms[s], local(side * 0.22, 0.05 + Math.max(0, reach) * 0.08, shoulders.z - 0.25 - reach * 0.18, a), local(side * 0.8, 0.4, shoulders.z, b), rootQ, [0, 0, -1], [-side, 0, 0]);
      }
      return;
    }
    if (fall || hang) {
      const sway = Math.sin(performance.now() / 180) * 0.04;
      for (const [s, side] of [['l', -1], ['r', 1]] as const) {
        const y = hang ? shoulders.y + 0.5 : shoulders.y + 0.1 + sway, x = side * (hang ? 0.3 : 0.65), z = shoulders.z + (hang ? -0.05 : -0.15);
        this.reach(this.arms[s], local(shoulders.x + x, y, z, a), local(side * 1.2, shoulders.y - 0.4, 0, b), rootQ, [0, hang ? 1 : 0, hang ? 0 : -1], [-side, 0, 0]);
      }
      return;
    }
    if (this.toss >= 0) {
      const t = this.toss, wind = Math.min(1, t / 0.4), fling = Math.max(0, (t - 0.4) / 0.4);
      this.reach(this.arms.r, local(shoulders.x + 0.28, shoulders.y + 0.1 + wind * 0.25 - fling * 0.3, shoulders.z + wind * 0.3 - fling * 0.95, a), local(0.9, shoulders.y - 0.4, 0.2, b), rootQ, [0, 0.4, -1], [-1, 0, 0]);
      return;
    }
    if (p.heal) {
      this.reach(this.arms.l, local(shoulders.x - 0.04, shoulders.y - 0.22 + Math.sin(performance.now() / 90) * 0.03, shoulders.z - 0.24, a), local(-0.8, 0.8, 0, b), rootQ, [1, 0.2, 0], [0, 1, 0]);
    }
    if (melee) return;

    // ---- two-handed gun hold ----
    const small = WEAPONS[gunId].slot === 'pistol';
    const sprinting = speed > 6.2 && this.aimT < 0.5 ? 1 : 0;
    const ready = Math.max(this.aimT, sprinting ? 0 : 0.55);
    const rel = p.reload >= 0 ? Math.sin(Math.min(1, p.reload) * Math.PI) : 0;
    const swapDip = this.swap >= 0 ? Math.sin(this.swap * Math.PI) : 0;
    const pitch = p.pitch * ready - (1 - ready) * (small ? 0.5 : 0.35) + this.kick * 0.09 - swapDip * 0.9 - rel * 0.15;
    const yaw = (1 - ready) * (small ? 0.1 : 0.7);
    this.gun.rotation.set(pitch, yaw, rel * 0.5, 'YXZ');
    const offset = e.set(
      (small ? 0.06 : 0.12) * (0.5 + ready * 0.5) - this.aimT * (small ? 0.04 : 0.05),
      -0.13 + this.aimT * 0.08 - (1 - ready) * 0.08 - swapDip * 0.15,
      (small ? -0.44 : -0.24) + this.kick * 0.05 + (1 - ready) * 0.06,
    ).applyEuler(tilt.set(p.pitch * ready, 0, 0));
    this.gun.position.set(shoulders.x + offset.x, shoulders.y + e.y, shoulders.z + offset.z);
    this.gun.position.y += Math.sin(p.pitch * ready) * -offset.z;
    this.gun.updateWorldMatrix(true, false);
    const g = GRIPS[gunId] ?? { grip: [0, -0.08, 0.02], fore: [0, -0.03, -Math.min(0.3, WEAPONS[gunId].len * 0.38)] };
    const gq = this.gun.getWorldQuaternion(Q());
    this.reach(this.arms.r, this.gun.localToWorld(a.set(g.grip[0] + 0.015, g.grip[1], g.grip[2] + 0.035)), local(1, shoulders.y - 0.7, shoulders.z + 0.3, b), gq, [-0.15, -0.2, -1], [0, 1, 0]);
    const hold = this.gun.localToWorld(c.set(g.fore[0] - 0.02, g.fore[1] - 0.02, g.fore[2] + 0.03));
    if (rel > 0) {
      // Support hand: fore-end, down to the pouch, up to the magazine and back.
      const k = Math.min(1, p.reload), pouchAt = local(shoulders.x - 0.1, shoulders.y - 0.55, shoulders.z - 0.12, d), mag = this.gun.localToWorld(t1.set(0, -0.15, -0.1));
      if (k < 0.3) hold.lerp(mag, k / 0.3);
      else if (k < 0.55) hold.copy(mag).lerp(pouchAt, (k - 0.3) / 0.25);
      else if (k < 0.8) hold.copy(pouchAt).lerp(mag, (k - 0.55) / 0.25);
      else hold.copy(mag).lerp(this.gun.localToWorld(t1.set(g.fore[0], g.fore[1], g.fore[2])), (k - 0.8) / 0.2);
    }
    this.reach(this.arms.l, hold, local(-0.7, shoulders.y - 0.8, shoulders.z - 0.1, b), gq, small ? [0.2, 0, -1] : [0.75, 0.15, -0.65], small ? [0, 1, 0] : [0.2, 0.2, -1]);
    for (const [bone, q] of this.curl) bone.quaternion.copy(q);
  }

  /** Two-bone reach: put the wrist on `target`, bend the elbow toward `hint`, then set the hand. */
  private reach(arm: Arm, target: THREE.Vector3, hint: THREE.Vector3, frame: THREE.Quaternion, fingers: number[], side: number[]) {
    const goal = V().copy(target), s = arm.upper.getWorldPosition(V()), el = arm.lower.getWorldPosition(V()), w = arm.hand.getWorldPosition(V());
    const la = s.distanceTo(el), lb = el.distanceTo(w);
    const dir = goal.clone().sub(s), dist = Math.max(Math.abs(la - lb) + 0.01, Math.min(la + lb - 0.005, dir.length()));
    dir.normalize();
    pole.copy(hint).sub(s);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const cos = Math.max(-1, Math.min(1, (la * la + dist * dist - lb * lb) / (2 * la * dist)));
    const elbow = s.clone().addScaledVector(dir, cos * la).addScaledVector(pole, Math.sqrt(1 - cos * cos) * la);
    rotateWorld(arm.upper, q1.setFromUnitVectors(el.sub(s).normalize(), elbow.clone().sub(s).normalize()).clone());
    const el2 = arm.lower.getWorldPosition(V()), w2 = arm.hand.getWorldPosition(V());
    rotateWorld(arm.lower, q1.setFromUnitVectors(w2.sub(el2).normalize(), goal.sub(el2).normalize()).clone());
    const world = basis(V().fromArray(fingers).applyQuaternion(frame), V().fromArray(side).applyQuaternion(frame), Q()).multiply(arm.bind);
    arm.hand.quaternion.copy(arm.hand.parent!.getWorldQuaternion(Q()).invert().multiply(world));
    arm.hand.updateWorldMatrix(false, true);
  }
}

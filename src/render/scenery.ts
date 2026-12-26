// Sky, terrain, water and the lobby backdrop.
import * as THREE from 'three';
import { height, PLACES } from '../game/map';
import { surface, textured } from './textures';
import { mat, rbox } from './models';
import { models } from './models_data';

export function buildSky(sun: THREE.Vector3, top = '#3f78c0', horizon = '#c4d7e2', glow = '#fff1cf') {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: sun }, top: { value: new THREE.Color(top) }, horizon: { value: new THREE.Color(horizon) }, glow: { value: new THREE.Color(glow) } },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 sun, top, horizon, glow; varying vec3 d;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 v = normalize(d); float up = max(v.y, 0.0), s = max(dot(v, sun), 0.0);
        vec3 c = mix(horizon, top, pow(up, 0.55));
        vec2 p = v.xz / (up + 0.12) * 1.6; float f = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { f += n(p) * a; p *= 2.13; a *= 0.5; }
        float cloud = smoothstep(0.48, 0.78, f) * smoothstep(0.0, 0.18, up);
        c = mix(c, mix(vec3(0.72, 0.76, 0.82), vec3(1.0), smoothstep(0.55, 0.9, f)), cloud * 0.85);
        c += glow * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.25);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  return sky;
}

/** Ground that blends grass, dry grass, dirt roads, beach sand and bare rock on slopes. */
export function buildTerrain(quality: number) {
  const seg = quality === 0 ? 160 : 240;
  const g = new THREE.PlaneGeometry(1100, 1100, seg, seg).rotateX(-Math.PI / 2);
  const pos = g.attributes.position, splat: number[] = [];
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const roadDist = (x: number, z: number) => Math.min(...PLACES.filter((p) => p.x || p.z).map((p) => {
    const t = clamp((x * p.x + z * p.z) / (p.x * p.x + p.z * p.z));
    return Math.hypot(x - p.x * t, z - p.z * t);
  }));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i), y = height(x, z);
    pos.setY(i, y);
    const sand = clamp((1.8 - y) * 1.2);
    const yard = Math.max(0, ...PLACES.map((p) => clamp((p.r * 0.6 - Math.hypot(x - p.x, z - p.z)) / 20))) * (0.35 + 0.3 * Math.sin(x * 0.21) * Math.sin(z * 0.17));
    const dirt = clamp(Math.max((6 - roadDist(x, z)) / 3, yard)) * (1 - sand);
    const dry = clamp(0.5 + Math.sin(x * 0.031 + Math.sin(z * 0.02) * 2) * Math.cos(z * 0.027) * 0.9) * (1 - sand) * (1 - dirt);
    const slope = Math.hypot(height(x + 2, z) - y, height(x, z + 2) - y) / 2;
    splat.push(dry, dirt, sand, clamp((slope - 0.22) * 5) * (1 - sand));
  }
  g.setAttribute('splat', new THREE.Float32BufferAttribute(splat, 4));
  g.computeVertexNormals();
  const grass = surface('grass'), normal = grass.normalMap.clone();
  normal.repeat.set(330, 330);
  normal.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ normalMap: normal, roughness: 0.96 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { tGrass: { value: grass.map }, tDry: { value: surface('dry').map }, tDirt: { value: surface('dirt').map }, tSand: { value: surface('sand').map }, tRock: { value: surface('rock').map } });
    shader.vertexShader = 'attribute vec4 splat; varying vec4 vSplat; varying vec2 vGround;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSplat = splat; vGround = position.xz;');
    shader.fragmentShader = 'uniform sampler2D tGrass, tDry, tDirt, tSand, tRock; varying vec4 vSplat; varying vec2 vGround;\n' + shader.fragmentShader.replace('#include <map_fragment>', `
      vec2 uv = vGround / 3.3;
      vec3 ground = texture2D(tGrass, uv).rgb;
      ground = mix(ground, texture2D(tDry, uv * 0.9).rgb, vSplat.x);
      ground = mix(ground, texture2D(tDirt, uv).rgb, vSplat.y);
      ground = mix(ground, texture2D(tSand, uv).rgb, vSplat.z);
      ground = mix(ground, texture2D(tRock, uv * 0.6).rgb, vSplat.w);
      // A second, very large sample hides the repetition.
      ground *= 0.55 + texture2D(tRock, vGround / 97.0).r * 1.6;
      diffuseColor.rgb *= ground;`);
  };
  const land = new THREE.Mesh(g, material);
  land.receiveShadow = true;

  const ripple = surface('sand').normalMap.clone();
  ripple.repeat.set(220, 220);
  ripple.needsUpdate = true;
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#1d5f7a', roughness: 0.08, metalness: 0.4, normalMap: ripple, transparent: true, opacity: 0.88 }));
  sea.position.y = -0.8;
  sea.onBeforeRender = () => { const t = performance.now() / 1000; ripple.offset.set(t * 0.03, t * 0.017); };
  return [land, sea];
}

/** Dusk airfield with a waiting dropship: the backdrop behind the survivor in the lobby. */
export function lobbyScene(env: THREE.Texture) {
  const s = new THREE.Scene();
  s.environment = env;
  s.environmentIntensity = 0.35;
  s.fog = new THREE.Fog('#5b4a55', 14, 60);
  s.add(buildSky(new THREE.Vector3(-0.35, 0.09, 0.93).normalize(), '#141d3a', '#d9815a', '#ffb060'));
  const apron = textured('concrete', '#6f6e70').clone();
  apron.map = apron.map!.clone(); apron.normalMap = apron.normalMap!.clone();
  for (const t of [apron.map, apron.normalMap]) { t.repeat.set(40, 40); t.needsUpdate = true; }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160).rotateX(-Math.PI / 2), apron);
  ground.receiveShadow = true;
  s.add(ground);
  for (let z = -2; z < 30; z += 3) s.add(rbox(0.18, 0.005, 1.6, mat('#c9a227'), 2.4, 0.004, z, 0), rbox(0.18, 0.005, 1.6, mat('#c9a227'), -2.4, 0.004, z, 0));

  // Dropship, side on.
  const hull = textured('metal', '#66705c', 0.55), dark = mat('#14161a', 0.6, 0.35), ship = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(1.7, 9, 8, 24), hull);
  body.rotation.z = Math.PI / 2; body.position.y = 2.9;
  ship.add(body, rbox(2.6, 0.22, 13, hull, 0.4, 4.3, 0), rbox(1.4, 2.8, 0.18, hull, -5.6, 5, 0), rbox(1.3, 0.14, 5, hull, -5.7, 4.3, 0), rbox(1.5, 0.6, 2.4, dark, 4.9, 3.5, 0, 0.45));
  for (const z of [-4.2, -2.4, 2.4, 4.2]) {
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.38, 1.6, 18), dark);
    pod.rotation.z = Math.PI / 2; pod.position.set(1.2, 3.9, z);
    const blades = new THREE.Mesh(new THREE.BoxGeometry(0.04, 2.1, 0.14), dark);
    blades.position.set(2.05, 3.9, z); blades.rotation.x = z;
    ship.add(pod, blades);
  }
  for (const x of [-2, 2.6]) for (const z of [-1.2, 1.2]) {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.17, 10, 20), dark);
    wheel.position.set(x, 0.5, z);
    ship.add(wheel, rbox(0.14, 1.1, 0.14, dark, x, 1.05, z));
  }
  for (let x = -3; x <= 3; x += 1.2) ship.add(rbox(0.45, 0.35, 0.06, new THREE.MeshStandardMaterial({ color: '#000', emissive: '#ffc46b', emissiveIntensity: 1.4 }), x, 3.3, -1.68, 0.4));
  ship.position.set(3.5, 0, 13);
  ship.rotation.y = 0.28;
  s.add(ship);

  // Supply stacks and floodlights.
  for (const [x, z, a, c] of [[-6, 9, 0.5, '#8a4b32'], [-7.5, 12, 0.2, '#3d5c6e'], [-6.2, 9.2, 0.55, '#56704a']] as [number, number, number, string][]) {
    const box = rbox(3.2, 1.35, 1.4, textured('metal', c, 0.5), x, c === '#56704a' ? 2.05 : 0.68, z, 0.06);
    box.rotation.y = a;
    s.add(box);
  }
  for (const [x, z] of [[-2.6, 2.4], [-3.3, 3.1], [3.6, 4]]) s.add(rbox(0.8, 0.8, 0.8, textured('planks'), x, 0.4, z, 0.08));
  for (const x of [-9, 11]) {
    const lamp = rbox(0.9, 0.35, 0.2, new THREE.MeshStandardMaterial({ color: '#000', emissive: '#fff2d0', emissiveIntensity: 3 }), x, 6, 15);
    s.add(rbox(0.16, 6, 0.16, dark, x, 3, 15), lamp);
  }
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.09, 48), textured('metal', '#4a4f58', 0.8));
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.87, 0.014, 8, 64).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff9a3c' }));
  ring.position.y = 0.035;
  const key = new THREE.DirectionalLight('#ffe3c4', 2.4);
  key.position.set(2.5, 4, -4);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
  const rim = new THREE.DirectionalLight('#ff8a4a', 2.6);
  rim.position.set(-4, 2.5, 5);
  s.add(floor, ring, key, rim, new THREE.HemisphereLight('#8ea6d8', '#2a2024', 0.9));
  return s;
}

/** The orbital station from the Neon Arena prototype, under a field of stars. */
export function buildStation() {
  const root = new THREE.Group(), tx = models.stationTex;
  const lambert = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial({ emissive: 0x1c2636, ...o });
  const glow = (color: number, opacity: number, additive = true) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false, side: THREE.DoubleSide });
  const materials: Record<string, THREE.Material> = {
    shell: new THREE.MeshStandardMaterial({ map: tx.get('shell_c'), normalMap: tx.get('shell_n'), roughness: 0.65, metalness: 0.3, emissive: 0x243044 }),
    outside: lambert({ map: tx.get('out_c') }), windows: glow(0x7fb8ff, 0.14, false), rail: lambert({ map: tx.get('rail_c') }),
    column: lambert({ map: tx.get('col_c') }), doors: lambert({ color: 0x2a2f38 }), holoGround: lambert({ color: 0x2c3440 }), bot: lambert({ map: tx.get('bot_c') }),
    radar: glow(0x4fe8ff, 0.7), holoGreen: glow(0x35ff7a, 0.35), holo: glow(0x5ff0ff, 0.16), texts: glow(0xff3a2a, 0.9, false),
  };
  for (const [name, geometry] of models.station) {
    const mesh = new THREE.Mesh(geometry, materials[name]);
    mesh.receiveShadow = true;
    mesh.castShadow = name === 'column' || name === 'bot';
    if (name === 'radar' || name === 'holo' || name === 'holoGreen') mesh.onBeforeRender = () => { mesh.rotation.y = performance.now() / (name === 'holoGreen' ? -4000 : 2400); };
    root.add(mesh);
  }
  const stars = new Float32Array(2400 * 3);
  for (let i = 0; i < 2400; i++) {
    const a = i * 2.39996, y = 1 - (i / 2400) * 2, r = Math.sqrt(1 - y * y);
    stars.set([Math.cos(a) * r * 400, y * 400, Math.sin(a) * r * 400], i * 3);
  }
  const points = new THREE.BufferGeometry();
  points.setAttribute('position', new THREE.BufferAttribute(stars, 3));
  const planet = new THREE.Mesh(new THREE.SphereGeometry(70, 32, 20), new THREE.MeshStandardMaterial({ color: 0x2f86d8, emissive: 0x0a2a50, roughness: 1, fog: false }));
  planet.position.set(-190, -40, -150);
  const lamp = new THREE.PointLight(0x4fe8ff, 40, 30, 1.6);
  lamp.position.set(0, 3, 0);
  root.add(new THREE.Points(points, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false })), planet, lamp);
  return root;
}

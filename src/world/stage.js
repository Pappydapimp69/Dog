// stage.js — renderer, camera, sky, light and weather.
//
// The story is told across specific hours (a rain night, a cold dawn, a
// cinnamon morning, a storm), so time of day is DIRECTED by the quest beat, not
// a free-running clock: each beat names a sky preset and the stage eases to it.
// Presets are tuned colour scripts (palette.js hues), not physical sun maths.

import * as THREE from "three";
import { P, mix } from "../art/palette.js";
import { glowDot, setMaxAnisotropy } from "../art/textures.js";

export const SKIES = {
  //            zenith     horizon    ground    sun col   sun I  sun elev azim  hemi I fog col   fog dens expo  lamps win  stars
  "rain-night": { zen: 0x0f1729, hor: 0x2e3a58, gnd: 0x10131b, sun: 0x9db2ea, sunI: 0.5, elev: 40, az: 210, hemiI: 0.8, fog: 0x1f283a, fogD: 0.016, expo: 1.4, lamps: 1, win: 0.75, stars: 0, rain: 1, wet: 1 },
  "night":      { zen: 0x0a1020, hor: 0x2b3656, gnd: 0x0d1018, sun: 0x9fb6ff, sunI: 0.55, elev: 45, az: 200, hemiI: 0.75, fog: 0x1a2236, fogD: 0.010, expo: 1.1, lamps: 1, win: 0.8, stars: 1, rain: 0, wet: 0.3 },
  "storm":      { zen: 0x0a0e17, hor: 0x202838, gnd: 0x090b10, sun: 0x8797c0, sunI: 0.35, elev: 50, az: 230, hemiI: 0.7, fog: 0x171d2a, fogD: 0.026, expo: 1.4, lamps: 1, win: 0.6, stars: 0, rain: 2, wet: 1, lightning: 1 },
  "predawn":    { zen: 0x1a2240, hor: 0x6a5a7a, gnd: 0x161822, sun: 0xc0a0c8, sunI: 0.5, elev: 6, az: 95, hemiI: 0.6, fog: 0x4a4660, fogD: 0.012, expo: 1.1, lamps: 0.8, win: 0.5, stars: 0.4, rain: 0, wet: 0.7 },
  "dawn":       { zen: 0x4d6fa8, hor: 0xffb98a, gnd: 0x3a3430, sun: 0xffb06a, sunI: 1.6, elev: 9, az: 100, hemiI: 0.75, fog: 0xd8a98e, fogD: 0.008, expo: 1.0, lamps: 0.2, win: 0.2, stars: 0, rain: 0, wet: 0.4 },
  "morning":    { zen: 0x5d8fd0, hor: 0xcfe0ee, gnd: 0x4b4a44, sun: 0xffe2b8, sunI: 2.4, elev: 28, az: 120, hemiI: 0.9, fog: 0xc6d6e2, fogD: 0.005, expo: 1.0, lamps: 0, win: 0, stars: 0, rain: 0, wet: 0 },
  "noon":       { zen: 0x4f86d4, hor: 0xd8e6ef, gnd: 0x4e4d46, sun: 0xfff3dc, sunI: 2.8, elev: 62, az: 170, hemiI: 1.0, fog: 0xd2e0ea, fogD: 0.004, expo: 1.0, lamps: 0, win: 0, stars: 0, rain: 0, wet: 0 },
  "overcast":   { zen: 0x7d8796, hor: 0xb4bcc6, gnd: 0x4a4a4a, sun: 0xdfe4ec, sunI: 1.0, elev: 50, az: 160, hemiI: 1.15, fog: 0xa4adb8, fogD: 0.010, expo: 1.05, lamps: 0, win: 0.1, stars: 0, rain: 0.35, wet: 0.8 },
  "dusk":       { zen: 0x2c3a72, hor: 0xff9a66, gnd: 0x2a2228, sun: 0xff8a50, sunI: 1.5, elev: 7, az: 285, hemiI: 0.65, fog: 0xb77e78, fogD: 0.009, expo: 1.05, lamps: 0.7, win: 0.6, stars: 0.1, rain: 0, wet: 0 },
  "sunday":     { zen: 0x5a93dc, hor: 0xe8eef0, gnd: 0x4e4d46, sun: 0xfff0d0, sunI: 2.6, elev: 38, az: 140, hemiI: 1.0, fog: 0xdbe6ee, fogD: 0.0035, expo: 1.02, lamps: 0, win: 0, stars: 0, rain: 0, wet: 0.1 },
};

const KEYS_COLOR = ["zen", "hor", "gnd", "sun", "fog"];
const KEYS_NUM = ["sunI", "elev", "az", "hemiI", "fogD", "expo", "lamps", "win", "stars", "rain", "wet", "lightning"];

function lerpSky(a, b, t) {
  const o = {};
  for (const k of KEYS_COLOR) o[k] = mix(a[k], b[k], t);
  for (const k of KEYS_NUM) o[k] = (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * t;
  return o;
}

const SKY_VERT = `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }`;
const SKY_FRAG = `
uniform vec3 zen; uniform vec3 hor; uniform vec3 gnd; uniform vec3 sunCol; uniform vec3 sunDir;
uniform float stars; uniform float time; uniform float cloud;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float n3(vec3 x){ vec3 i=floor(x); vec3 f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(hor, zen, pow(clamp(h,0.0,1.0), 0.55)) : mix(hor, gnd, pow(clamp(-h*3.0,0.0,1.0),0.6));
  float sd = max(dot(d, sunDir), 0.0);
  col += sunCol * (pow(sd, 900.0) * 6.0 + pow(sd, 12.0) * 0.35 + pow(sd, 3.0) * 0.12) * step(-0.05, h);
  // drifting cloud band
  vec2 cp = d.xz / max(h + 0.15, 0.08) * 1.4 + vec2(time*0.01, time*0.004);
  float c = n3(vec3(cp,1.0))*0.55 + n3(vec3(cp*2.3,2.0))*0.3 + n3(vec3(cp*5.1,3.0))*0.15;
  c = smoothstep(0.52, 0.85, c) * smoothstep(0.0, 0.25, h) * cloud;
  vec3 cloudCol = mix(hor, vec3(1.0), 0.35) * (0.55 + 0.45 * pow(sd, 2.0)) + sunCol * pow(sd, 6.0) * 0.4;
  col = mix(col, cloudCol, c * 0.75);
  if (stars > 0.0 && h > 0.0) {
    vec3 sp = floor(d * 380.0);
    float s = step(0.9975, hash(sp)) * (0.6 + 0.4 * sin(time * 2.0 + hash(sp + 7.0) * 40.0));
    col += vec3(s) * stars * smoothstep(0.0, 0.3, h) * (1.0 - c);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function createStage(canvasParent = document.body) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  canvasParent.appendChild(renderer.domElement);
  setMaxAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 900);
  camera.position.set(0, 4, 8);

  // sky dome
  const skyU = {
    zen: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, gnd: { value: new THREE.Color() },
    sunCol: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) },
    stars: { value: 0 }, time: { value: 0 }, cloud: { value: 1 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24),
    new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, toneMapped: false }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);

  scene.fog = new THREE.FogExp2(0x000000, 0.01);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const SC = 38;
  Object.assign(sun.shadow.camera, { left: -SC, right: SC, top: SC, bottom: -SC, near: 1, far: 220 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  // a cool rim/fill from the opposite side so shadowed faces still read
  const fill = new THREE.DirectionalLight(0x9fb4ff, 0.25);
  scene.add(fill, fill.target);
  // a soft warm 'key' that rides with the focus so the hero reads at night (stronger in the dark)
  const hero = new THREE.PointLight(0xffe0c0, 0, 7, 1.6);
  scene.add(hero);

  // ---- rain: streaks in a box that follows the camera
  const RAIN_N = 5000, RB = 40, RH = 26;
  const rainGeo = new THREE.BufferGeometry();
  const rp = new Float32Array(RAIN_N * 6);
  const rseed = []; for (let i = 0; i < RAIN_N; i++) rseed.push([Math.random() * RB * 2 - RB, Math.random() * RH, Math.random() * RB * 2 - RB, 0.85 + Math.random() * 0.3]);
  rainGeo.setAttribute("position", new THREE.BufferAttribute(rp, 3));
  const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xaabbd8, transparent: true, opacity: 0.35, depthWrite: false }));
  rain.frustumCulled = false; scene.add(rain);

  // ---- splashes: little rings on the ground near the camera
  const SPL = 90;
  const splash = new THREE.InstancedMesh(new THREE.RingGeometry(0.06, 0.085, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xc8d6ee, transparent: true, opacity: 0.45, depthWrite: false }), SPL);
  splash.frustumCulled = false; scene.add(splash);
  const splashT = new Float32Array(SPL).map(() => Math.random());
  const splashP = []; for (let i = 0; i < SPL; i++) splashP.push([0, 0]);

  // registered lights and windows that follow the clock
  const lamps = [];     // { light?, glow: material }
  const windows = [];   // emissive materials
  const wetMats = [];   // [material, dryRoughness]

  let cur = { ...SKIES.noon }, from = cur, to = SKIES.noon, tBlend = 1, blendDur = 1, toName = "noon";
  let lightning = 0, nextBolt = 4;
  const dummy = new THREE.Object3D();
  const sunDir = new THREE.Vector3();

  function apply(s) {
    skyU.zen.value.setHex(s.zen); skyU.hor.value.setHex(s.hor); skyU.gnd.value.setHex(s.gnd);
    skyU.sunCol.value.setHex(s.sun);
    const el = THREE.MathUtils.degToRad(s.elev), az = THREE.MathUtils.degToRad(s.az);
    sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    skyU.sunDir.value.copy(sunDir);
    skyU.stars.value = s.stars;
    skyU.cloud.value = 0.55 + Math.min(1, s.rain) * 0.45;
    scene.fog.color.setHex(s.fog); scene.fog.density = s.fogD;
    hemi.color.setHex(mix(s.zen, 0xffffff, 0.35)); hemi.groundColor.setHex(mix(s.gnd, 0x3a3020, 0.4)); hemi.intensity = s.hemiI;
    sun.color.setHex(s.sun); sun.intensity = s.sunI;
    fill.intensity = 0.15 + s.hemiI * 0.15;
    renderer.toneMappingExposure = s.expo;
    for (const l of lamps) {
      if (l.light) l.light.intensity = l.base * s.lamps;
      if (l.glow) l.glow.color.setHex(mix(0x30302c, l.col, Math.min(1, s.lamps * 1.2)));
    }
    for (const w of windows) w.emissiveIntensity = (w.userData.base ?? 1.6) * s.win;
    for (const [m, dry] of wetMats) m.roughness = dry + (0.18 - dry) * Math.min(1, s.wet);
    rain.visible = s.rain > 0.02; splash.visible = s.rain > 0.02;
    rain.material.opacity = Math.min(0.55, 0.22 * s.rain + 0.1);
  }

  const api = {
    renderer, scene, camera, sun, hemi,
    get sky() { return toName; },
    get state() { return cur; },
    /** Ease to a named sky over `seconds`. */
    setSky(name, seconds = 3) {
      const target = SKIES[name];
      if (!target || name === toName) return;
      from = { ...cur }; to = target; toName = name; tBlend = 0; blendDur = Math.max(0.001, seconds);
      if (seconds <= 0) { tBlend = 1; cur = { ...to }; apply(cur); }
    },
    rainAmount: () => cur.rain,
    wetness: () => cur.wet,
    isDark: () => cur.lamps > 0.5,
    addLamp(entry) { lamps.push(entry); },
    addWindow(m) { if (!windows.includes(m)) windows.push(m); },
    addWet(m) { if (!wetMats.some(([x]) => x === m)) wetMats.push([m, m.roughness]); },
    /** Follow the focus point with the shadow frustum and the weather volume. */
    update(dt, focus, time) {
      if (tBlend < 1) { tBlend = Math.min(1, tBlend + dt / blendDur); const e = tBlend * tBlend * (3 - 2 * tBlend); cur = lerpSky(from, to, e); apply(cur); }
      skyU.time.value = time;
      sky.position.copy(camera.position);
      // shadow frustum centred on the focus, snapped to texels to stop swimming
      const snap = (SC * 2) / sun.shadow.mapSize.x;
      const fx = Math.round(focus.x / snap) * snap, fz = Math.round(focus.z / snap) * snap;
      sun.target.position.set(fx, 0, fz);
      sun.position.set(fx + sunDir.x * 120, Math.max(8, sunDir.y * 120), fz + sunDir.z * 120);
      fill.target.position.set(fx, 0, fz);
      hero.position.set(camera.position.x * 0.35 + focus.x * 0.65, (focus.y || 0) + 1.8, camera.position.z * 0.35 + focus.z * 0.65);
      hero.intensity = 2.2 * Math.max(0, 1 - cur.sunI / 1.4);
      fill.position.set(fx - sunDir.x * 60, 40, fz - sunDir.z * 60);

      // rain
      if (rain.visible) {
        const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
        const fall = 26 * dt, slant = 0.08 + 0.06 * cur.rain;
        const len = 0.7 + 0.25 * cur.rain;
        const n = Math.floor(RAIN_N * Math.min(1, 0.45 + cur.rain * 0.3));
        rainGeo.setDrawRange(0, n * 2);
        for (let i = 0; i < n; i++) {
          const s = rseed[i];
          s[1] -= fall * s[3];
          if (s[1] < 0) s[1] += RH;
          let x = ((s[0] - cx) % (RB * 2) + RB * 3) % (RB * 2) - RB + cx;
          let z = ((s[2] - cz) % (RB * 2) + RB * 3) % (RB * 2) - RB + cz;
          const y = s[1] + Math.max(0, cy - RH * 0.5);
          rp[i * 6] = x; rp[i * 6 + 1] = y; rp[i * 6 + 2] = z;
          rp[i * 6 + 3] = x + slant * len; rp[i * 6 + 4] = y - len; rp[i * 6 + 5] = z + slant * 0.5 * len;
        }
        rainGeo.attributes.position.needsUpdate = true;
        for (let i = 0; i < SPL; i++) {
          splashT[i] += dt * (2.2 + cur.rain);
          if (splashT[i] >= 1) { splashT[i] = 0; splashP[i][0] = focus.x + (Math.random() - 0.5) * 30; splashP[i][1] = focus.z + (Math.random() - 0.5) * 30; }
          const k = splashT[i];
          dummy.position.set(splashP[i][0], 0.03, splashP[i][1]);
          dummy.scale.setScalar(0.3 + k * 1.3);
          dummy.updateMatrix();
          splash.setMatrixAt(i, dummy.matrix);
        }
        splash.instanceMatrix.needsUpdate = true;
        splash.material.opacity = 0.22 * Math.min(1, cur.rain) * (1 - 0.5);
      }
      // lightning
      if ((cur.lightning || 0) > 0.5) {
        nextBolt -= dt;
        if (nextBolt <= 0) { lightning = 1; nextBolt = 5 + Math.random() * 9; api.onThunder && api.onThunder(); }
      }
      if (lightning > 0) {
        lightning = Math.max(0, lightning - dt * 3.2);
        const f = lightning > 0.6 || (lightning > 0.25 && lightning < 0.4) ? lightning : 0;
        hemi.intensity = cur.hemiI + f * 3; renderer.toneMappingExposure = cur.expo + f * 0.8;
      }
    },
    resize() {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    },
    render() { renderer.render(scene, camera); },
    glowSprite(color, size = 1, opacity = 1) {
      const sm = new THREE.SpriteMaterial({ map: glowDot(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      const s = new THREE.Sprite(sm); s.scale.setScalar(size); return s;
    },
  };
  apply(cur);
  window.addEventListener("resize", () => api.resize());
  return api;
}

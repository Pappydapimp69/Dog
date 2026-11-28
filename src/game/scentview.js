// scentview.js — how Biscuit sees smell.
//
// The field itself is core/scent.js's ScentField (deterministic deposit and
// per-node evaporation: rain erodes exposed nodes, shelter keeps them). This
// draws it: each node is a soft glowing mote hanging at nose height that
// drifts along the trail in the direction it was laid, so a trail reads as a
// ribbon flowing toward its end, not a scatter of dots. A sniff lights the
// field for a few seconds (LIT) and then it fades (FADE); holding the sniff
// button keeps it lit. While lit the world dims so the ribbons carry the frame.

import * as THREE from "three";
import { ScentField, SCENT } from "../core/scent.js";
import { glowDot } from "../art/textures.js";

export const SCENT_COLORS = {
  maya: [1.0, 0.66, 0.2], errol: [0.5, 0.72, 1.0], park: [0.5, 0.95, 0.55],
  dog: [0.55, 0.5, 0.45], food: [1.0, 0.42, 0.28], crowd: [0.62, 0.6, 0.66], warm: [1.0, 0.55, 0.3],
};

export function createScentView({ stage, getRain, shelterAt }) {
  // time constants retuned for a city-block trail: in open rain a fresh mote lasts ~50 s, under cover minutes
  const field = new ScentField({ maxNodesPerSource: 900, rhoExposed: 0.003, rhoSheltered: 0.0006, rhoRainBonus: 0.01, depositStep: 1.3, mergeRadius: 0.9, floor: 0.05 });
  const MAX = 6000;
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(MAX * 3), col = new Float32Array(MAX * 3), size = new Float32Array(MAX);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("size", new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: glowDot(64) }, scale: { value: 230 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC;
      uniform float scale;
      void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = min(size * scale / -mv.z, 44.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; varying vec3 vC;
      void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.a * 1.6, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false; points.renderOrder = 5;
  stage.scene.add(points);
  const veil = document.getElementById("scent-veil");

  let view = 0;          // 0..1
  let litT = 0, force = null;
  const sources = new Map();   // id -> { x, z, color } emitting points (food bins, vents)
  const order = new Map();     // id -> running index so motes flow along the trail
  let seq = 0;

  const api = {
    field, SCENT,
    LIT: 6, FADE: 2,
    get on() { return view > 0.5; },
    get amount() { return view; },
    /** Light the field for `secs` (a sniff), after which it fades over FADE seconds. */
    pulse(secs = api.LIT) { litT = Math.max(litT, secs); },
    get lit() { return litT > 0; },
    force(v) { force = v; },
    /** Lay scent for a source at a point (rain/shelter decide how long it lasts). */
    emit(id, x, z, o = {}) {
      const before = field.nodes.length;
      field.deposit(id, x, z, o.shelter ?? shelterAt(x, z), o.rain ?? getRain(), !!o.force);
      if (field.nodes.length > before) { const n = field.nodes[field.nodes.length - 1]; n.seq = seq++; n.y = o.y ?? 0.45; }
    },
    /** Lay a whole route at once (a trail someone walked earlier). */
    layRoute(id, pts, step = 1.4, o = {}) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / step));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          api.emit(id, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, { force: true, ...o });
        }
      }
      const e = pts[pts.length - 1]; api.emit(id, e.x, e.z, { force: true, ...o });
    },
    clear(id) { field.nodes = field.nodes.filter((n) => n.id !== id); delete field._lastDeposit[id]; },
    /** A point that puffs scent while view is on (bins, vents, a person). */
    source(key, x, z, color, strength = 1) { sources.set(key, { x, z, color, strength }); },
    dropSource(key) { sources.delete(key); },
    strengthAt: (x, z, r, id) => field.strengthAt(x, z, r, id),
    bearing: (x, z, r, id) => field.bearing(x, z, r, id),
    /** The trail node of `id` farthest along (newest seq) within r of (x,z). */
    leadNear(x, z, r, id) {
      let best = null;
      for (const n of field.nodes) {
        if (n.id !== id) continue;
        if ((n.x - x) ** 2 + (n.z - z) ** 2 > r * r) continue;
        if (!best || n.seq > best.seq) best = n;
      }
      return best;
    },
    update(dt, t) {
      field.update(dt);
      litT = Math.max(0, litT - dt);
      if (force != null) view += ((force ? 1 : 0) - view) * Math.min(1, dt * 5);
      else if (litT > 0) view = Math.min(1, view + dt * 3);          // comes up over a third of a second
      else view = Math.max(0, view - dt / api.FADE);                 // then fades out
      if (veil) { veil.classList.toggle("hidden", view < 0.05); veil.style.opacity = view * 0.8; }
      points.visible = view > 0.02;
      if (!points.visible) return;
      let i = 0;
      const nodes = field.nodes;
      for (let k = 0; k < nodes.length && i < MAX - 64; k++) {
        const n = nodes[k];
        if (n.id === "dog") continue;
        const c = SCENT_COLORS[n.id] || SCENT_COLORS.dog;
        let b = Math.min(1, n.tau / 1.0);
        if (b < 0.06) continue;
        const ph = (n.seq || k) * 0.55 - t * 3.2;
        const pulse = 0.55 + 0.45 * Math.max(0, Math.sin(ph));
        const j = i * 3;
        pos[j] = n.x + Math.sin(t * 0.7 + k) * 0.08; pos[j + 1] = (n.y ?? 0.45) + 0.12 * Math.sin(t * 1.3 + k * 0.7); pos[j + 2] = n.z + Math.cos(t * 0.6 + k) * 0.08;
        const a = b * view * pulse;
        col[j] = c[0] * a; col[j + 1] = c[1] * a; col[j + 2] = c[2] * a;
        size[i] = 0.3 + 0.4 * b;
        i++;
        // a fainter companion mote above for a ribbon with depth
        if (b > 0.3 && i < MAX - 64) {
          const j2 = i * 3;
          pos[j2] = n.x; pos[j2 + 1] = (n.y ?? 0.45) + 0.35 + 0.1 * Math.sin(t * 2 + k); pos[j2 + 2] = n.z;
          col[j2] = c[0] * a * 0.35; col[j2 + 1] = c[1] * a * 0.35; col[j2 + 2] = c[2] * a * 0.35;
          size[i] = 0.35; i++;
        }
      }
      // point sources rise as wisps
      for (const [key, s] of sources) {
        const c = SCENT_COLORS[s.color] || SCENT_COLORS.food;
        for (let w = 0; w < 10 && i < MAX; w++) {
          const ph = ((t * 0.5 + w / 10 + (key.length * 0.13)) % 1);
          const j = i * 3;
          pos[j] = s.x + Math.sin(ph * 9 + w) * 0.25 * (1 + ph); pos[j + 1] = 0.3 + ph * 2.4; pos[j + 2] = s.z + Math.cos(ph * 7 + w) * 0.25 * (1 + ph);
          const a = view * (1 - ph) * s.strength;
          col[j] = c[0] * a; col[j + 1] = c[1] * a; col[j + 2] = c[2] * a;
          size[i] = 0.6 + ph * 0.8; i++;
        }
      }
      geo.setDrawRange(0, i);
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; geo.attributes.size.needsUpdate = true;
    },
  };
  return api;
}

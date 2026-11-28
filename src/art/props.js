// props.js — street furniture, nature and small props, seen from a dog's height.
//
// Everything is authored as a readable hierarchy of turned (lathe), rounded,
// swept (tube) and extruded pieces, coloured per vertex from palette ramps so
// paint wears, rust chips and grime collects near the ground without textures,
// then baked to one mesh per material. Moving parts are kept as separate
// meshes (userData.keep) and exposed on userData with small animation helpers.
//
// Shared geometry helpers live at the top and are reused by vehicles.js.

import * as THREE from "three";
import { RoundedBoxGeometry } from "../../vendor/addons/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices } from "../../vendor/addons/BufferGeometryUtils.js";
import { SimplexNoise } from "../../vendor/addons/SimplexNoise.js";
import { mat, color, bake } from "./materials.js";
import { signTexture, glowDot } from "./textures.js";
import { P, rng, vary, mix, css } from "./palette.js";

// ===================================================================== helpers

export const TAU = Math.PI * 2;
export const clamp01 = (v) => Math.max(0, Math.min(1, v));
export const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
const _sn = new SimplexNoise({ random: rng(9137) });
/** Simplex noise, -1..1. */
export const n3 = (x, y, z) => _sn.noise3d(x, y, z);
let _uid = 0;
/** A unique id, for materials that must not be shared between instances (mat() caches by options). */
export const uid = () => ++_uid;

/** Lathe from [[r, y], ...] (bottom to top). */
export function lathe(profile, segs = 32) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), segs);
}
/** Rounded box, centred. */
export function rbox(w, h, d, r = 0.02, s = 2) {
  const rr = Math.max(1e-4, Math.min(r, Math.min(w, h, d) / 2 - 1e-4));
  return new RoundedBoxGeometry(w, h, d, s, rr);
}
export const cyl = (rt, rb, h, s = 24, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
export const ball = (r, w = 24, h = 16) => new THREE.SphereGeometry(r, w, h);
export function curve(pts, closed = false) {
  return new THREE.CatmullRomCurve3(pts.map((p) => (p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]))), closed, "catmullrom", 0.5);
}
/**
 * Tube along points (or a Curve). `taper`: end radius factor, or fn(t) -> factor.
 * `seg` defaults from the curve length.
 */
export function tube(pts, r, { seg, rad = 8, closed = false, taper = null, perM = 24 } = {}) {
  const c = Array.isArray(pts) ? curve(pts, closed) : pts;
  const n = seg ?? Math.max(6, Math.round(c.getLength() * perM));
  const g = new THREE.TubeGeometry(c, n, r, rad, closed);
  if (taper != null) {
    const pos = g.attributes.position, p = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      c.getPointAt(Math.min(1, i / n), p);
      const k = typeof taper === "function" ? taper(i / n) : 1 + (taper - 1) * (i / n);
      for (let j = 0; j <= rad; j++) {
        const idx = i * (rad + 1) + j;
        pos.setXYZ(idx, p.x + (pos.getX(idx) - p.x) * k, p.y + (pos.getY(idx) - p.y) * k, p.z + (pos.getZ(idx) - p.z) * k);
      }
    }
  }
  return g;
}
/** Points along a rounded rectangle in the XY plane (for frames). */
export function roundRectPts(x0, y0, x1, y1, r, n = 4, z = 0) {
  const out = [];
  const cs = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  for (const [cx, cy, a0] of cs) for (let i = 0; i <= n; i++) { const a = a0 + (i / n) * Math.PI / 2; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]); }
  return out;
}
/** Parabolic sag between two points (a cable). */
export function catenary(a, b, sag, n = 20) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t) - sag * 4 * t * (1 - t), lerp(a[2], b[2], t)]);
  }
  return pts;
}
/** Transform a geometry in place: scale, Euler rotation, translation. */
export function T(g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1) {
  if (s !== 1) { if (Array.isArray(s)) g.scale(s[0], s[1], s[2]); else g.scale(s, s, s); }
  if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  g.translate(x, y, z);
  return g;
}
/** Add a mesh of `geo` to `parent` (geometry is usually already placed with T). */
export function put(parent, geo, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = o.receiveShadow = true;
  parent.add(o);
  return o;
}
/** Merge geometries with mismatched attribute sets (keeps position/normal/uv/color). */
export function mergeAll(list, groups = false) {
  const anyColor = list.some((g) => g.attributes.color);
  const norm = list.map((g0) => {
    let g = g0.index ? g0.toNonIndexed() : g0.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (anyColor && !g.attributes.color) g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
    for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv", "color"].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
    return g;
  });
  return mergeGeometries(norm, groups);
}
/** Weld vertices and recompute smooth normals (for extrusions). */
export function smooth(g, tol = 1e-4) {
  g.deleteAttribute("normal"); g.deleteAttribute("uv");
  const m = mergeVertices(g, tol);
  m.computeVertexNormals();
  return m;
}
/**
 * A THREE.Shape from corner nodes [x, y, cornerRadius] and arc nodes
 * { arc: [cx, cy, r, a0, a1, clockwise] } (arcs are kept exact, corners rounded).
 */
export function shapeFrom(nodes) {
  const s = new THREE.Shape(), N = nodes.length;
  const at = (n, end) => n.arc ? [n.arc[0] + n.arc[2] * Math.cos(n.arc[end ? 4 : 3]), n.arc[1] + n.arc[2] * Math.sin(n.arc[end ? 4 : 3])] : [n[0], n[1]];
  let first = true;
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (n.arc) {
      const [x, y] = at(n, false);
      if (first) { s.moveTo(x, y); first = false; }
      s.absarc(n.arc[0], n.arc[1], n.arc[2], n.arc[3], n.arc[4], !!n.arc[5]);
      continue;
    }
    const r = n[2] || 0;
    if (r <= 0) { if (first) { s.moveTo(n[0], n[1]); first = false; } else s.lineTo(n[0], n[1]); continue; }
    const pv = at(nodes[(i - 1 + N) % N], true), nx = at(nodes[(i + 1) % N], false);
    const ax = pv[0] - n[0], ay = pv[1] - n[1], la = Math.hypot(ax, ay) || 1;
    const bx = nx[0] - n[0], by = nx[1] - n[1], lb = Math.hypot(bx, by) || 1;
    const rr = Math.min(r, la * 0.48, lb * 0.48);
    const p1x = n[0] + (ax / la) * rr, p1y = n[1] + (ay / la) * rr;
    if (first) { s.moveTo(p1x, p1y); first = false; } else s.lineTo(p1x, p1y);
    s.quadraticCurveTo(n[0], n[1], n[0] + (bx / lb) * rr, n[1] + (by / lb) * rr);
  }
  s.closePath();
  return s;
}
/** Extrude a shape (nodes in XY) along Z, centred, bevelled and welded smooth. */
export function extrude(nodes, depth, o = {}) {
  const b = o.bevel ?? 0.03;
  const d = Math.max(0.001, depth - 2 * b);
  const shape = Array.isArray(nodes) ? shapeFrom(nodes) : nodes;
  let g = new THREE.ExtrudeGeometry(shape, {
    depth: d, steps: o.steps ?? 1, curveSegments: o.curveSeg ?? 10,
    bevelEnabled: b > 0, bevelThickness: b, bevelSize: o.bevelSize ?? b, bevelSegments: o.bevelSeg ?? 3,
  });
  g.translate(0, 0, -d / 2);
  if (b > 0 && o.smooth !== false) g = smooth(g);
  return g;
}
/** Extrude a side profile drawn in (z, y) across the X axis (width), centred. */
export function extrudeSide(nodes, width, o = {}) {
  return extrude(nodes, width, o).rotateY(-Math.PI / 2);
}

// ------------------------------------------------------------- vertex colour
const _c = new THREE.Color();
/** Interpolate a ramp at 0..1. */
export function rampAt(r, v) {
  const f = clamp01(v) * (r.length - 1), i = Math.min(r.length - 2, Math.floor(f));
  return mix(r[i], r[i + 1], f - i);
}
/** Write per-vertex colours from fn(x, y, z, nx, ny, nz) -> hex. */
export function paint(g, fn) {
  const p = g.attributes.position, n = g.attributes.normal;
  const a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const hex = typeof fn === "number" ? fn : fn(p.getX(i), p.getY(i), p.getZ(i), n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0);
    _c.setHex(hex);
    a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}
/**
 * Worn paint: a ramp of `base` varied by noise, lit a little on top, darkened
 * toward the ground (contact grime), with chips of `chip` where noise peaks.
 */
export function worn(base, o = {}) {
  const r = P.ramp(base, 9), cr = o.chip != null ? P.ramp(o.chip, 7) : null;
  const f = o.freq ?? 4, cf = o.chipFreq ?? 16, s = o.seed ?? 0, y0 = o.y0 ?? 0;
  return (x, y, z, nx, ny) => {
    let v = (o.mid ?? 0.55) + n3(x * f + s, y * f, z * f) * (o.vary ?? 0.1) + ny * (o.top ?? 0.05);
    v -= (o.ao ?? 0.22) * (1 - sstep(y0, y0 + (o.aoH ?? 0.25), y));
    if (o.streak) { const k = n3(x * 11 + s, y * 0.9, z * 11); if (k > 0.3) v -= o.streak * (k - 0.3); }
    if (cr) {
      const c = n3(x * cf + s + 31, y * cf, z * cf) * 0.75 + n3(x * cf * 2.7, y * cf * 2.7 + s, z * cf * 2.7) * 0.35;
      const low = o.chipLow ? (1 - sstep(y0, y0 + 0.4, y)) * o.chipLow : 0;
      if (c + low > (o.chipAt ?? 0.62)) return rampAt(cr, 0.3 + n3(x * 40, y * 40, z * 40) * 0.2 + (c - 0.6) * 0.4);
    }
    return rampAt(r, v);
  };
}
/** Shorthand: paint a geometry worn `base`. */
export const wornG = (g, base, o) => paint(g, worn(base, o));

// shared materials (cached in materials.js by options)
export const M = {
  paint: () => mat("vcolor", { roughness: 0.48, metalness: 0.22 }),
  satin: () => mat("vcolor", { roughness: 0.62, metalness: 0.05 }),
  matte: () => mat("vcolor", { roughness: 0.9 }),
  metal: () => mat("vcolor", { roughness: 0.42, metalness: 0.3 }),
  gloss: () => mat("vcolor", { roughness: 0.2, metalness: 0.1 }),
};

// ------------------------------------------------------------- canvas assets
const _cache = new Map();
const once = (key, fn) => { if (!_cache.has(key)) _cache.set(key, fn()); return _cache.get(key); };
function cnv(w, h = w) { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")]; }
function ctex(c, { srgb = true, wrap = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const rgba = (hex, a) => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;

/** A sign/plate material from textures.signTexture (or a canvas texture). */
export function signMat(text, opts = {}, extra = {}) {
  return once("sign:" + text + JSON.stringify(opts) + JSON.stringify(extra), () =>
    new THREE.MeshStandardMaterial({ map: signTexture(text, opts), roughness: 0.55, ...extra }));
}
function texMat(key, texFn, extra = {}) {
  return once("tm:" + key, () => new THREE.MeshStandardMaterial({ map: texFn(), roughness: 0.6, ...extra }));
}

/**
 * Chain-link fabric: diamond wire on transparent canvas, with hand-made mip
 * levels so the mesh fades to a haze at distance (alpha-to-coverage) instead
 * of vanishing or turning solid. Alpha-tested so shadows are real wire.
 */
function chainTex() {
  return once("chainTex", () => {
    const r = P.ramp("galvanized", 7), levels = [];
    for (let s = 256; s >= 1; s >>= 1) {
      const [c, x] = cnv(s);
      if (s >= 16) {
        const k = s / 256, n = 4, step = s / n;
        const lines = (w, col) => {
          x.strokeStyle = col; x.lineWidth = w; x.lineCap = "round"; x.beginPath();
          for (let i = -n; i <= 2 * n; i++) { x.moveTo(i * step, 0); x.lineTo(i * step + s, s); x.moveTo(i * step, 0); x.lineTo(i * step - s, s); }
          x.stroke();
        };
        lines(Math.max(1.2, 6.5 * k), css(r[2]));
        lines(Math.max(0.8, 4 * k), css(r[4]));
        lines(Math.max(0.4, 1.6 * k), css(r[6]));
      } else { x.fillStyle = rgba(r[4], 0.3); x.fillRect(0, 0, s, s); }
      levels.push(c);
    }
    const t = new THREE.Texture(levels[0]);
    t.mipmaps = levels; t.generateMipmaps = false;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  });
}
/** Chain-link material; world tile 0.26 m (4 diamonds). */
export function chainMat(rusty = false) {
  return once("chainMat" + rusty, () => {
    const m = new THREE.MeshStandardMaterial({ map: chainTex(), alphaTest: 0.3, alphaToCoverage: true,
      roughness: 0.5, metalness: 0.25, color: rusty ? mix(P.flour, P.rust, 0.45) : P.flour });
    m.userData.tile = 0.26;
    return m;
  });
}
function poolTex() {
  return once("poolTex", () => {
    const S = 128, [c, x] = cnv(S);
    const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    [[0, 1], [0.2, 0.82], [0.45, 0.45], [0.7, 0.16], [1, 0]].forEach(([o, a]) => g.addColorStop(o, `rgba(255,255,255,${a})`));
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    return ctex(c, { wrap: false });
  });
}
/** Additive ground pool of light; brightness = material.opacity (0 by day). */
function lightPool(col, radius) {
  const m = once("pool" + col, () => new THREE.MeshBasicMaterial({ map: poolTex(), color: col, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
  const pool = new THREE.Mesh(new THREE.CircleGeometry(radius, 48).rotateX(-Math.PI / 2), m);
  pool.position.y = 0.012; pool.renderOrder = 2; pool.userData.base = 0.55; pool.userData.keep = true;
  pool.name = "lightPool";
  return pool;
}
function haloSprite(col, size) {
  const m = new THREE.SpriteMaterial({ map: glowDot(), color: col, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const s = new THREE.Sprite(m); s.scale.setScalar(size);
  return s;
}
function leafTex() {
  return once("leafTex", () => {
    const S = 256, [c, x] = cnv(S), r = rng(77);
    for (let i = 0; i < 26; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * 62;
      const cx = S / 2 + Math.cos(a) * d, cy = S / 2 + Math.sin(a) * d;
      const len = 44 + r() * 28, wid = len * (0.36 + r() * 0.12), ang = a + (r() - 0.5) * 1.2;
      x.save(); x.translate(cx, cy); x.rotate(ang);
      const g0 = 170 + ((r() * 70) | 0);
      const gr = x.createLinearGradient(-len / 2, 0, len / 2, 0);
      gr.addColorStop(0, `rgb(${g0 - 40},${g0 - 40},${g0 - 40})`); gr.addColorStop(1, `rgb(${g0},${g0},${g0})`);
      x.fillStyle = gr;
      x.beginPath(); x.moveTo(-len / 2, 0);
      x.bezierCurveTo(-len * 0.2, -wid, len * 0.25, -wid * 0.75, len / 2, 0);
      x.bezierCurveTo(len * 0.25, wid * 0.75, -len * 0.2, wid, -len / 2, 0); x.fill();
      x.strokeStyle = "rgba(70,70,70,0.45)"; x.lineWidth = 1.4;
      x.beginPath(); x.moveTo(-len / 2, 0); x.lineTo(len * 0.42, 0); x.stroke();
      x.restore();
    }
    return ctex(c, { wrap: false });
  });
}
/** Opaque, tileable mass of overlapping leaves for the crown's inner volume. */
function leafMassMat() {
  return once("leafMass", () => {
    const S = 256, [c, x] = cnv(S), r = rng(91);
    x.fillStyle = "rgb(70,70,70)"; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 260; i++) {
      const cx = r() * S, cy = r() * S, len = 26 + r() * 22, wid = len * (0.38 + r() * 0.12), ang = r() * TAU;
      const g0 = 110 + ((r() * 130) | 0);
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        if (Math.abs(cx + ox - S / 2) > S / 2 + len || Math.abs(cy + oy - S / 2) > S / 2 + len) continue;
        x.save(); x.translate(cx + ox, cy + oy); x.rotate(ang);
        x.fillStyle = `rgb(${g0},${g0},${g0})`;
        x.beginPath(); x.moveTo(-len / 2, 0);
        x.bezierCurveTo(-len * 0.2, -wid, len * 0.25, -wid * 0.75, len / 2, 0);
        x.bezierCurveTo(len * 0.25, wid * 0.75, -len * 0.2, wid, -len / 2, 0); x.fill();
        x.strokeStyle = `rgba(40,40,40,0.35)`; x.lineWidth = 1; x.stroke();
        x.restore();
      }
    }
    const m = new THREE.MeshStandardMaterial({ map: ctex(c), vertexColors: true, roughness: 0.9 });
    m.userData.noShadow = true;
    return m;
  });
}
function leafMat() {
  return once("leafMat", () => new THREE.MeshStandardMaterial({ map: leafTex(), alphaTest: 0.4, alphaToCoverage: true, vertexColors: true, roughness: 0.8 }));
}
/** Painted steel with rust streaks running down from the rim and grime at the foot (tile 1.6 m). */
function dumpsterMat(base) {
  return once("dumpster" + base, () => {
    const S = 256, [c, x] = cnv(S), r = P.ramp(base, 9), ru = P.ramp("rust", 7);
    const img = x.createImageData(S, S), d = img.data;
    for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
      const u = px / S, v = py / S;
      let col = rampAt(r, 0.5 + n3(u * 6, v * 6, 1) * 0.08 + n3(u * 30, v * 30, 2) * 0.03);
      const st = Math.max(0, n3(u * 22, 0.5, 3) * 0.9 + n3(u * 60, 0.5, 4) * 0.4 - 0.25);
      const top = 0.22, len = 0.18 + Math.max(0, n3(u * 9, 0.2, 5)) * 0.45;
      if (v > top && v < top + len && st > 0) {
        const k = st * (1 - (v - top) / len) * 1.6;
        col = mix(col, rampAt(ru, 0.35 + n3(u * 40, v * 20, 6) * 0.2), clamp01(k));
      }
      if (v < top + 0.03 && v > top - 0.06) col = mix(col, ru[2], clamp01(0.35 + n3(u * 40, v * 40, 7) * 0.5));
      if (v > 0.8) col = mix(col, r[1], (v - 0.8) / 0.2 * 0.6);
      const sc = n3(u * 14, v * 14, 8) + n3(u * 70, v * 70, 9) * 0.4;
      if (sc > 0.95) col = mix(col, P.steel, 0.55);
      const i = (py * S + px) * 4;
      d[i] = (col >> 16) & 255; d[i + 1] = (col >> 8) & 255; d[i + 2] = col & 255; d[i + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const m = new THREE.MeshStandardMaterial({ map: ctex(c), roughness: 0.58, metalness: 0.08 });
    m.userData.tile = 1.6;
    return m;
  });
}
function newsTex() {
  return once("newsTex", () => {
    const [c, x] = cnv(256, 192);
    x.fillStyle = css(P.paperWhite); x.fillRect(0, 0, 256, 192);
    x.fillStyle = css(P.trimCharcoal); x.font = "bold 30px Georgia, serif"; x.textAlign = "center";
    x.fillText("The Daily Bark", 128, 34);
    x.fillRect(12, 42, 232, 2);
    x.fillStyle = css(P.ramp("trimCharcoal", 7)[4]); x.fillRect(14, 52, 110, 70);
    x.fillStyle = css(P.ramp("trimCharcoal", 7)[5]);
    const r = rng(5);
    for (let i = 0; i < 12; i++) x.fillRect(134, 54 + i * 8, 108 - r() * 20, 3);
    for (let i = 0; i < 7; i++) { x.fillRect(14, 130 + i * 8, 110 - r() * 18, 3); x.fillRect(134, 150 + (i % 5) * 8, 108 - r() * 24, 3); }
    x.font = "bold 16px Georgia, serif"; x.fillStyle = css(P.trimCharcoal); x.fillText("CITY PARK TO STAY", 190, 144);
    return ctex(c, { wrap: false });
  });
}
function forSaleTex() {
  return once("forSaleTex", () => {
    const [c, x] = cnv(512, 320);
    x.fillStyle = css(P.trimWhite); x.fillRect(0, 0, 512, 320);
    x.strokeStyle = css(P.coatRed); x.lineWidth = 14; x.strokeRect(14, 14, 484, 292);
    x.fillStyle = css(P.coatRed); x.fillRect(14, 14, 484, 74);
    x.fillStyle = css(P.trimWhite); x.font = "bold 50px Georgia, serif"; x.textAlign = "center"; x.textBaseline = "middle";
    x.fillText("PERALTA REALTY", 256, 54);
    x.fillStyle = css(P.coatRed); x.font = "bold 104px Georgia, serif"; x.fillText("FOR SALE", 256, 170);
    x.fillStyle = css(P.trimCharcoal); x.font = "bold 40px Helvetica, Arial, sans-serif"; x.fillText("555 - 0142", 256, 262);
    return ctex(c, { wrap: false });
  });
}
function adTex() {
  return once("adTex", () => {
    const [c, x] = cnv(256, 512);
    const g = x.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, css(P.coatTeal)); g.addColorStop(1, css(P.ramp("coatTeal", 7)[1]));
    x.fillStyle = g; x.fillRect(0, 0, 256, 512);
    x.fillStyle = css(P.questGold); x.beginPath(); x.arc(128, 200, 78, 0, TAU); x.fill();
    // a simple dog silhouette: head, ear, snout
    x.fillStyle = css(P.trimCharcoal);
    x.beginPath(); x.ellipse(128, 210, 40, 34, 0, 0, TAU); x.fill();
    x.beginPath(); x.ellipse(160, 222, 26, 16, 0.2, 0, TAU); x.fill();
    x.beginPath(); x.ellipse(100, 186, 14, 30, -0.4, 0, TAU); x.fill();
    x.fillStyle = css(P.trimWhite); x.textAlign = "center"; x.font = "bold 44px Georgia, serif";
    x.fillText("ADOPT", 128, 340); x.fillText("A FRIEND", 128, 390);
    x.font = "bold 18px Helvetica, Arial, sans-serif"; x.fillText("CITY ANIMAL SERVICES", 128, 452);
    return ctex(c, { wrap: false });
  });
}

/** Bolts: small hex heads around a ring (geometry list). */
function boltRing(out, n, r, y, size = 0.011, h = 0.016, a0 = 0) {
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * TAU;
    out.push(T(cyl(size, size, h, 6), Math.cos(a) * r, y + h / 2, Math.sin(a) * r, 0, -a, 0));
  }
}
/** A chain of torus links along a curve. */
function chainLinks(c, n, size = 0.0075, wire = 0.0019) {
  const out = [], X = new THREE.Vector3(1, 0, 0), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), p = new THREE.Vector3(), tn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    c.getPointAt(t, p); c.getTangentAt(t, tn);
    const g = new THREE.TorusGeometry(size, wire, 4, 8).scale(1.55, 1, 1);
    q.setFromUnitVectors(X, tn); q2.setFromAxisAngle(tn, (i % 2) * Math.PI / 2); q.premultiply(q2);
    g.applyQuaternion(q); g.translate(p.x, p.y, p.z);
    out.push(g);
  }
  return out;
}
function addLamp(root, entry) { (root.userData.lamps ||= []).push(entry); }

// ===================================================================== lamps

/**
 * Painted-iron street lamp. style "cobra": 6.2 m pole with a cobra-head arm
 * reaching 1.9 m toward +Z, sodium light. "globe": 3.7 m park lantern.
 * userData.lamps: [{ glow, base, col, pool, light? }, { glow: halo sprite material }].
 */
export function streetLamp({ style = "cobra", seed = 1, light = false } = {}) {
  const g = new THREE.Group(), parts = [];
  const cobra = style !== "globe";
  const H = cobra ? 6.2 : 3.7;
  const body = cobra ? P.ironBlack : P.ironGreen;
  const col = cobra ? P.sodium : P.windowWarm;
  const fn = worn(body, { chip: P.rust, chipAt: 0.7, chipFreq: 9, freq: 2, ao: 0.25, aoH: 0.6, seed, vary: 0.08, chipLow: 0.25 });
  // fluted base
  const base = lathe([[0, 0], [0.25, 0], [0.25, 0.05], [0.235, 0.065], [0.215, 0.07], [0.215, 0.12], [0.19, 0.15], [0.17, 0.2], [0.16, 0.24],
    [0.165, 0.27], [0.15, 0.3], [0.135, 0.32], [0.13, 0.36], [0.118, 0.92], [0.13, 0.95], [0.15, 0.97], [0.15, 1.02], [0.13, 1.04],
    [0.105, 1.08], [0.09, 1.14], [0.082, 1.2]], 72);
  {
    const p = base.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const w = sstep(0.36, 0.42, y) * (1 - sstep(0.86, 0.92, y));
      if (w <= 0) continue;
      const a = Math.atan2(z, x), k = 1 - 0.075 * w * Math.pow(0.5 - 0.5 * Math.cos(12 * a), 1.6);
      p.setXYZ(i, x * k, y, z * k);
    }
    base.computeVertexNormals();
  }
  parts.push(base);
  parts.push(lathe([[0.083, 1.15], [0.072, H * 0.55], [0.058, H - 0.12], [0.064, H - 0.08], [0.07, H - 0.02], [0.045, H + 0.04], [0, H + 0.06]], 24));
  parts.push(lathe([[0.07, 2.55], [0.085, 2.58], [0.085, 2.64], [0.07, 2.67]], 24)); // collar ring
  const halo = haloSprite(col, cobra ? 1.6 : 1.5);
  let headPos;
  if (cobra) {
    parts.push(tube([[0, H - 0.55, 0], [0, H - 0.05, 0.04], [0, H + 0.2, 0.38], [0, H + 0.3, 0.9], [0, H + 0.3, 1.5]], 0.05, { rad: 12, taper: 0.75 }));
    parts.push(tube([[0, H - 1.15, 0.05], [0, H - 0.62, 0.22], [0, H - 0.15, 0.52], [0, H + 0.2, 0.74], [0, H + 0.26, 0.64], [0, H + 0.14, 0.56], [0, H + 0.1, 0.64]], 0.018, { rad: 8 }));
    const head = lathe([[0, 0], [0.06, 0.01], [0.13, 0.06], [0.17, 0.16], [0.185, 0.32], [0.175, 0.5], [0.14, 0.64], [0.08, 0.72], [0, 0.75]], 32);
    T(head, 0, 0, 0, Math.PI / 2, 0, 0, 1).scale(0.92, 0.42, 1);
    head.translate(0, H + 0.3, 1.35);
    paint(head, worn(P.steel, { freq: 3, vary: 0.08, ao: 0, mid: 0.6, chip: P.steelDark, chipAt: 0.75, chipFreq: 12 }));
    put(g, head, M.paint());
    headPos = new THREE.Vector3(0, H + 0.2, 1.77);
    const lens = new THREE.SphereGeometry(1, 32, 8, 0, TAU, Math.PI / 2, Math.PI / 2).scale(0.135, 0.05, 0.25);
    lens.translate(0, H + 0.235, 1.75);
    put(g, lens, mat("glow", { color: col }));
    halo.position.set(0, H + 0.1, 1.77);
    // a photocell on top of the head
    parts.push(T(cyl(0.03, 0.035, 0.05, 12), 0, H + 0.4, 1.56));
  } else {
    parts.push(lathe([[0.06, H - 0.1], [0.1, H - 0.02], [0.13, H + 0.04], [0.13, H + 0.08], [0.1, H + 0.1], [0.115, H + 0.14], [0.115, H + 0.19], [0, H + 0.19]], 32));
    // four little scroll brackets under the capital
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
      const pts = [[0.07, H - 0.35], [0.1, H - 0.2], [0.14, H - 0.05], [0.13, H + 0.02], [0.105, H - 0.01], [0.115, H - 0.05]];
      parts.push(tube(pts.map(([r, y]) => [ca * r, y, sa * r]), 0.012, { rad: 6 }));
    }
    const cy = H + 0.46;
    parts.push(lathe([[0.1, H + 0.18], [0.12, H + 0.21], [0.12, H + 0.25], [0.09, H + 0.27]], 32)); // neck ring
    const shellM = mat("color", { color: P.porcelain, roughness: 0.3, emissive: P.windowWarm, emissiveIntensity: 0 });
    shellM.userData.base = 1.4;
    (g.userData.windows ||= []).push(shellM);
    put(g, T(ball(0.26, 40, 28), 0, cy, 0), shellM);
    parts.push(lathe([[0, H + 0.76], [0.07, H + 0.73], [0.105, H + 0.69], [0.09, H + 0.67], [0, H + 0.67]], 32));
    parts.push(T(cyl(0.006, 0.014, 0.12, 8), 0, H + 0.82, 0));
    parts.push(T(ball(0.018, 12, 8), 0, H + 0.89, 0));
    headPos = new THREE.Vector3(0, cy, 0);
    halo.position.copy(headPos);
  }
  for (const p of parts) paint(p, fn);
  put(g, mergeAll(parts), M.paint());
  const out = bake(g);
  const pool = lightPool(col, cobra ? 4.2 : 3.2);
  pool.position.set(headPos.x, 0.012, headPos.z);
  out.add(pool, halo);
  out.userData.pool = pool;
  const entry = { glow: mat("glow", { color: col }), base: 0, col, pool };
  if (light) {
    const L = new THREE.PointLight(col, 0, cobra ? 18 : 12, 2);
    L.position.copy(headPos).y -= 0.15; out.add(L);
    entry.light = L; entry.base = cobra ? 60 : 25;
  }
  // the halo follows the pool's brightness, so the game drives one number per lamp
  halo.material.opacity = 0;
  halo.onBeforeRender = () => { halo.material.opacity = Math.min(1, pool.material.opacity / pool.userData.base) * 0.85; };
  out.userData.halo = halo;
  addLamp(out, entry);
  out.userData.collider = { r: 0.26 };
  out.name = "streetLamp";
  return out;
}

/**
 * Mast-arm traffic signal. Arm reaches along +X; the 3-lens head faces +Z.
 * userData.lenses = { r, y, g } (emissive materials, unique per signal);
 * userData.setSignal("r"|"y"|"g"|null).
 */
export function trafficLight({ seed = 3, arm = 3.6, street = "PERALTA ST" } = {}) {
  const g = new THREE.Group(), parts = [];
  const fn = worn(P.steelDark, { chip: P.rust, chipAt: 0.72, freq: 2.5, ao: 0.3, aoH: 0.5, seed, chipLow: 0.2 });
  parts.push(lathe([[0, 0], [0.2, 0], [0.2, 0.06], [0.17, 0.09], [0.15, 0.2], [0.12, 0.25], [0.11, 0.3], [0.09, 5.6], [0.096, 5.62], [0.06, 5.68], [0, 5.7]], 28));
  parts.push(T(cyl(0.125, 0.125, 0.22, 24), 0, 5.25, 0));
  parts.push(tube([[0, 5.25, 0], [arm * 0.5, 5.37, 0], [arm, 5.42, 0]], 0.065, { rad: 14, taper: 0.7 }));
  parts.push(T(ball(0.046, 16, 10), arm, 5.42, 0));
  parts.push(tube([[0.05, 4.55, 0], [0.6, 4.95, 0], [1.35, 5.3, 0]], 0.028, { rad: 8 }));
  boltRing(parts, 6, 0.17, 0.06, 0.016, 0.03);
  // push button
  parts.push(T(rbox(0.1, 0.16, 0.08, 0.015), 0, 1.05, 0.11));
  for (const p of parts) paint(p, fn);
  put(g, mergeAll(parts), M.paint());
  // signal head
  const hx = arm - 0.4, hy = 4.55;
  const hp = [];
  hp.push(tube([[hx, 5.4, 0], [hx, 5.08, 0]], 0.025, { rad: 8 }), T(cyl(0.04, 0.04, 0.08, 12), hx, 5.08, 0));
  hp.push(T(rbox(0.36, 1.06, 0.26, 0.05, 3), hx, hy, 0.04));
  const yfn = worn(P.signalYellow, { freq: 5, vary: 0.1, ao: 0, chip: P.steelDark, chipAt: 0.78, chipFreq: 14, seed: seed + 3, streak: 0.4 });
  for (const p of hp) paint(p, yfn);
  put(g, mergeAll(hp), M.paint());
  const bp = [T(rbox(0.6, 1.3, 0.025, 0.02), hx, hy, -0.105)];
  const visors = [];
  const lenses = {};
  const keys = [["r", "lensRed", 0.34], ["y", "lensAmber", 0], ["g", "lensGreen", -0.34]];
  for (const [k, sw, dy] of keys) {
    const y = hy + dy;
    bp.push(T(new THREE.TorusGeometry(0.112, 0.014, 8, 28), hx, y, 0.175));
    visors.push(T(new THREE.CylinderGeometry(0.128, 0.128, 0.24, 28, 1, true, Math.PI * 0.36, Math.PI * 1.28), hx, y, 0.29, Math.PI / 2, 0, 0));
    lenses[k] = mat("color", { color: P.ramp(sw, 7)[1], roughness: 0.18, emissive: P[sw], emissiveIntensity: 0, uid: uid() });
    put(g, T(new THREE.SphereGeometry(0.1, 28, 10, 0, TAU, 0, 0.55).scale(1, 0.55, 1), hx, y, 0.17, Math.PI / 2, 0, 0), lenses[k]);
  }
  put(g, mergeAll(bp.map((x) => paint(x, worn(P.plasticBlack, { ao: 0, vary: 0.06 })))), M.satin());
  put(g, mergeAll(visors), color(P.plasticBlack, 0.6, { side: THREE.DoubleSide }));
  // yellow reflective border on the backplate
  const bord = [];
  for (const [w, h, x, y] of [[0.6, 0.04, 0, 0.63], [0.6, 0.04, 0, -0.63], [0.04, 1.3, 0.28, 0], [0.04, 1.3, -0.28, 0]]) bord.push(T(rbox(w, h, 0.006, 0.003), hx + x, hy + y, -0.09));
  put(g, mergeAll(bord), color(P.laneYellow, 0.35, { emissive: P.laneYellow, emissiveIntensity: 0.05 }));
  // street-name blade on the arm, both faces
  const sm = signMat(street, { bg: P.awningGreen, fg: P.trimWhite, w: 512, h: 128, font: "bold 74px Helvetica, Arial, sans-serif" });
  const sx = arm * 0.48;
  put(g, T(new THREE.PlaneGeometry(1.0, 0.25), sx, 5.12, 0.012), sm);
  put(g, T(new THREE.PlaneGeometry(1.0, 0.25), sx, 5.12, -0.012, 0, Math.PI, 0), sm);
  put(g, T(rbox(1.02, 0.27, 0.02, 0.008), sx, 5.12, 0), color(P.ramp("awningGreen", 7)[2], 0.5));
  put(g, mergeAll([T(cyl(0.012, 0.012, 0.12, 8), sx - 0.4, 5.28, 0), T(cyl(0.012, 0.012, 0.12, 8), sx + 0.4, 5.29, 0)]), color(P.steelDark, 0.5, { metalness: 0.5 }));
  const out = bake(g);
  out.userData.lenses = lenses;
  out.userData.setSignal = (which) => { for (const k of ["r", "y", "g"]) lenses[k].emissiveIntensity = k === which ? 2.6 : 0; };
  out.userData.setSignal("g");
  out.userData.collider = { r: 0.2 };
  out.name = "trafficLight";
  return out;
}

// ===================================================================== street furniture

/** Fire hydrant: turned barrel, bonnet, three capped nozzles on chains, bolts. Red or yellow by seed. */
export function hydrant({ seed = 1, paint: paintName } = {}) {
  const r = rng(seed);
  const yellow = paintName ? paintName === "yellow" : r() < 0.35;
  const bodyC = yellow ? P.hydrantYellow : P.hydrantRed;
  const capC = [bodyC, P.trimWhite, P.chrome, yellow ? P.hydrantRed : P.hydrantYellow][Math.floor(r() * 4)];
  const bonnetC = r() < 0.3 ? capC : bodyC;
  const bfn = worn(bodyC, { chip: P.rust, chipAt: 0.55, chipFreq: 24, freq: 7, vary: 0.14, ao: 0.3, aoH: 0.1, seed: seed * 7, chipLow: 0.3 });
  const tfn = worn(bonnetC, { chip: P.rust, chipAt: 0.6, chipFreq: 24, freq: 7, vary: 0.12, ao: 0, seed: seed * 7 + 1 });
  const cfn = worn(capC, { chip: P.steelDark, chipAt: 0.58, chipFreq: 30, freq: 9, vary: 0.12, ao: 0, seed: seed * 7 + 2 });
  const body = [], caps = [], chains = [];
  const prof = [[0, 0], [0.155, 0], [0.155, 0.03], [0.14, 0.042], [0.118, 0.047], [0.104, 0.062], [0.1, 0.08], [0.097, 0.2], [0.098, 0.3],
    [0.1, 0.46], [0.106, 0.475], [0.124, 0.485], [0.126, 0.52], [0.112, 0.53], [0.102, 0.54], [0.104, 0.552], [0.1, 0.58], [0.09, 0.62],
    [0.072, 0.655], [0.045, 0.675], [0, 0.682]];
  body.push(lathe(prof, 32));
  body.push(lathe([[0.101, 0.21], [0.106, 0.215], [0.106, 0.235], [0.101, 0.24]], 32)); // cast band
  boltRing(body, 8, 0.132, 0.045, 0.011, 0.016, 0.2);
  boltRing(body, 6, 0.116, 0.52, 0.01, 0.016);
  caps.push(T(cyl(0.028, 0.032, 0.045, 5), 0, 0.7, 0));
  // nozzles: pumper (+Z), two hose outlets (±X)
  const noz = [[0, 0.34, 1, 0.062, 0.07], [Math.PI / 2, 0.4, 1, 0.044, 0.05], [-Math.PI / 2, 0.4, 1, 0.044, 0.05]];
  for (const [ang, y, , rb, rc] of noz) {
    const local = [];
    local.push(T(cyl(rb, rb * 1.08, 0.08, 20), 0, y, 0.12, Math.PI / 2, 0, 0));
    local.push(T(cyl(rc * 1.05, rc * 1.05, 0.016, 20), 0, y, 0.165, Math.PI / 2, 0, 0));
    const cl = [T(cyl(rc, rc, 0.04, 20), 0, y, 0.192, Math.PI / 2, 0, 0), T(cyl(rc * 0.45, rc * 0.45, 0.03, 5), 0, y, 0.225, Math.PI / 2, 0, 0)];
    // chain from the cap's lug to a lug on the barrel
    const c = curve([[rc * 0.8, y - rc * 0.6, 0.19], [rc * 1.3, y - rc - 0.07, 0.16], [0.07, y - 0.07, 0.11], [0.085, y - 0.02, 0.065]]);
    const links = chainLinks(c, 7);
    for (const l of [...local, ...cl, ...links]) l.rotateY(ang);
    body.push(...local); caps.push(...cl); chains.push(...links);
  }
  const bodyG = body.map((x) => paint(x, (px, py, pz, nx, ny, nz) => (py > 0.535 ? tfn : bfn)(px, py, pz, nx, ny, nz)));
  caps.forEach((x) => paint(x, cfn));
  chains.forEach((x) => paint(x, worn(P.galvanized, { chip: P.rust, chipAt: 0.4, chipFreq: 40, ao: 0 })));
  const g = new THREE.Group();
  put(g, mergeAll([...bodyG, ...caps, ...chains]), M.paint());
  const out = bake(g);
  out.userData.collider = { r: 0.2 };
  out.name = "hydrant";
  return out;
}

/**
 * Ribbed galvanized city trash can with a separate lid. userData.tip(t)
 * (0 upright .. 1 lying on its side toward +X) knocks it over, throws the
 * lid and spills paper, a bone and an apple core that only appear when tipped.
 */
export function trashCan({ tipped = false, seed = 2 } = {}) {
  const root = new THREE.Group();
  const fn = worn(P.galvanized, { chip: P.rust, chipAt: 0.64, chipFreq: 12, freq: 7, vary: 0.16, ao: 0.3, aoH: 0.22, seed, chipLow: 0.3, streak: 0.25 });
  const prof = [[0, 0.015], [0.24, 0.015], [0.25, 0.005], [0.262, 0], [0.27, 0.02], [0.268, 0.05]];
  for (let y = 0.12; y < 0.8; y += 0.17) {
    const rb = 0.266 + 0.024 * (y / 0.9);
    prof.push([rb, y - 0.035], [rb + 0.011, y - 0.014], [rb + 0.011, y + 0.014], [rb, y + 0.035]);
  }
  prof.push([0.288, 0.84], [0.296, 0.86], [0.306, 0.872], [0.306, 0.888], [0.296, 0.898], [0.284, 0.893], [0.281, 0.878], [0.277, 0.86], [0.256, 0.08], [0, 0.07]);
  const parts = [lathe(prof, 32)];
  for (const s of [1, -1]) {
    parts.push(tube([[0.29 * s, 0.73, -0.075], [0.33 * s, 0.745, -0.05], [0.338 * s, 0.75, 0], [0.33 * s, 0.745, 0.05], [0.29 * s, 0.73, 0.075]], 0.0095, { rad: 8 }));
    parts.push(T(rbox(0.02, 0.05, 0.03, 0.006), 0.288 * s, 0.73, -0.075), T(rbox(0.02, 0.05, 0.03, 0.006), 0.288 * s, 0.73, 0.075));
  }
  parts.forEach((p) => paint(p, fn));
  const bodyG = new THREE.Group();
  put(bodyG, mergeAll(parts), M.metal());
  const body = bake(bodyG);
  // lid (its own mesh, origin at its rim)
  const lp = [lathe([[0, 0.105], [0.03, 0.104], [0.06, 0.1], [0.14, 0.086], [0.19, 0.072], [0.2, 0.074], [0.21, 0.068], [0.29, 0.032],
    [0.315, 0.018], [0.322, 0.006], [0.314, 0], [0.3, 0.004], [0.294, 0.02], [0, 0.03]], 32)];
  lp.push(tube([[-0.07, 0.1, 0], [-0.065, 0.135, 0], [0, 0.148, 0], [0.065, 0.135, 0], [0.07, 0.1, 0]], 0.011, { rad: 8 }));
  lp.push(T(rbox(0.035, 0.02, 0.04, 0.006), -0.07, 0.105, 0), T(rbox(0.035, 0.02, 0.04, 0.006), 0.07, 0.105, 0));
  lp.forEach((p) => paint(p, worn(P.galvanized, { chip: P.rust, chipAt: 0.62, chipFreq: 14, freq: 8, vary: 0.16, ao: 0, seed: seed + 5 })));
  const lid = new THREE.Mesh(mergeAll(lp), M.metal());
  lid.castShadow = lid.receiveShadow = true; lid.userData.keep = true; lid.name = "lid";
  // scraps
  const sc = new THREE.Group(), sp = [];
  const paperBall = new THREE.IcosahedronGeometry(0.045, 2);
  { const p = paperBall.attributes.position; for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i); v.multiplyScalar(1 + 0.25 * n3(v.x * 60, v.y * 60, v.z * 60)); p.setXYZ(i, v.x, v.y, v.z); } paperBall.computeVertexNormals(); }
  sp.push(paint(T(paperBall, 1.32, 0.04, 0.12), worn(P.paperWhite, { ao: 0, freq: 50, vary: 0.2 })));
  const sheet = new THREE.PlaneGeometry(0.2, 0.27, 8, 8).rotateX(-Math.PI / 2);
  { const p = sheet.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, 0.01 + Math.abs(n3(p.getX(i) * 18, 0, p.getZ(i) * 18)) * 0.03); sheet.computeVertexNormals(); }
  sp.push(paint(T(sheet, 1.55, 0, -0.28, 0, 0.7, 0), worn(P.paperWhite, { ao: 0, freq: 30, vary: 0.15, mid: 0.6 })));
  const bone = [T(cyl(0.012, 0.012, 0.12, 10), 0, 0, 0, 0, 0, Math.PI / 2)];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) bone.push(T(ball(0.018, 12, 8), sx * 0.062, 0, sz * 0.012));
  sp.push(paint(T(mergeAll(bone), 1.18, 0.018, 0.4, 0, 0.5, 0), worn(P.bone, { ao: 0, freq: 30, vary: 0.08, mid: 0.6 })));
  const core = lathe([[0, 0], [0.012, 0.003], [0.024, 0.012], [0.014, 0.028], [0.011, 0.045], [0.023, 0.06], [0.016, 0.072], [0, 0.076]], 16);
  paint(core, (x, y) => (y < 0.012 || y > 0.058 ? rampAt(P.ramp("appleRed", 7), 0.5) : rampAt(P.ramp("appleFlesh", 7), 0.55 + n3(x * 90, y * 90, 0) * 0.1)));
  const stem = paint(tube([[0, 0.074, 0], [0.003, 0.09, 0], [0.008, 0.1, 0]], 0.0025, { rad: 5 }), P.barkBrown);
  sp.push(T(mergeAll([core, stem]), 1.45, 0.022, 0.25, 0, 0.3, Math.PI / 2));
  put(sc, mergeAll(sp), M.matte());
  const scraps = bake(sc);
  // hierarchy: pivot at the bottom edge on +X so the can falls that way
  const pivot = new THREE.Group(); pivot.position.set(0.27, 0, 0); pivot.name = "canPivot";
  body.position.set(-0.27, 0, 0);
  pivot.add(body);
  root.add(pivot, lid, scraps);
  const lidAttach = new THREE.Vector3(), landing = new THREE.Vector3(1.62, 0, -0.05);
  root.userData.body = pivot; root.userData.lid = lid; root.userData.scraps = scraps;
  root.userData.tip = (t) => {
    t = clamp01(t);
    const e = t < 0.75 ? Math.pow(t / 0.75, 2) : 1 - Math.sin((t - 0.75) / 0.25 * Math.PI) * 0.06;
    const a = e * (Math.PI / 2 - 0.035);
    pivot.rotation.z = -a;
    const ca = Math.cos(a), sa = Math.sin(a);
    lidAttach.set(0.27 + (-0.27 * ca + 0.89 * sa), 0.27 * sa + 0.89 * ca, 0);
    const k = sstep(0.25, 0.95, t);
    lid.position.lerpVectors(lidAttach, landing, k); lid.position.y += Math.sin(k * Math.PI) * 0.25;
    lid.rotation.set(0, k * 1.1, -a * (1 - k) - k * 0.12);
    const s = sstep(0.62, 1, t);
    scraps.visible = s > 0.01; scraps.scale.setScalar(Math.max(0.001, s));
    scraps.position.set((1 - s) * 0.9, 0, 0);
    root.userData.tipped = t;
  };
  root.userData.tip(tipped ? 1 : 0);
  root.userData.collider = { r: 0.32 };
  root.name = "trashCan";
  return root;
}

/**
 * Front-load steel dumpster with rounded edges, two hinged plastic lids,
 * casters and rust streaks. userData.setLid(open01, which = "both"|0|1).
 */
export function dumpster({ seed = 4 } = {}) {
  const r = rng(seed), g = new THREE.Group();
  const W = 1.85;
  const steel = dumpsterMat(r() < 0.6 ? "dumpsterGreen" : "awningBlue");
  put(g, extrudeSide([[-0.52, 0.2, 0.05], [0.47, 0.2, 0.05], [0.55, 1.02, 0.03], [-0.55, 1.24, 0.03]], W, { bevel: 0.035, curveSeg: 6 }), steel);
  // fork pockets, ribs, rim lips
  for (const s of [1, -1]) put(g, T(rbox(0.08, 0.15, 0.95, 0.02), s * (W / 2 + 0.03), 0.74, -0.02), steel);
  for (const x of [-0.5, 0, 0.5]) put(g, T(rbox(0.07, 0.72, 0.05, 0.015), x, 0.6, 0.5, -0.09, 0, 0), steel);
  put(g, T(rbox(W + 0.06, 0.05, 0.07, 0.015), 0, 1.01, 0.56), steel);
  put(g, T(rbox(W + 0.06, 0.06, 0.07, 0.015), 0, 1.23, -0.565), steel);
  // dark mouth that shows when a lid opens
  const mouth = new THREE.PlaneGeometry(W - 0.12, 1.02).rotateX(-Math.PI / 2 + 0.197);
  put(g, T(mouth, 0, 1.15, 0.0), color(P.trimCharcoal, 1));
  // hinge rod + casters
  const hw = [T(cyl(0.022, 0.022, W + 0.04, 16), 0, 1.265, -0.575, 0, 0, Math.PI / 2)];
  const rub = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (W / 2 - 0.16), z = sz * 0.36;
    hw.push(T(rbox(0.14, 0.012, 0.14, 0.004), x, 0.19, z), T(cyl(0.03, 0.03, 0.03, 12), x, 0.17, z));
    hw.push(T(rbox(0.008, 0.1, 0.06, 0.003), x - 0.035, 0.11, z), T(rbox(0.008, 0.1, 0.06, 0.003), x + 0.035, 0.11, z));
    rub.push(T(cyl(0.065, 0.065, 0.05, 20), x, 0.068, z, 0, 0, Math.PI / 2));
    hw.push(T(cyl(0.025, 0.025, 0.056, 12), x, 0.068, z, 0, 0, Math.PI / 2));
  }
  hw.forEach((x) => paint(x, worn(P.steelDark, { chip: P.rust, chipAt: 0.4, chipFreq: 20, ao: 0.2, aoH: 0.15 })));
  put(g, mergeAll(hw), M.metal());
  put(g, mergeAll(rub), color(P.rubber, 0.85));
  const out = bake(g);
  // lids: origin at the hinge, extending forward and down the slope
  const slope = Math.atan2(1.24 - 1.02, 1.1), len = 1.2, lw = W / 2 - 0.025;
  const lidC = r() < 0.5 ? P.plasticBlack : P.plasticGreen;
  const lids = [];
  for (const s of [-1, 1]) {
    const lp = [T(rbox(lw, 0.045, len, 0.02), 0, 0.03, len / 2)];
    for (const x of [-lw * 0.3, 0, lw * 0.3]) lp.push(T(rbox(0.07, 0.03, len - 0.15, 0.012), x, 0.06, len / 2 - 0.02));
    lp.push(T(rbox(lw, 0.1, 0.04, 0.015), 0, -0.005, len - 0.01));
    lp.push(T(rbox(0.16, 0.03, 0.05, 0.012), 0, 0.06, len - 0.06));
    lp.forEach((x) => paint(x, worn(lidC, { ao: 0, freq: 3, vary: 0.1, mid: 0.5, seed: s })));
    const lid = new THREE.Mesh(mergeAll(lp), M.satin());
    lid.position.set(s * (W / 4 + 0.002), 1.27, -0.57);
    lid.rotation.x = slope;
    lid.castShadow = lid.receiveShadow = true; lid.userData.keep = true; lid.name = "lid" + (s < 0 ? "L" : "R");
    out.add(lid); lids.push(lid);
  }
  out.userData.lids = lids;
  out.userData.setLid = (o, which = "both") => {
    lids.forEach((l, i) => { if (which === "both" || which === i) l.rotation.x = slope - clamp01(o) * (slope + 1.95); });
  };
  out.userData.collider = { w: 1.95, d: 1.2 };
  out.name = "dumpster";
  return out;
}

/** Wall-mounted louvred dryer vent hood (origin at the wall base, faces +Z). userData.steam = outlet point. */
export function dryerVent({ seed = 5, y = 0.45 } = {}) {
  const g = new THREE.Group(), p = [];
  p.push(T(rbox(0.25, 0.25, 0.016, 0.006), 0, y, 0.008));
  p.push(T(rbox(0.2, 0.012, 0.115, 0.005), 0, y + 0.09, 0.065, 0.12, 0, 0));
  for (const s of [1, -1]) p.push(T(rbox(0.012, 0.18, 0.11, 0.004), s * 0.094, y + 0.005, 0.063));
  for (let i = 0; i < 3; i++) p.push(T(rbox(0.178, 0.008, 0.075, 0.003), 0, y + 0.05 - i * 0.055, 0.085, 0.75, 0, 0));
  p.forEach((x) => paint(x, (px, py, pz, nx, ny, nz) => {
    const lint = 1 - sstep(y - 0.09, y + 0.02, py);
    return mix(worn(P.trimWhite, { ao: 0, freq: 20, vary: 0.08, mid: 0.62, seed })(px, py, pz, nx, ny, nz), P.concreteDark, lint * 0.45);
  }));
  put(g, mergeAll(p), M.satin());
  put(g, T(new THREE.CircleGeometry(0.06, 24), 0, y, 0.0165), color(P.trimCharcoal, 1));
  const out = bake(g);
  out.userData.steam = { x: 0, y: y - 0.08, z: 0.11 };
  out.userData.collider = { w: 0.3, d: 0.16 };
  out.name = "dryerVent";
  return out;
}

/** Park bench: scroll-cast iron ends, rounded wooden slats; optional brass plaque with a cloth cover. */
export function bench({ plaque = false, color: slatColor, length = 1.8, seed = 6, plaqueText = "IN LOVING MEMORY" } = {}) {
  const g = new THREE.Group(), iron = [], L = length;
  const ifn = worn(P.ironBlack, { chip: P.rust, chipAt: 0.68, chipFreq: 22, freq: 5, ao: 0.25, aoH: 0.2, seed, chipLow: 0.25 });
  const spiral = (cz, cy, r0, a0, turns, shrink, n = 14) => {
    const out = [];
    for (let i = 0; i <= n; i++) { const t = i / n, a = a0 + t * turns * TAU, rr = r0 * (1 - shrink * t); out.push([0, cy + Math.sin(a) * rr, cz + Math.cos(a) * rr]); }
    return out;
  };
  const end = (x, arms) => {
    const list = [];
    const flat = (pts, r) => tube(pts, r, { rad: 7, perM: 18 }).scale(0.55, 1, 1);
    list.push(flat([[0, 0.02, 0.3], [0, 0.16, 0.27], [0, 0.32, 0.25], [0, 0.44, 0.255]], 0.024));            // front leg
    list.push(flat([[0, 0.02, -0.28], [0, 0.2, -0.22], [0, 0.42, -0.19], [0, 0.62, -0.235], [0, 0.82, -0.29], [0, 0.9, -0.31]], 0.024)); // back leg + back
    list.push(flat([[0, 0.44, 0.29], [0, 0.43, 0.05], [0, 0.415, -0.2]], 0.022));                             // seat rail
    list.push(flat([[0, 0.12, 0.27], [0, 0.1, 0.0], [0, 0.12, -0.24]], 0.016));                               // stretcher arch
    list.push(flat(spiral(-0.255, 0.92, 0.06, -0.3, 1.1, 0.75), 0.016));                                       // back scroll
    list.push(flat(spiral(0.2, 0.24, 0.05, 1.2, 0.9, 0.7), 0.013));                                            // leg scroll
    if (arms) {
      list.push(flat([[0, 0.44, 0.255], [0, 0.56, 0.27], [0, 0.64, 0.22], [0, 0.66, 0.02], [0, 0.64, -0.2], [0, 0.62, -0.235]], 0.02));
      list.push(flat(spiral(0.28, 0.6, 0.045, 0.4, 1.0, 0.72), 0.014));
    }
    for (const z of [0.3, -0.28]) list.push(T(rbox(0.06, 0.02, 0.08, 0.006), 0, 0.01, z));
    for (const l of list) iron.push(l.translate(x, 0, 0));
  };
  const ex = L / 2 - 0.12;
  end(-ex, true); end(ex, true); if (L > 1.4) end(0, false);
  iron.forEach((x) => paint(x, ifn));
  // slats
  const wm = typeof slatColor === "number" ? mat("wood:trimWhite", { color: slatColor }) : mat("wood:" + (slatColor || "woodPale"));
  const seatZ = [0.25, 0.155, 0.06, -0.035, -0.13];
  const bolts = [];
  seatZ.forEach((z, i) => {
    const y = 0.462 - i * 0.006;
    put(g, T(rbox(L, 0.032, 0.075, 0.013, 1), 0, y, z, -0.06, 0, 0), wm);
    for (const x of [-ex, 0, ex]) bolts.push(T(new THREE.SphereGeometry(0.009, 8, 4, 0, TAU, 0, Math.PI / 2), x, y + 0.016, z));
  });
  const b0 = new THREE.Vector3(0, 0.5, -0.2), b1 = new THREE.Vector3(0, 0.86, -0.305);
  const tilt = -Math.atan2(b0.z - b1.z, b1.y - b0.y);
  const backAt = [0.18, 0.52, 0.86];
  backAt.forEach((t) => {
    const p = new THREE.Vector3().lerpVectors(b0, b1, t);
    put(g, T(rbox(L, 0.095, 0.03, 0.013, 1), 0, p.y, p.z + 0.03, tilt, 0, 0), wm);
    for (const x of [-ex, 0, ex]) bolts.push(T(new THREE.SphereGeometry(0.009, 8, 4, 0, TAU, 0, Math.PI / 2), x, p.y, p.z + 0.046, Math.PI / 2 + tilt, 0, 0));
  });
  bolts.forEach((x) => paint(x, P.ironBlack));
  put(g, mergeAll([...iron, ...bolts]), M.paint());
  let cover = null;
  if (plaque) {
    const p = new THREE.Vector3().lerpVectors(b0, b1, 0.52);
    const pz = p.z + 0.048;
    put(g, T(rbox(0.18, 0.06, 0.006, 0.002), 0.0, p.y, pz, tilt, 0, 0), mat("metal", { color: P.brass, roughness: 0.32, metalness: 0.75 }));
    put(g, T(new THREE.PlaneGeometry(0.16, 0.048), 0, p.y, pz + 0.0035, tilt, 0, 0),
      signMat(plaqueText, { bg: P.brass, fg: P.ironBlack, w: 512, h: 156, font: "bold 50px Georgia, serif" }, { metalness: 0.6, roughness: 0.35 }));
    const cg = new THREE.PlaneGeometry(0.27, 0.17, 14, 10);
    { const q = cg.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i);
      q.setZ(i, 0.012 * (1 - (x / 0.135) ** 2) * (1 - ((y - 0.02) / 0.1) ** 2) + 0.004 * n3(x * 30, y * 30, 1) - 0.01 * sstep(-0.02, -0.085, y)); } cg.computeVertexNormals(); }
    T(cg, 0, p.y - 0.02, pz + 0.006, tilt, 0, 0);
    cover = new THREE.Mesh(cg, mat("cloth", { color: P.khaki }));
    cover.material.side = THREE.DoubleSide;
    cover.castShadow = cover.receiveShadow = true; cover.userData.keep = true; cover.userData.ownUV = true; cover.visible = false; cover.name = "plaqueCover";
    g.add(cover);
  }
  const out = bake(g);
  if (cover) { out.userData.cover = cover; out.userData.setPlaqueCovered = (b) => { cover.visible = !!b; }; }
  else out.userData.setPlaqueCovered = () => {};
  out.userData.collider = { w: L + 0.1, d: 0.7 };
  out.name = "bench";
  return out;
}

/**
 * Chain-link fence run from x = 0 to x = length (tiles end to end along +X).
 * Terminal post at x=0 (and at x=length when endPost), line posts between,
 * top rail, tension wire. collider { w, d, x } (x = centre offset).
 */
export function chainFence({ length = 4, height = 1.8, seed = 7, endPost = true, rusty = false } = {}) {
  const g = new THREE.Group(), p = [];
  const fn = worn(P.galvanized, { chip: rusty ? P.rust : P.concrete, chipAt: rusty ? 0.35 : 0.62, chipFreq: 10, freq: 3, vary: 0.12, ao: 0.25, aoH: 0.2, seed });
  const n = Math.max(1, Math.ceil(length / 2.6));
  const pz = -0.04, railY = height - 0.035;
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * length, terminal = i === 0 || i === n;
    if (i === n && !endPost) continue;
    const pr = terminal ? 0.034 : 0.024, ph = terminal ? height + 0.05 : height - 0.02;
    p.push(T(cyl(pr, pr, ph + 0.05, 16), x, ph / 2 - 0.025, pz));
    p.push(T(new THREE.SphereGeometry(pr + 0.007, 16, 8, 0, TAU, 0, Math.PI / 2), x, ph, pz), T(cyl(pr + 0.007, pr + 0.007, 0.03, 16), x, ph - 0.012, pz));
    if (!terminal) p.push(T(new THREE.TorusGeometry(0.027, 0.008, 6, 16), x, railY, pz, 0, Math.PI / 2, 0));
    else {
      p.push(T(rbox(0.006, height - 0.12, 0.02, 0.002), x + (i === 0 ? 0.045 : -0.045), height / 2, pz + 0.03));
      for (let k = 0; k < 4; k++) p.push(T(new THREE.TorusGeometry(pr + 0.01, 0.004, 4, 16).scale(1, 1, 1.4), x, 0.25 + k * (height - 0.4) / 3, pz + 0.008, Math.PI / 2, 0, 0));
      p.push(T(cyl(0.03, 0.03, 0.06, 12), x + (i === 0 ? 0.06 : -0.06), railY, pz, 0, 0, Math.PI / 2));
    }
    for (let k = 0; k < 3 && !terminal; k++) p.push(T(new THREE.TorusGeometry(pr + 0.004, 0.0018, 4, 14), x, 0.3 + k * 0.55, pz, Math.PI / 2, 0, 0));
  }
  p.push(T(cyl(0.02, 0.02, length, 14), length / 2, railY, pz, 0, 0, Math.PI / 2));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * length, b = ((i + 1) / n) * length;
    p.push(tube(catenary([a, 0.06, pz + 0.01], [b, 0.06, pz + 0.01], 0.025, 12), 0.0035, { rad: 4 }));
  }
  p.forEach((x) => paint(x, fn));
  put(g, mergeAll(p), M.metal());
  put(g, wireSheet(length, height - 0.08, length / 2, height / 2 - 0.01, 0), chainMat(rusty));
  const out = bake(g);
  out.userData.collider = { w: length, d: 0.12, x: length / 2 };
  out.name = "chainFence";
  return out;
}

/**
 * Rusty double chain-link gate between two posts at x = ±width/2.
 * userData.leaves [left, right] (keep, hinged at the posts), userData.latch,
 * userData.setOpen(0..1) swings both leaves out toward +Z.
 */
export function fenceGate({ width = 3.2, height = 1.85, seed = 8 } = {}) {
  const g = new THREE.Group(), p = [];
  const fn = worn(P.galvanized, { chip: P.rust, chipAt: 0.18, chipFreq: 6, freq: 3, vary: 0.14, ao: 0.3, aoH: 0.3, seed, chipLow: 0.4 });
  const hw = width / 2;
  for (const s of [-1, 1]) {
    const x = s * hw;
    p.push(T(cyl(0.045, 0.045, height + 0.2, 20), x, (height + 0.15) / 2, 0));
    p.push(T(new THREE.SphereGeometry(0.052, 18, 9, 0, TAU, 0, Math.PI / 2), x, height + 0.15, 0), T(cyl(0.052, 0.052, 0.035, 18), x, height + 0.14, 0));
    for (const y of [0.35, 1.5]) p.push(T(cyl(0.056, 0.056, 0.07, 16), x, y, 0), T(rbox(0.05, 0.03, 0.03, 0.006), x - s * 0.06, y, 0));
  }
  p.forEach((x) => paint(x, fn));
  put(g, mergeAll(p), M.metal());
  const out = bake(g);
  const lw = hw - 0.08;
  const leafGeo = (dir) => {
    const fr = [];
    const x0 = 0.04, x1 = lw;
    fr.push(tube(roundRectPts(x0, 0.08, x1, height - 0.06, 0.05, 3), 0.021, { rad: 8, closed: true, perM: 14 }));
    fr.push(tube([[x0, 0.95, 0], [x1, 0.95, 0]], 0.017, { rad: 8, seg: 4 }));
    fr.push(tube([[x1 - 0.04, 0.12, 0], [x0 + 0.04, 0.91, 0]], 0.014, { rad: 6, seg: 4 }));
    for (const y of [0.35, 1.5]) fr.push(T(cyl(0.05, 0.05, 0.06, 16), -0.0, y + 0.07, 0), T(rbox(0.06, 0.035, 0.02, 0.006), 0.03, y + 0.07, 0));
    fr.forEach((x) => paint(x, worn(P.galvanized, { chip: P.rust, chipAt: 0.12, chipFreq: 6, freq: 4, vary: 0.16, ao: 0.3, aoH: 0.3, seed: seed + dir })));
    const fg = mergeAll(fr);
    const net = wireSheet(x1 - x0 - 0.02, height - 0.18, (x0 + x1) / 2, (height + 0.02) / 2, 0, 0.26);
    const all = mergeAll([fg, net], true);
    if (dir < 0) { all.scale(-1, 1, 1); const idx = all.index; if (idx) { for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i); idx.setX(i, idx.getX(i + 2)); idx.setX(i + 2, a); } } else flipWinding(all); }
    return all;
  };
  const mats = [M.metal(), chainMat(true)];
  const left = new THREE.Mesh(leafGeo(1), mats), right = new THREE.Mesh(leafGeo(-1), mats);
  left.position.set(-hw, 0, 0); right.position.set(hw, 0, 0);
  for (const l of [left, right]) { l.castShadow = l.receiveShadow = true; l.userData.keep = true; out.add(l); }
  left.name = "leafL"; right.name = "leafR";
  // drop-rod latch on the left leaf's free edge
  const lt = [tube([[0, 0.04, 0], [0, 0.95, 0], [0, 1.02, 0.02], [0, 1.05, 0.08]], 0.011, { rad: 6 })];
  lt.forEach((x) => paint(x, worn(P.steelDark, { chip: P.rust, chipAt: 0.2, chipFreq: 10, ao: 0 })));
  const latch = new THREE.Mesh(mergeAll(lt), M.metal());
  latch.position.set(lw - 0.06, 0, 0.035); latch.castShadow = true; latch.userData.keep = true; latch.name = "latch";
  left.add(latch);
  out.userData.leaves = [left, right]; out.userData.latch = latch;
  out.userData.setOpen = (t) => {
    t = clamp01(t);
    latch.position.y = sstep(0, 0.2, t) * 0.12;
    const a = sstep(0.12, 1, t) * 1.55;
    left.rotation.y = -a; right.rotation.y = a;
  };
  out.userData.setOpen(0);
  out.userData.collider = { w: width + 0.1, d: 0.12 };
  out.name = "fenceGate";
  return out;
}
/**
 * Chain-link sheet: two back-to-back single-sided planes whose normals tilt
 * up and out, so round wire reads lit from either side (a flipped DoubleSide
 * normal would leave the far side black). `uvTile` writes UVs for meshes that
 * are not baked (bake box-projects them otherwise).
 */
function wireSheet(w, h, x, y, z, uvTile = 0) {
  const a = new THREE.PlaneGeometry(w, h), b = new THREE.PlaneGeometry(w, h).rotateY(Math.PI);
  for (const [g, s] of [[a, 1], [b, -1]]) {
    const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 0.8, 0.6 * s);
    if (uvTile) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / uvTile, uv.getY(i) * h / uvTile); }
  }
  return mergeAll([a, b]).translate(x, y, z);
}
function flipWinding(geo) {
  const p = geo.attributes.position;
  for (const k of Object.keys(geo.attributes)) {
    const a = geo.attributes[k], n = a.itemSize;
    for (let i = 0; i < p.count; i += 3) for (let c = 0; c < n; c++) { const t = a.array[i * n + c]; a.array[i * n + c] = a.array[(i + 2) * n + c]; a.array[(i + 2) * n + c] = t; }
    a.needsUpdate = true;
  }
  const nr = geo.attributes.normal; for (let i = 0; i < nr.count; i++) nr.setX(i, -nr.getX(i));
}

// ===================================================================== nature

const TREES = {
  oak:    { trunkH: 3.2, r0: 0.46, spread: 5.4, crownY: 6.3, crownH: 3.3, branches: 5, clusters: 17, cr: [0.36, 0.5], leaf: ["leafGreen", "leafOlive"], bark: "barkBrown", card: 1.0, cards: 250 },
  maple:  { trunkH: 2.3, r0: 0.25, spread: 3.3, crownY: 4.9, crownH: 2.5, branches: 4, clusters: 12, cr: [0.42, 0.58], leaf: ["leafLime", "leafGreen"], bark: "barkGray", card: 0.8, cards: 200 },
  linden: { trunkH: 2.5, r0: 0.27, spread: 2.7, crownY: 5.4, crownH: 3.2, branches: 3, clusters: 13, cr: [0.45, 0.6], leaf: ["leafGreen", "leafLime"], bark: "barkGray", card: 0.78, cards: 200 },
  street: { trunkH: 2.1, r0: 0.1, spread: 1.55, crownY: 3.8, crownH: 1.55, branches: 3, clusters: 8, cr: [0.5, 0.66], leaf: ["leafGreen", "leafLime"], bark: "barkGray", card: 0.55, cards: 160 },
};

/**
 * Foliage: clusters of noise-displaced icospheres, vertex-coloured light on
 * top and dark underneath, dressed with alpha-tested leaf cards whose normals
 * point out of the crown (soft, cohesive lighting and a broken silhouette).
 */
function foliage(g, clusters, { center, radii, leaf, seed = 1, card = 0.4, cards = 30, detail = 2 }) {
  const r = rng(seed * 31 + 7);
  const ra = P.ramp(leaf[0], 9), rb = P.ramp(leaf[1], 9);
  const colAt = (x, y, z, ny) => {
    const h = (y - center.y) / radii.y;
    const inner = Math.hypot((x - center.x) / radii.x, (z - center.z) / radii.z);
    let v = 0.4 + 0.38 * sstep(-1.1, 1.0, h) + 0.1 * ny + 0.12 * n3(x * 0.7 + seed, y * 0.7, z * 0.7) + 0.12 * sstep(0.3, 1.1, inner) - 0.1;
    const k = clamp01(0.5 + n3(x * 0.35 + seed * 3, y * 0.35, z * 0.35) * 0.9);
    return mix(rampAt(ra, v), rampAt(rb, v), k);
  };
  const blobs = [], cardPos = [], cardNor = [], cardUv = [], cardCol = [];
  const v = new THREE.Vector3(), d = new THREE.Vector3(), out = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  for (const [c, rc] of clusters) {
    const geo = new THREE.IcosahedronGeometry(rc * 0.86, detail);
    const pos = geo.attributes.position, nor = geo.attributes.normal;
    const f = 1.3 / rc;
    for (let i = 0; i < pos.count; i++) {
      d.fromBufferAttribute(pos, i).normalize();
      v.copy(d).multiplyScalar(rc);
      const wx = c.x + v.x, wy = c.y + v.y, wz = c.z + v.z;
      const k = 1 + 0.2 * n3(wx * f, wy * f, wz * f) + 0.08 * n3(wx * f * 2.7, wy * f * 2.7, wz * f * 2.7);
      v.multiplyScalar(k).add(c);
      pos.setXYZ(i, v.x, v.y, v.z);
      out.set((v.x - center.x) / radii.x, (v.y - center.y) / radii.y, (v.z - center.z) / radii.z).normalize();
      out.lerp(d, 0.45).normalize(); out.y += 0.55; out.normalize();
      nor.setXYZ(i, out.x, out.y, out.z);
    }
    paint(geo, (x, y, z, nx, ny) => mix(colAt(x, y, z, ny), ra[6], 0.12));
    blobs.push(geo);
    // leaf cards on the outward-facing part of this blob
    const nc = Math.round(cards * (0.7 + rc / (radii.x * 0.5) * 0.3));
    for (let k = 0; k < nc; k++) {
      d.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
      out.set((c.x + d.x * rc - center.x) / radii.x, (c.y + d.y * rc - center.y) / radii.y, (c.z + d.z * rc - center.z) / radii.z).normalize();
      if (d.dot(out) < -0.15) continue;
      const depth = 0.84 + r() * 0.3;
      const wx = c.x + d.x * rc, wy = c.y + d.y * rc, wz = c.z + d.z * rc;
      const disp = 1 + 0.2 * n3(wx * f, wy * f, wz * f) + 0.08 * n3(wx * f * 2.7, wy * f * 2.7, wz * f * 2.7) + 0.07;
      const p0 = new THREE.Vector3(c.x + d.x * rc * disp * depth, c.y + d.y * rc * disp * depth, c.z + d.z * rc * disp * depth);
      const nn = out.clone().lerp(d, 0.45).normalize(); nn.y += 0.55; nn.normalize();
      // card plane: roughly facing out, tilted randomly so the silhouette breaks up
      t1.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(d).normalize();
      t2.crossVectors(d, t1).normalize();
      const tilt = (r() - 0.5) * 1.4;
      const ax = t1.clone(), ay = t2.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(d, Math.sin(tilt));
      const s = card * (0.75 + r() * 0.6) * 0.5;
      const cc = mix(colAt(p0.x, p0.y, p0.z, nn.y), ra[1], clamp01((1.05 - depth) * 1.5));
      _c.setHex(mix(cc, rampAt(ra, 0.85), 0.15));
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
      for (const [u, w] of corners) {
        cardPos.push(p0.x + (ax.x * u + ay.x * w) * s, p0.y + (ax.y * u + ay.y * w) * s, p0.z + (ax.z * u + ay.z * w) * s);
        cardNor.push(nn.x, nn.y, nn.z); cardUv.push((u + 1) / 2, (w + 1) / 2); cardCol.push(_c.r, _c.g, _c.b);
      }
    }
  }
  // the inner mass only fills gaps; shadows come from the leaf cards (dappled, not a solid disc)
  // per-triangle box projection (no smearing where a face straddles two projections)
  const bg = mergeAll(blobs), bp = bg.attributes.position, buv = bg.attributes.uv;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), fn = new THREE.Vector3();
  for (let i = 0; i < bp.count; i += 3) {
    A.fromBufferAttribute(bp, i); B.fromBufferAttribute(bp, i + 1); C.fromBufferAttribute(bp, i + 2);
    fn.subVectors(C, B).cross(A.clone().sub(B)); const ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = 0; k < 3; k++) {
      const x = bp.getX(i + k), y = bp.getY(i + k), z = bp.getZ(i + k);
      if (ay >= ax && ay >= az) buv.setXY(i + k, x / 1.1, z / 1.1); else if (ax >= az) buv.setXY(i + k, z / 1.1, y / 1.1); else buv.setXY(i + k, x / 1.1, y / 1.1);
    }
  }
  put(g, bg, leafMassMat()).userData.ownUV = true;
  const cg = new THREE.BufferGeometry();
  cg.setAttribute("position", new THREE.Float32BufferAttribute(cardPos, 3));
  cg.setAttribute("normal", new THREE.Float32BufferAttribute(cardNor, 3));
  cg.setAttribute("uv", new THREE.Float32BufferAttribute(cardUv, 2));
  cg.setAttribute("color", new THREE.Float32BufferAttribute(cardCol, 3));
  const cm = put(g, cg, leafMat());
  cm.userData.ownUV = true;
}

/** Trunk tube with taper and a lobed root flare. */
function trunkGeo(pts, r0, rTop, { flare = 0.6, lobes = 5, seed = 1, rad = 14, seg = 18 } = {}) {
  const c = curve(pts);
  const g = new THREE.TubeGeometry(c, seg, 1, rad, false);
  const pos = g.attributes.position, p = new THREE.Vector3(), ph = seed * 1.7;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; c.getPointAt(t, p);
    const base = lerp(r0, rTop, Math.pow(t, 0.8));
    for (let j = 0; j <= rad; j++) {
      const a = (j / rad) * TAU, idx = i * (rad + 1) + j;
      const fl = 1 + flare * Math.pow(1 - sstep(0, 0.16, t), 2) * (1 + 0.45 * Math.cos(lobes * a + ph));
      const rr = base * fl * (1 + 0.04 * n3(t * 6, a, seed));
      pos.setXYZ(idx, p.x + (pos.getX(idx) - p.x) * rr, p.y + (pos.getY(idx) - p.y) * rr, p.z + (pos.getZ(idx) - p.z) * rr);
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Tree pit grate: cast-iron square with ring slots, flush with the pavement. */
function treeGrate(g, size = 1.2, hole = 0.16) {
  const h = size / 2, s = new THREE.Shape();
  s.moveTo(-h, -h); s.lineTo(h, -h); s.lineTo(h, h); s.lineTo(-h, h); s.closePath();
  const c = new THREE.Path(); c.absarc(0, 0, hole, 0, TAU, true); s.holes.push(c);
  const rings = [[0.22, 0.26, 10], [0.31, 0.35, 14], [0.4, 0.44, 18], [0.49, 0.53, 22]];
  for (const [r0, r1, n] of rings) for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU + 0.06, a1 = ((i + 1) / n) * TAU - 0.06;
    const pth = new THREE.Path(); pth.absarc(0, 0, r1, a0, a1, false); pth.absarc(0, 0, r0, a1, a0, true); s.holes.push(pth);
  }
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false, curveSegments: 3 });
  geo.rotateX(-Math.PI / 2).translate(0, -0.008, 0);
  paint(geo, worn(P.ironBlack, { chip: P.rust, chipAt: 0.4, chipFreq: 9, ao: 0, freq: 4 }));
  put(g, geo, M.metal());
  put(g, T(new THREE.PlaneGeometry(size - 0.02, size - 0.02).rotateX(-Math.PI / 2), 0, 0.0, 0), mat("dirt", { color: P.ramp("soil", 5)[2] }));
}

/**
 * Tree. species "oak" (~10 m shade tree), "maple", "linden", "street" (young,
 * in a tree-pit grate). Crown of displaced icosphere clusters + leaf cards.
 */
export function tree({ species = "oak", seed = 1, size = 1 } = {}) {
  const S = TREES[species] || TREES.oak, r = rng(seed * 13 + species.length);
  const g = new THREE.Group(), k = size;
  let leaf = S.leaf;
  if (species === "maple") leaf = [["leafLime", "leafGreen"], ["leafAutumn", "leafGold"], ["leafRed", "leafAutumn"], ["leafGreen", "leafOlive"]][seed % 4];
  const lean = [(r() - 0.5) * 0.4 * S.r0 * 4, (r() - 0.5) * 0.4 * S.r0 * 4];
  const top = new THREE.Vector3(lean[0] * 1.2, S.crownY * k, lean[1] * 1.2);
  const trunkPts = [[0, -0.15, 0], [lean[0] * 0.3, S.trunkH * 0.45 * k, lean[1] * 0.3], [lean[0], S.trunkH * k, lean[1]], [top.x, top.y + S.crownH * 0.15 * k, top.z]];
  const wood = [trunkGeo(trunkPts, S.r0 * k, S.r0 * 0.28 * k, { seed, flare: species === "street" ? 0.25 : 0.55 })];
  const center = new THREE.Vector3(top.x * 0.8, S.crownY * k, top.z * 0.8);
  const radii = new THREE.Vector3(S.spread * k, S.crownH * k, S.spread * k);
  const clusters = [];
  const tc = curve(trunkPts);
  for (let i = 0; i < S.branches; i++) {
    const a = (i / S.branches) * TAU + r() * 0.9, t = 0.55 + r() * 0.2;
    const st = tc.getPointAt(t);
    const e = new THREE.Vector3(center.x + Math.cos(a) * radii.x * 0.62, center.y + radii.y * (-0.15 + r() * 0.45), center.z + Math.sin(a) * radii.z * 0.62);
    const m = st.clone().lerp(e, 0.5); m.y += 0.5 * k + radii.y * 0.1;
    const br = S.r0 * k * (0.48 - t * 0.2);
    wood.push(tube([st, m, e], br, { rad: 8, seg: 10, taper: 0.35 }));
    const tw = e.clone().add(new THREE.Vector3(Math.cos(a + 1.2) * radii.x * 0.25, radii.y * 0.25, Math.sin(a + 1.2) * radii.z * 0.25));
    wood.push(tube([m.clone().lerp(e, 0.6), tw], br * 0.4, { rad: 6, seg: 5, taper: 0.3 }));
    clusters.push([e, radii.x * lerp(S.cr[0], S.cr[1], r())], [tw, radii.x * S.cr[0] * 0.9]);
  }
  clusters.push([new THREE.Vector3(center.x, center.y + radii.y * 0.45, center.z), radii.x * S.cr[1]]);
  while (clusters.length < S.clusters) {
    const a = r() * TAU, el = -0.35 + r() * 1.2, rr = 0.45 + r() * 0.3;
    const p = new THREE.Vector3(center.x + Math.cos(a) * Math.cos(el) * radii.x * rr, center.y + Math.sin(el) * radii.y * rr, center.z + Math.sin(a) * Math.cos(el) * radii.z * rr);
    clusters.push([p, radii.x * lerp(S.cr[0], S.cr[1], r())]);
  }
  for (const w of wood) w.deleteAttribute("uv");
  put(g, mergeAll(wood), mat("bark:" + S.bark));
  foliage(g, clusters, { center, radii, leaf, seed, card: S.card * k, cards: S.cards, detail: 1 });
  if (species === "street") treeGrate(g);
  const out = bake(g);
  out.userData.collider = { r: S.r0 * k * 1.15 };
  out.name = "tree:" + species;
  return out;
}

/** Shrub: a mound of leafy clusters. */
export function bush({ seed = 1, size = 1 } = {}) {
  const r = rng(seed * 5 + 3), g = new THREE.Group(), k = size;
  const center = new THREE.Vector3(0, 0.42 * k, 0), radii = new THREE.Vector3(0.6 * k, 0.45 * k, 0.55 * k);
  const cl = [];
  const n = 5 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + r() * 0.5, d = i === 0 ? 0 : 0.32 + r() * 0.12;
    cl.push([new THREE.Vector3(Math.cos(a) * d * k, (i === 0 ? 0.55 : 0.32 + r() * 0.12) * k, Math.sin(a) * d * k), (0.3 + r() * 0.1) * k]);
  }
  const leaf = [["leafGreen", "grassDeep"], ["leafOlive", "leafGreen"], ["grassDeep", "leafLime"]][seed % 3];
  foliage(g, cl, { center, radii, leaf, seed, card: 0.36 * k, cards: 110, detail: 1 });
  const out = bake(g);
  out.userData.collider = { r: 0.55 * k };
  out.name = "bush";
  return out;
}

/** A small flower head: five cupped petals around a dark centre (vertex-coloured). */
function flowerHead() {
  return once("flowerHead", () => {
    const s = new THREE.Shape(), n = 30;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU, rr = 0.028 * (0.45 + 0.55 * Math.abs(Math.cos(2.5 * a)));
      if (i === 0) s.moveTo(rr * Math.cos(a), rr * Math.sin(a)); else s.lineTo(rr * Math.cos(a), rr * Math.sin(a));
    }
    const g = new THREE.ShapeGeometry(s, 1).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const d = Math.hypot(p.getX(i), p.getZ(i)); p.setY(i, d * d * 9); }
    g.computeVertexNormals();
    const c = T(ball(0.008, 6, 4), 0, 0.002, 0, 0, 0, 0, [1, 0.6, 1]);
    paint(g, (x, y, z) => { const d = Math.hypot(x, z); return mix(P.ramp("flour", 7)[1], P.flour, sstep(0, 0.02, d)); });
    paint(c, P.ramp("flowerYellow", 7)[1]);
    return mergeAll([g, c]);
  });
}

/** Flower bed: mounded soil edged with bricks; instanced flowers and leaf clumps. */
export function flowerBed({ w = 2, d = 1, seed = 1 } = {}) {
  const r = rng(seed * 17 + 1), g = new THREE.Group();
  const soil = new THREE.PlaneGeometry(w - 0.1, d - 0.1, 24, 12).rotateX(-Math.PI / 2);
  { const p = soil.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i);
    const m = (1 - (2 * x / w) ** 4) * (1 - (2 * z / d) ** 4); p.setY(i, 0.05 + 0.05 * m + 0.01 * n3(x * 6, z * 6, seed)); } soil.computeVertexNormals(); }
  put(g, soil, mat("dirt", { color: P.ramp("soil", 5)[3] }));
  put(g, T(new THREE.BoxGeometry(w - 0.1, 0.05, d - 0.1), 0, 0.025, 0), mat("dirt", { color: P.ramp("soil", 5)[2] }));
  // bricks on edge, slightly irregular
  const bricks = [], br = P.ramp("brickRed", 9);
  const edge = (x0, z0, x1, z1) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 0.21), ang = Math.atan2(z1 - z0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, b = rbox(L / n - 0.008, 0.1, 0.055, 0.008, 1);
      T(b, lerp(x0, x1, t), 0.045 + (r() - 0.5) * 0.012, lerp(z0, z1, t), (r() - 0.5) * 0.06, -ang + (r() - 0.5) * 0.04, (r() - 0.5) * 0.05);
      const c = rampAt(br, 0.3 + r() * 0.45);
      paint(b, (x, y) => mix(P.ramp("dirt", 7)[2], c, sstep(0.0, 0.06, y)));
      bricks.push(b);
    }
  };
  const hx = w / 2 - 0.02, hz = d / 2 - 0.02;
  edge(-hx, hz, hx, hz); edge(hx, -hz, -hx, -hz); edge(hx, hz - 0.03, hx, -hz + 0.03); edge(-hx, -hz + 0.03, -hx, hz - 0.03);
  put(g, mergeAll(bricks), M.matte());
  const out = bake(g);
  // flowers
  const area = (w - 0.3) * (d - 0.3), nF = Math.round(area * 110), nL = Math.round(area * 60);
  const heads = new THREE.InstancedMesh(flowerHead(), mat("vcolor", { roughness: 0.7 }), nF);
  const stems = new THREE.InstancedMesh(cyl(0.0035, 0.004, 1, 5).translate(0, 0.5, 0), color(P.leafGreen, 0.8), nF);
  // leafy rosettes: five leaf cards splayed out and up
  const rl = [];
  for (let i = 0; i < 5; i++) {
    const q0 = new THREE.PlaneGeometry(0.2, 0.2).translate(0, 0.1, 0).rotateX(-0.9 - (i % 2) * 0.3).rotateY((i / 5) * TAU);
    const n = q0.attributes.normal; for (let k = 0; k < n.count; k++) n.setXYZ(k, 0, 1, 0);
    rl.push(q0);
  }
  const leafG = mergeAll(rl);
  paint(leafG, (x, y) => rampAt(P.ramp("leafGreen", 9), 0.35 + y * 4));
  const leaves = new THREE.InstancedMesh(leafG, leafMat(), nL);
  const cols = [P.flowerPink, P.flowerYellow, P.flowerViolet, P.trimWhite, P.coatRed];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), cc = new THREE.Color();
  const groundY = (x, z) => 0.05 + 0.05 * (1 - (2 * x / w) ** 4) * (1 - (2 * z / d) ** 4);
  for (let i = 0; i < nF; i++) {
    const clump = Math.floor(r() * 5);
    const x = (r() - 0.5) * (w - 0.3), z = (r() - 0.5) * (d - 0.3), h = 0.12 + r() * 0.16, y = groundY(x, z);
    stems.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), q.setFromEuler(e.set((r() - 0.5) * 0.2, 0, (r() - 0.5) * 0.2)), new THREE.Vector3(1, h, 1)));
    const sc = 1.1 + r() * 0.7;
    heads.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y + h, z), q.setFromEuler(e.set((r() - 0.5) * 0.7, r() * TAU, (r() - 0.5) * 0.7)), new THREE.Vector3(sc, sc, sc)));
    const base = cols[(clump + Math.floor(x * 3 + 10) + seed) % cols.length];
    heads.setColorAt(i, cc.setHex(vary(base, r, { h: 6, s: 0.06, l: 0.06 })));
  }
  for (let i = 0; i < nL; i++) {
    const x = (r() - 0.5) * (w - 0.25), z = (r() - 0.5) * (d - 0.25), s = 0.8 + r() * 0.8;
    leaves.setMatrixAt(i, m4.compose(new THREE.Vector3(x, groundY(x, z) - 0.005, z), q.setFromEuler(e.set(0, r() * TAU, 0)), new THREE.Vector3(s, s, s)));
  }
  for (const im of [heads, stems, leaves]) { im.castShadow = true; im.receiveShadow = true; out.add(im); }
  out.userData.collider = { w, d };
  out.name = "flowerBed";
  return out;
}

/** Planter: "box" (cast concrete trough) or "pot" (terracotta), planted with a shrub. */
export function planter({ kind = "box", seed = 2 } = {}) {
  const g = new THREE.Group();
  let topY;
  if (kind === "pot") {
    const pot = lathe([[0, 0], [0.2, 0], [0.21, 0.02], [0.27, 0.36], [0.3, 0.37], [0.31, 0.42], [0.3, 0.45], [0.27, 0.45], [0.26, 0.4], [0, 0.4]], 40);
    paint(pot, worn(P.terracotta, { freq: 6, vary: 0.12, ao: 0.25, aoH: 0.12, chip: P.concrete, chipAt: 0.7, chipFreq: 9, streak: 0.3 }));
    put(g, pot, M.matte());
    put(g, T(new THREE.CircleGeometry(0.265, 32).rotateX(-Math.PI / 2), 0, 0.41, 0), mat("dirt", { color: P.ramp("soil", 5)[2] }));
    topY = 0.4;
  } else {
    put(g, T(rbox(1.0, 0.46, 0.46, 0.03, 2), 0, 0.23, 0), mat("concrete"));
    put(g, T(rbox(1.04, 0.05, 0.5, 0.015, 2), 0, 0.455, 0), mat("concrete", { color: P.ramp("concrete", 5)[3] }));
    put(g, T(new THREE.PlaneGeometry(0.92, 0.38).rotateX(-Math.PI / 2), 0, 0.47, 0), mat("dirt", { color: P.ramp("soil", 5)[2] }));
    topY = 0.43;
  }
  const b = bush({ seed, size: kind === "pot" ? 0.55 : 0.62 });
  const out = bake(g);
  b.position.y = topY - 0.06;
  if (kind !== "pot") b.scale.set(1.35, 1, 0.75);
  out.add(b);
  out.userData.collider = kind === "pot" ? { r: 0.32 } : { w: 1.05, d: 0.5 };
  out.name = "planter";
  return out;
}

// ===================================================================== boxes on the street

/** Blue street collection mailbox (unbranded). */
export function mailbox({ seed = 3 } = {}) {
  const g = new THREE.Group(), p = [];
  const fn = worn(P.mailBlue, { chip: P.steel, chipAt: 0.72, chipFreq: 20, freq: 4, vary: 0.08, ao: 0.3, aoH: 0.7, seed, streak: 0.2 });
  const body = extrude([[-0.23, 0.33, 0.02], [0.23, 0.33, 0.02], [0.23, 0.75, 0], { arc: [0, 0.75, 0.23, 0, Math.PI, false] }, [-0.23, 0.75, 0]], 0.5, { bevel: 0.014, curveSeg: 24 });
  p.push(body);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    p.push(T(rbox(0.045, 0.36, 0.045, 0.008), sx * 0.2, 0.17, sz * 0.2, sz * 0.05, 0, -sx * 0.05));
    p.push(T(rbox(0.09, 0.01, 0.09, 0.003), sx * 0.21, 0.005, sz * 0.21));
  }
  p.push(T(rbox(0.36, 0.13, 0.04, 0.014), 0, 0.85, 0.26, -0.3, 0, 0));
  p.push(tube([[-0.11, 0.8, 0.285], [-0.1, 0.785, 0.3], [0.1, 0.785, 0.3], [0.11, 0.8, 0.285]], 0.008, { rad: 6 }));
  p.push(T(rbox(0.4, 0.3, 0.012, 0.004), 0, 0.5, 0.252));
  p.push(T(cyl(0.015, 0.015, 0.02, 12), 0.15, 0.62, -0.255, Math.PI / 2, 0, 0));
  p.forEach((x) => paint(x, fn));
  put(g, mergeAll(p), M.paint());
  put(g, T(new THREE.PlaneGeometry(0.22, 0.08), 0, 0.68, 0.252), signMat("MAIL", { bg: P.mailBlue, fg: P.trimWhite, w: 256, h: 96, font: "bold 66px Helvetica, Arial, sans-serif", border: false }));
  put(g, T(rbox(0.16, 0.09, 0.004, 0.002), 0, 0.42, 0.26), color(P.trimWhite, 0.5));
  const out = bake(g);
  out.userData.collider = { w: 0.55, d: 0.6 };
  out.name = "mailbox";
  return out;
}

/** Newspaper vending box on a pedestal; colour by seed. */
export function newsBox({ seed = 1 } = {}) {
  const r = rng(seed * 3 + 2), g = new THREE.Group(), p = [];
  const base = ["awningRed", "awningBlue", "awningMustard", "awningGreen"][seed % 4];
  const fn = worn(base, { chip: P.steel, chipAt: 0.7, chipFreq: 18, freq: 5, vary: 0.1, ao: 0.3, aoH: 0.5, seed, streak: 0.25 });
  p.push(T(rbox(0.48, 0.5, 0.42, 0.025, 2), 0, 0.64, 0));
  p.push(T(rbox(0.5, 0.13, 0.22, 0.02, 2), 0, 0.95, -0.08));
  p.push(T(rbox(0.42, 0.3, 0.02, 0.008), 0, 0.665, 0.215));
  p.push(tube([[-0.13, 0.45, 0.215], [-0.12, 0.43, 0.24], [0.12, 0.43, 0.24], [0.13, 0.45, 0.215]], 0.009, { rad: 6 }));
  for (const sx of [-1, 1]) { p.push(T(rbox(0.05, 0.4, 0.3, 0.01), sx * 0.17, 0.2, 0)); p.push(T(rbox(0.09, 0.02, 0.38, 0.006), sx * 0.17, 0.01, 0)); }
  p.forEach((x) => paint(x, fn));
  put(g, mergeAll(p), M.paint());
  const coin = [T(rbox(0.12, 0.08, 0.03, 0.008), 0.15, 0.95, 0.04), T(rbox(0.03, 0.005, 0.01, 0.002), 0.15, 0.97, 0.056)];
  coin.forEach((x) => paint(x, P.steel));
  put(g, mergeAll(coin), M.metal());
  put(g, T(new THREE.PlaneGeometry(0.36, 0.26), 0, 0.665, 0.2262), texMat("news", newsTex));
  put(g, T(new THREE.PlaneGeometry(0.37, 0.27), 0, 0.665, 0.232), color(P.glassDay, 0.05, { transparent: true, opacity: 0.25, metalness: 0.4 }));
  const out = bake(g);
  out.userData.collider = { w: 0.5, d: 0.45 };
  out.name = "newsBox";
  return out;
}

/** Three inverted-U bike hoops on flanged feet. */
export function bikeRack({ seed = 1, n = 3 } = {}) {
  const g = new THREE.Group(), p = [];
  const fn = worn(P.galvanized, { chip: P.rust, chipAt: 0.7, chipFreq: 12, freq: 3, ao: 0.25, aoH: 0.15, seed });
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 0.75, pts = [[x, 0, -0.32], [x, 0.55, -0.32]];
    for (let k = 0; k <= 8; k++) { const a = Math.PI - (k / 8) * Math.PI; pts.push([x, 0.62 + Math.sin(a) * 0.32, Math.cos(a) * 0.32]); }
    pts.push([x, 0.55, 0.32], [x, 0, 0.32]);
    p.push(tube(pts, 0.024, { rad: 12, perM: 18 }));
    for (const z of [-0.32, 0.32]) { p.push(T(cyl(0.06, 0.065, 0.012, 20), x, 0.006, z)); boltRing(p, 3, 0.045, 0.012, 0.007, 0.008); p[p.length - 1].translate(x, 0, z); p[p.length - 2].translate(x, 0, z); p[p.length - 3].translate(x, 0, z); }
  }
  p.forEach((x) => paint(x, fn));
  put(g, mergeAll(p), M.metal());
  const out = bake(g);
  out.userData.collider = { w: 0.75 * n, d: 0.7 };
  out.name = "bikeRack";
  return out;
}

/** Bus shelter: frame, roof, back glass, a lit ad panel (userData.windows) and a bench. */
export function busShelter({ seed = 1 } = {}) {
  const g = new THREE.Group(), fr = [];
  const L = 3.2, D = 1.35, H = 2.45;
  const fn = worn(P.trimCharcoal, { chip: P.steel, chipAt: 0.75, chipFreq: 14, ao: 0.3, aoH: 0.3, seed });
  for (const x of [-L / 2, L / 2]) for (const z of [-D / 2 + 0.05, D / 2 - 0.1]) fr.push(T(rbox(0.08, H, 0.08, 0.015), x, H / 2, z));
  fr.push(T(rbox(L + 0.08, 0.06, 0.06, 0.01), 0, 0.12, -D / 2 + 0.05), T(rbox(L + 0.08, 0.06, 0.06, 0.01), 0, H - 0.05, -D / 2 + 0.05));
  fr.push(T(rbox(L + 0.35, 0.1, D + 0.35, 0.03, 2), 0, H + 0.04, -0.02, -0.03, 0, 0));
  fr.push(T(rbox(L + 0.38, 0.16, 0.06, 0.02), 0, H + 0.02, D / 2 + 0.15));
  for (const x of [-L / 4, L / 4]) fr.push(T(rbox(0.04, H - 0.2, 0.04, 0.01), x, H / 2, -D / 2 + 0.05));
  // bench
  for (const x of [-0.8, 0.8]) fr.push(T(rbox(0.05, 0.42, 0.3, 0.01), x, 0.21, -D / 2 + 0.25));
  for (let i = 0; i < 3; i++) fr.push(T(rbox(2.0, 0.025, 0.09, 0.008), 0, 0.44, -D / 2 + 0.15 + i * 0.1));
  // ad box on the +X end
  fr.push(T(rbox(0.14, 1.75, 1.15, 0.02), L / 2, 1.0, -0.05));
  fr.forEach((x) => paint(x, fn));
  put(g, mergeAll(fr), M.paint());
  const glass = color(P.glassDay, 0.05, { transparent: true, opacity: 0.22, metalness: 0.3 });
  for (const x of [-3 * L / 8, -L / 8, L / 8, 3 * L / 8]) put(g, T(new THREE.BoxGeometry(L / 4 - 0.05, H - 0.3, 0.012), x, (H + 0.1) / 2, -D / 2 + 0.05), glass);
  put(g, T(new THREE.BoxGeometry(0.012, H - 0.3, D - 0.2), -L / 2, (H + 0.1) / 2, -0.05), glass);
  const ad = once("adMat", () => { const t = adTex(); const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: P.flour, emissiveIntensity: 0, roughness: 0.4 }); m.userData.base = 1.1; return m; });
  put(g, T(new THREE.PlaneGeometry(0.98, 1.6), L / 2 + 0.072, 1.0, -0.05, 0, Math.PI / 2, 0), ad);
  put(g, T(new THREE.PlaneGeometry(0.98, 1.6), L / 2 - 0.072, 1.0, -0.05, 0, -Math.PI / 2, 0), ad);
  const out = bake(g);
  out.userData.windows = [ad];
  out.userData.collider = { w: L + 0.3, d: D + 0.2 };
  out.name = "busShelter";
  return out;
}

/** Manhole cover: a low cast-iron disc with relief, flush with the road (walkable, collider null). */
export function manhole({ seed = 1 } = {}) {
  const g = new THREE.Group(), p = [];
  p.push(lathe([[0.3, 0], [0.4, 0], [0.4, 0.004], [0.385, 0.01], [0.335, 0.011], [0.325, 0.006]], 64));
  p.push(lathe([[0, 0.004], [0.318, 0.004], [0.322, 0.009], [0.318, 0.014], [0.3, 0.015], [0.285, 0.015], [0.282, 0.011], [0.268, 0.011],
    [0.265, 0.015], [0.21, 0.015], [0.207, 0.011], [0.196, 0.011], [0.193, 0.014], [0, 0.014]], 64));
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const x = i * 0.042, z = j * 0.042;
    if (Math.hypot(x, z) > 0.18) continue;
    p.push(T(new THREE.BoxGeometry(0.026, 0.006, 0.026), x, 0.017, z, 0, Math.PI / 4, 0));
  }
  for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; p.push(T(new THREE.BoxGeometry(0.05, 0.004, 0.012), Math.cos(a) * 0.238, 0.0145, Math.sin(a) * 0.238, 0, -a, 0)); }
  p.forEach((x) => paint(x, worn(P.ironBlack, { chip: P.rust, chipAt: 0.45, chipFreq: 22, freq: 9, vary: 0.12, ao: 0, mid: 0.5, seed })));
  put(g, mergeAll(p), mat("vcolor", { roughness: 0.42, metalness: 0.5 }));
  put(g, mergeAll([T(new THREE.CircleGeometry(0.012, 12).rotateX(-Math.PI / 2), 0.25, 0.0152, 0), T(new THREE.CircleGeometry(0.012, 12).rotateX(-Math.PI / 2), -0.25, 0.0152, 0)]), color(P.noseBlack, 1));
  const out = bake(g);
  out.userData.collider = null;
  out.name = "manhole";
  return out;
}

/** Wooden slatted crate (~0.5 m). */
export function crate({ seed = 1, s = 0.5 } = {}) {
  const r = rng(seed), g = new THREE.Group();
  const wm = mat("wood:" + (r() < 0.5 ? "woodPale" : "khaki"));
  const h = s / 2;
  const rb = (a, b, c) => rbox(a, b, c, 0.005, 1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(g, T(rb(0.05, s, 0.05), sx * (h - 0.025), h, sz * (h - 0.025)), wm);
  for (const [y, hh] of [[0.035, 0.07], [0.19, 0.095], [0.33, 0.095], [s - 0.035, 0.07]]) {
    put(g, T(rb(s - 0.02, hh, 0.018), 0, y * s / 0.5, h - 0.009), wm);
    put(g, T(rb(s - 0.02, hh, 0.018), 0, y * s / 0.5, -h + 0.009), wm);
    put(g, T(rb(0.018, hh, s - 0.02), h - 0.009, y * s / 0.5, 0), wm);
    put(g, T(rb(0.018, hh, s - 0.02), -h + 0.009, y * s / 0.5, 0), wm);
  }
  for (let i = 0; i < 4; i++) {
    put(g, T(rb(0.105, 0.016, s - 0.01), -h + 0.065 + i * (s - 0.13) / 3, s - 0.008, 0), wm);
    put(g, T(rb(0.105, 0.016, s - 0.01), -h + 0.065 + i * (s - 0.13) / 3, 0.008, 0), wm);
  }
  const out = bake(g);
  out.userData.collider = { w: s + 0.02, d: s + 0.02 };
  out.name = "crate";
  return out;
}

/** Open cardboard box with flaps; `wet` darkens, sags and droops it. */
export function cardboardBox({ wet = false, seed = 1 } = {}) {
  const r = rng(seed * 9 + 1), g = new THREE.Group();
  const W = 0.5, H = 0.36, D = 0.4, t = 0.008;
  const fn = worn(P.cardboard, { freq: 8, vary: 0.08, mid: wet ? 0.3 : 0.58, ao: wet ? 0.3 : 0.15, aoH: wet ? 0.2 : 0.1, seed, streak: wet ? 0.5 : 0 });
  const panels = [];
  const panel = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => panels.push(T(new THREE.BoxGeometry(w, h, d, 6, 6, 1), x, y, z, rx, ry, rz));
  panel(W, H, t, 0, H / 2, D / 2); panel(W, H, t, 0, H / 2, -D / 2);
  panel(D, H, t, W / 2, H / 2, 0, 0, Math.PI / 2, 0); panel(D, H, t, -W / 2, H / 2, 0, 0, Math.PI / 2, 0);
  panel(W, D, t, 0, 0.004, 0, Math.PI / 2, 0, 0);
  const droop = wet ? 1.2 : 0.3;
  // flaps hinge at the top edges and fall outward
  const flap = (w, len, x, z, ang) => {
    const a = Math.PI / 2 + droop + (r() - 0.5) * 0.5;
    const f = new THREE.BoxGeometry(w, len, t, 4, 4, 1).translate(0, len / 2, 0);
    f.rotateX(a); f.rotateY(ang); f.translate(x, H, z);
    panels.push(f);
  };
  flap(W - 0.01, D / 2, 0, D / 2, 0); flap(W - 0.01, D / 2, 0, -D / 2, Math.PI);
  flap(D - 0.01, W / 2 - 0.05, W / 2, 0, Math.PI / 2); flap(D - 0.01, W / 2 - 0.05, -W / 2, 0, -Math.PI / 2);
  if (wet) for (const pg of panels) { const p = pg.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); if (y < H + 0.01) { const b = Math.sin(clamp01(y / H) * Math.PI) * 0.018; p.setX(i, p.getX(i) * (1 + b / (W / 2))); p.setZ(i, p.getZ(i) * (1 + b / (D / 2))); p.setY(i, y - 0.03 * (y / H) * (1 - (p.getX(i) / (W / 2)) ** 2)); } } pg.computeVertexNormals(); }
  panels.forEach((x) => paint(x, fn));
  // packing tape down the sides
  const tape = [T(new THREE.BoxGeometry(0.05, H * 0.7, 0.002), 0, H * 0.62, D / 2 + 0.005), T(new THREE.BoxGeometry(0.05, H * 0.7, 0.002), 0, H * 0.62, -D / 2 - 0.005)];
  tape.forEach((x) => paint(x, rampAt(P.ramp("khaki", 7), wet ? 0.35 : 0.65)));
  put(g, mergeAll([...panels, ...tape]), M.matte());
  const out = bake(g);
  out.userData.collider = { w: W, d: D };
  out.name = "cardboardBox";
  return out;
}

/** Shipping pallet, 1.2 × 1.0 m, block construction. */
export function pallet({ seed = 1 } = {}) {
  const g = new THREE.Group(), wm = mat("wood:woodGray", { tile: 3.2 }), wm2 = mat("wood:woodGray", { tile: 3.2, color: P.ramp("trimWhite", 7)[2] });
  for (const z of [-0.45, 0, 0.45]) {
    put(g, T(rbox(1.2, 0.022, 0.1, 0.004, 1), 0, 0.011, z), wm);
    put(g, T(rbox(1.2, 0.022, 0.1, 0.004, 1), 0, 0.111, z), wm);
    for (const x of [-0.55, 0, 0.55]) put(g, T(rbox(0.1, 0.078, 0.14, 0.006, 1), x, 0.061, z), wm2);
  }
  for (let i = 0; i < 7; i++) put(g, T(rbox(0.1, 0.022, 1.0, 0.004, 1), -0.55 + i * (1.1 / 6), 0.133, 0, 0, (rng(seed + i)() - 0.5) * 0.02, 0), i % 3 ? wm : wm2);
  const out = bake(g);
  out.userData.collider = { w: 1.2, d: 1.0 };
  out.name = "pallet";
  return out;
}

/** Realtor's post with a hanging FOR SALE board. */
export function forSaleSign({ seed = 1 } = {}) {
  const g = new THREE.Group(), p = [];
  const fn = worn(P.trimWhite, { chip: P.woodGray, chipAt: 0.65, chipFreq: 14, freq: 5, vary: 0.08, ao: 0.35, aoH: 0.4, seed });
  p.push(T(rbox(0.09, 1.55, 0.09, 0.01), 0, 0.75, 0));
  p.push(T(new THREE.ConeGeometry(0.075, 0.07, 4).rotateY(Math.PI / 4), 0, 1.56, 0));
  p.push(T(rbox(0.78, 0.07, 0.07, 0.01), 0.35, 1.38, 0));
  p.push(T(rbox(0.6, 0.38, 0.025, 0.008), 0.42, 1.0, 0));
  p.forEach((x) => paint(x, fn));
  const hooks = [];
  for (const x of [0.17, 0.67]) {
    hooks.push(T(new THREE.TorusGeometry(0.014, 0.003, 5, 12), x, 1.33, 0), T(new THREE.TorusGeometry(0.014, 0.003, 5, 12), x, 1.25, 0, 0, Math.PI / 2, 0), T(new THREE.TorusGeometry(0.014, 0.003, 5, 12), x, 1.205, 0));
  }
  hooks.forEach((x) => paint(x, P.steelDark));
  put(g, mergeAll([...p, ...hooks]), M.satin());
  const sm = texMat("forsale", forSaleTex, { roughness: 0.5 });
  put(g, T(new THREE.PlaneGeometry(0.58, 0.36), 0.42, 1.0, 0.0135), sm);
  put(g, T(new THREE.PlaneGeometry(0.58, 0.36), 0.42, 1.0, -0.0135, 0, Math.PI, 0), sm);
  const out = bake(g);
  out.userData.collider = { r: 0.12 };
  out.name = "forSaleSign";
  return out;
}

/** Rounded upholstered armchair with rolled arms and turned wooden feet. */
export function armchair({ seed = 1, fabric } = {}) {
  const g = new THREE.Group();
  const fab = fabric ?? (seed % 2 ? P.coatRust : P.coatOlive);
  const cm = mat("cloth", { color: fab }), cm2 = mat("cloth", { color: P.ramp(fab, 7)[2] });
  const puff = (geo, amt) => { const p = geo.attributes.position; geo.computeBoundingBox(); const b = geo.boundingBox;
    for (let i = 0; i < p.count; i++) { const x = (p.getX(i) - (b.min.x + b.max.x) / 2) / ((b.max.x - b.min.x) / 2), z = (p.getZ(i) - (b.min.z + b.max.z) / 2) / ((b.max.z - b.min.z) / 2);
      if (p.getY(i) > (b.min.y + b.max.y) / 2) p.setY(i, p.getY(i) + amt * (1 - x * x) * (1 - z * z)); } geo.computeVertexNormals(); return geo; };
  put(g, T(rbox(0.86, 0.26, 0.8, 0.07, 2), 0, 0.25, 0), cm2);
  put(g, T(puff(rbox(0.6, 0.15, 0.64, 0.065, 2), 0.025), 0, 0.445, 0.07), cm);
  for (const s of [-1, 1]) {
    put(g, T(rbox(0.16, 0.34, 0.78, 0.07, 2), s * 0.35, 0.48, 0.0), cm2);
    put(g, T(new THREE.CapsuleGeometry(0.095, 0.6, 6, 16), s * 0.37, 0.625, 0.01, Math.PI / 2, 0, 0), cm);
  }
  put(g, T(rbox(0.74, 0.55, 0.18, 0.08, 2), 0, 0.7, -0.31, -0.12, 0, 0), cm2);
  put(g, T(new THREE.CapsuleGeometry(0.1, 0.58, 6, 16), 0, 0.97, -0.345, 0, 0, Math.PI / 2), cm);
  put(g, T(puff(rbox(0.56, 0.38, 0.12, 0.06, 3).rotateX(Math.PI / 2), 0.02).rotateX(-Math.PI / 2), 0, 0.69, -0.2, -0.13, 0, 0), cm);
  const bt = [];
  for (const [x, y] of [[-0.15, 0.62], [0.15, 0.62], [0, 0.72], [-0.15, 0.8], [0.15, 0.8]]) bt.push(T(ball(0.012, 10, 8), x, y, -0.135 - (y - 0.62) * 0.13));
  bt.forEach((x) => paint(x, P.ramp(fab, 7)[1]));
  const feet = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) feet.push(T(lathe([[0, 0], [0.022, 0], [0.026, 0.02], [0.019, 0.05], [0.028, 0.085], [0.032, 0.12], [0, 0.12]], 16), sx * 0.36, 0, sz * 0.33));
  feet.forEach((x) => paint(x, worn(P.barkBrown, { ao: 0, freq: 30, vary: 0.1 })));
  put(g, mergeAll([...bt, ...feet]), M.satin());
  const out = bake(g);
  out.userData.collider = { w: 0.9, d: 0.85 };
  out.name = "armchair";
  return out;
}

/** Errol's belongings set out on the curb: armchair, rolled rug, box of books, floor lamp. */
export function curbPile({ seed = 1 } = {}) {
  const r = rng(seed * 7 + 5), g = new THREE.Group();
  // rug: striped roll with spiral ends, tied with string
  const rugL = 1.5, rugR = 0.11;
  const rug = cyl(rugR, rugR, rugL, 28, true);
  { const pos = rug.attributes.position; }
  const rugG = [];
  const roll = new THREE.CylinderGeometry(rugR, rugR, rugL, 28, 24, true);
  const stripe = [P.coatRed, P.khaki, P.coatNavy, P.khaki];
  paint(roll, (x, y, z) => { const k = Math.floor((y + rugL / 2) / 0.11) % 4; const e = Math.abs(y) > rugL / 2 - 0.08 ? P.apronWhite : stripe[k]; return rampAt(P.ramp(e, 7), 0.5 + n3(x * 40, y * 40, z * 40) * 0.08); });
  rugG.push(roll);
  for (const s of [-1, 1]) {
    const sp = new THREE.Shape(); const n = 80;
    for (let i = 0; i <= n; i++) { const a = (i / n) * 5 * TAU, rr = rugR * (0.12 + 0.88 * i / n); if (i === 0) sp.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); else sp.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    for (let i = n; i >= 0; i--) { const a = (i / n) * 5 * TAU, rr = rugR * (0.12 + 0.88 * i / n) - 0.012; sp.lineTo(Math.cos(a) * Math.max(0.005, rr), Math.sin(a) * Math.max(0.005, rr)); }
    const disc = new THREE.CircleGeometry(rugR, 28);
    paint(disc, P.ramp("khaki", 7)[1]);
    const sg = new THREE.ShapeGeometry(sp, 2); paint(sg, P.ramp("khaki", 7)[4]);
    const end = mergeAll([disc, sg.translate(0, 0, 0.002)]).rotateX(s > 0 ? -Math.PI / 2 : Math.PI / 2).translate(0, s * rugL / 2, 0);
    rugG.push(end);
  }
  for (const y of [-0.45, 0.45]) rugG.push(paint(new THREE.TorusGeometry(rugR + 0.003, 0.004, 5, 28).rotateX(Math.PI / 2).translate(0, y, 0), P.paperWhite));
  const rugGeo = mergeAll(rugG).rotateZ(Math.PI / 2).rotateY(0.25).translate(0.55, rugR, 0.45);
  put(g, rugGeo, mat("vcolor", { roughness: 0.95 }));
  // box of books
  const books = [];
  const bx = 1.25, bz = -0.1;
  for (let i = 0; i < 7; i++) {
    const h = 0.2 + r() * 0.08, w = 0.035 + r() * 0.03;
    const b = T(rbox(w, h, 0.17, 0.004, 1), bx - 0.17 + i * 0.05, 0.02 + h / 2, bz, 0, 0, (r() - 0.5) * 0.15);
    const c = [P.coatNavy, P.coatRed, P.coatTeal, P.coatMustard, P.coatPlum, P.coatOlive, P.apronWhite][i % 7];
    paint(b, (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? rampAt(P.ramp(c, 7), 0.45 + (Math.abs(y - (0.02 + h * 0.8)) < 0.01 ? 0.4 : 0)) : Math.abs(nx) > 0.5 ? P.paperWhite : rampAt(P.ramp(c, 7), 0.4)));
    books.push(b);
  }
  books.push(paint(T(rbox(0.26, 0.04, 0.18, 0.004, 1), bx + 0.05, 0.37, bz + 0.03, 0, 0.4, 0.08), rampAt(P.ramp("coatTeal", 7), 0.5)));
  put(g, mergeAll(books), M.satin());
  const box = cardboardBox({ seed: seed + 3 });
  box.position.set(bx, 0, bz); box.scale.set(0.95, 0.85, 0.9);
  g.add(box);
  // floor lamp
  const lp = [lathe([[0, 0], [0.13, 0], [0.135, 0.01], [0.12, 0.025], [0.04, 0.04], [0.02, 0.06], [0.014, 0.08], [0.012, 1.42], [0.02, 1.44], [0, 1.45]], 24)];
  lp.forEach((x) => paint(x, worn(P.brass, { ao: 0, freq: 8, vary: 0.1, chip: P.steelDark, chipAt: 0.7 })));
  const lamp = new THREE.Group();
  put(lamp, mergeAll(lp), M.metal());
  const shade = lathe([[0.26, 1.27], [0.24, 1.33], [0.17, 1.55], [0.165, 1.56]], 32);
  put(lamp, shade, mat("cloth", { color: P.apronWhite, side: THREE.DoubleSide }));
  shade.userData = {};
  lamp.children[1].material.side = THREE.DoubleSide;
  lamp.position.set(-1.25, 0, -0.3); lamp.rotation.z = 0.07;
  g.add(lamp);
  const chair = armchair({ seed });
  chair.position.set(-0.45, 0, -0.1); chair.rotation.y = 0.35;
  g.add(chair);
  const out = bake(g);
  out.userData.collider = { w: 3.0, d: 1.0 };
  out.name = "curbPile";
  return out;
}

// ===================================================================== dog things

/** Stainless steel water bowl. userData.water is the water surface (keep) when full. */
export function waterBowl({ full = true } = {}) {
  const g = new THREE.Group();
  const prof = [[0, 0.001], [0.09, 0.001], [0.1, 0.004], [0.128, 0.052], [0.136, 0.058], [0.134, 0.064], [0.124, 0.064], [0.114, 0.057], [0.086, 0.013], [0, 0.011]];
  put(g, lathe(prof, 48), mat("metal", { color: P.chrome, roughness: 0.22, metalness: 0.75 }));
  const out = bake(g);
  if (full) {
    const w = new THREE.Mesh(new THREE.CircleGeometry(0.106, 40).rotateX(-Math.PI / 2), mat("color", { color: P.water, roughness: 0.04, metalness: 0.3, transparent: true, opacity: 0.82 }));
    w.position.y = 0.046; w.userData.keep = true; w.receiveShadow = true; w.name = "water";
    out.add(w); out.userData.water = w;
  }
  out.userData.collider = { r: 0.14 };
  out.name = "waterBowl";
  return out;
}

function kibbleBits(n, seed, spread, cx = 0, cy = 0, cz = 0, height = 0.03) {
  const r = rng(seed), out = [], kr = P.ramp("kibble", 7);
  for (let i = 0; i < n; i++) {
    const a = r() * TAU, d = Math.pow(r(), 0.8) * spread;
    const y = cy + (1 - d / spread) * height + r() * 0.006;
    const k = i % 3 === 0 ? T(new THREE.TorusGeometry(0.006, 0.0035, 5, 8), 0, 0, 0, r() * 3, r() * 3, 0) : T(cyl(0.008, 0.008, 0.006, 8), 0, 0, 0, r() * 3, r() * 3, 0);
    k.translate(cx + Math.cos(a) * d, y, cz + Math.sin(a) * d);
    paint(k, rampAt(kr, 0.25 + r() * 0.5));
    out.push(k);
  }
  return out;
}
/** Heavy ceramic food bowl with a heap of kibble. */
export function foodBowl({ seed = 1 } = {}) {
  const g = new THREE.Group();
  const base = [P.coatRed, P.coatTeal, P.awningBlue][seed % 3];
  const b = lathe([[0, 0], [0.1, 0], [0.108, 0.004], [0.125, 0.05], [0.12, 0.062], [0.108, 0.064], [0.1, 0.058], [0.08, 0.02], [0, 0.018]], 44);
  paint(b, (x, y, z, nx, ny) => (y > 0.054 || (ny > 0.3 && y > 0.017) ? rampAt(P.ramp("porcelain", 7), 0.6) : rampAt(P.ramp(base, 7), 0.5 + y * 2)));
  put(g, b, M.gloss());
  put(g, mergeAll(kibbleBits(55, seed, 0.075, 0, 0.022, 0, 0.025)), M.satin());
  const out = bake(g);
  out.userData.collider = { r: 0.13 };
  out.name = "foodBowl";
  return out;
}
/** Small pile of kibble on the ground. */
export function kibble({ seed = 2 } = {}) {
  const g = new THREE.Group();
  put(g, mergeAll(kibbleBits(80, seed, 0.085, 0, 0.003, 0, 0.035)), M.satin());
  const out = bake(g);
  out.userData.collider = null;
  out.name = "kibble";
  return out;
}
/**
 * Tennis ball: felt (fur texture) with the curved seam. Real size r = 0.0335
 * (6.7 cm diameter); pass r to enlarge it for readability.
 */
export function tennisBall({ r = 0.0335 } = {}) {
  const g = new THREE.Group();
  const sph = ball(r, 24, 16);
  paint(sph, (x, y, z) => rampAt(P.ramp("tennisFelt", 7), 0.52 + n3(x * 400, y * 400, z * 400) * 0.06));
  put(g, T(sph, 0, r, 0), mat("fur", { bump: 0.3 }));
  const pts = [];
  const a = 0.75, b = 0.25;
  for (let i = 0; i <= 96; i++) {
    const t = (i / 96) * TAU;
    const v = new THREE.Vector3(a * Math.cos(t) + b * Math.cos(3 * t), a * Math.sin(t) - b * Math.sin(3 * t), 2 * Math.sqrt(a * b) * Math.sin(2 * t)).normalize().multiplyScalar(r * 1.006);
    pts.push(v);
  }
  const seam = tube(pts, r * 0.05, { seg: 64, rad: 4, closed: true });
  put(g, T(seam, 0, r, 0), color(P.apronWhite, 0.7));
  const out = bake(g);
  out.userData.collider = { r };
  out.userData.radius = r;
  out.name = "tennisBall";
  return out;
}
/** A crusty bread loaf with scored top. */
export function breadLoaf() {
  const g = new THREE.Group();
  const b = new THREE.SphereGeometry(1, 48, 28);
  const p = b.attributes.position;
  const slash = (x, z) => sstep(0.55, 0.95, Math.sin((z + x * 0.5) * 7.5)) * (1 - sstep(0.35, 0.6, Math.abs(x))) * (1 - sstep(0.6, 0.8, Math.abs(z)));
  const cuts = [];
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (y < 0) y *= 0.3;
    const c = y > 0.4 ? slash(x, z) : 0;
    cuts.push(c);
    p.setXYZ(i, x * 0.085, (y - c * 0.12) * 0.062 + 0.018, z * 0.15);
  }
  b.computeVertexNormals();
  let vi = 0;
  paint(b, (x, y, z) => {
    const c = cuts[vi++];
    const crust = rampAt(P.ramp("breadCrust", 9), 0.2 + (y - 0.018) * 9 + n3(x * 80, y * 80, z * 80) * 0.05);
    return mix(crust, rampAt(P.ramp("breadCrumb", 7), 0.55), c);
  });
  put(g, b, mat("vcolor", { roughness: 0.75 }));
  const out = bake(g);
  out.userData.collider = { r: 0.12 };
  out.name = "breadLoaf";
  return out;
}

// ===================================================================== utilities

/** Ground AC condenser on a pad: finned sides, fan grille, spinning fan (userData.fan, userData.update). */
export function acUnit({ seed = 1 } = {}) {
  const g = new THREE.Group(), p = [], dark = [];
  const fn = worn(P.porcelain, { chip: P.rust, chipAt: 0.75, chipFreq: 16, freq: 4, vary: 0.1, ao: 0.3, aoH: 0.3, y0: 0.08, seed, streak: 0.35 });
  const B = 0.08, W = 0.7, H = 0.72;
  put(g, T(rbox(0.92, B, 0.92, 0.015, 2), 0, B / 2, 0), mat("concrete"));
  p.push(T(rbox(W + 0.04, 0.05, W + 0.04, 0.01), 0, B + 0.025, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.push(T(rbox(0.06, H, 0.06, 0.01), sx * (W / 2 - 0.01), B + H / 2, sz * (W / 2 - 0.01)));
  p.push(T(rbox(W + 0.04, 0.045, W + 0.04, 0.012), 0, B + H, 0));
  for (let i = 0; i < 15; i++) {
    const y = B + 0.09 + i * 0.039;
    for (const [w, d, x, z] of [[W - 0.05, 0.008, 0, W / 2 - 0.005], [W - 0.05, 0.008, 0, -W / 2 + 0.005], [0.008, W - 0.05, W / 2 - 0.005, 0], [0.008, W - 0.05, -W / 2 + 0.005, 0]])
      p.push(T(new THREE.BoxGeometry(w, 0.012, d), x, y, z));
  }
  p.push(T(rbox(0.2, 0.28, 0.08, 0.01), 0.18, B + 0.4, -W / 2 - 0.04));
  p.forEach((x) => paint(x, fn));
  dark.push(T(new THREE.BoxGeometry(W - 0.04, H - 0.12, W - 0.04), 0, B + H / 2, 0));
  dark.push(T(new THREE.CircleGeometry(0.29, 32).rotateX(-Math.PI / 2), 0, B + H + 0.024, 0));
  dark.forEach((x) => paint(x, P.ramp("trimCharcoal", 7)[1]));
  const grille = [];
  for (const rr of [0.1, 0.17, 0.24, 0.3]) grille.push(T(new THREE.TorusGeometry(rr, 0.004, 4, 40).rotateX(Math.PI / 2), 0, B + H + 0.03, 0));
  for (let i = 0; i < 8; i++) grille.push(T(new THREE.BoxGeometry(0.6, 0.006, 0.008), 0, B + H + 0.03, 0, 0, (i / 8) * Math.PI, 0));
  grille.forEach((x) => paint(x, P.ramp("trimCharcoal", 7)[2]));
  put(g, mergeAll([...p, ...dark, ...grille]), M.paint());
  const pipes = [tube([[0.05, B + 0.25, -W / 2 + 0.01], [0.05, B + 0.25, -W / 2 - 0.2], [0.05, B + 0.3, -W / 2 - 0.4], [0.05, 1.4, -W / 2 - 0.45]], 0.012, { rad: 8 })];
  pipes.forEach((x) => paint(x, P.brass));
  const foam = [tube([[-0.06, B + 0.2, -W / 2 + 0.01], [-0.06, B + 0.2, -W / 2 - 0.2], [-0.06, B + 0.26, -W / 2 - 0.4], [-0.06, 1.4, -W / 2 - 0.45]], 0.022, { rad: 10 })];
  foam.forEach((x) => paint(x, P.plasticBlack));
  put(g, mergeAll([...pipes, ...foam]), M.satin());
  const out = bake(g);
  const blades = [T(cyl(0.05, 0.05, 0.05, 16), 0, 0, 0)];
  for (let i = 0; i < 3; i++) { const bl = rbox(0.24, 0.006, 0.1, 0.003); bl.rotateX(0.35); bl.translate(0.14, 0, 0); bl.rotateY((i / 3) * TAU); blades.push(bl); }
  blades.forEach((x) => paint(x, P.ramp("trimCharcoal", 7)[3]));
  const fan = new THREE.Mesh(mergeAll(blades), M.satin());
  fan.position.set(0, B + H - 0.02, 0); fan.userData.keep = true; fan.name = "fan";
  out.add(fan);
  out.userData.fan = fan;
  out.userData.update = (dt) => { fan.rotation.y += dt * 9; };
  out.userData.collider = { w: 0.92, d: 0.92 };
  out.name = "acUnit";
  return out;
}

/**
 * Wooden utility pole with crossarm, insulators, a transformer and cables
 * that sag toward the next pole `span` metres along +Z (cables: false to omit).
 */
export function utilityPole({ span = 14, seed = 1, cables = true } = {}) {
  const g = new THREE.Group(), r = rng(seed);
  const H = 10;
  const pole = lathe([[0, -0.1], [0.17, -0.1], [0.165, 1.5], [0.125, H - 0.1], [0.11, H], [0, H + 0.04]], 24);
  put(g, pole, mat("bark:woodGray", { tile: 2 }));
  const wood = mat("wood:woodGray");
  put(g, T(rbox(2.3, 0.1, 0.1, 0.012), 0, H - 0.6, 0.11), wood);
  const hw = [];
  for (const s of [-1, 1]) hw.push(T(rbox(0.04, 0.85, 0.012, 0.004), s * 0.34, H - 0.9, 0.16, 0, 0, s * 0.85));
  hw.push(T(cyl(0.012, 0.012, 0.3, 8), 0, H - 0.6, 0.06, Math.PI / 2, 0, 0));
  for (let i = 0; i < 16; i++) hw.push(T(cyl(0.01, 0.01, 0.2, 6), 0, 2.4 + i * 0.42, 0, i % 2 ? 0 : Math.PI / 2, 0, Math.PI / 2));
  // transformer drum
  hw.push(T(lathe([[0, 0], [0.22, 0], [0.24, 0.03], [0.24, 0.62], [0.22, 0.66], [0.06, 0.7], [0, 0.7]], 28), 0, H - 2.6, 0.38));
  hw.push(T(rbox(0.08, 0.5, 0.2, 0.01), 0, H - 2.25, 0.2));
  hw.push(T(rbox(0.5, 0.1, 0.25, 0.01), 0.2, H - 4.0, 0.12));
  hw.forEach((x) => paint(x, worn(P.steel, { chip: P.rust, chipAt: 0.6, chipFreq: 8, freq: 2, ao: 0, mid: 0.5 })));
  const ins = [], insX = [-1.0, -0.55, 0.55, 1.0];
  for (const x of insX) {
    ins.push(T(cyl(0.012, 0.012, 0.08, 8), x, H - 0.51, 0.11));
    ins.push(T(lathe([[0, 0], [0.05, 0], [0.055, 0.02], [0.038, 0.03], [0.045, 0.05], [0.03, 0.06], [0.034, 0.08], [0.016, 0.1], [0, 0.105]], 16), x, H - 0.48, 0.11));
  }
  ins.push(T(lathe([[0, 0], [0.035, 0], [0.04, 0.02], [0.028, 0.03], [0.032, 0.05], [0.015, 0.08], [0, 0.085]], 14), 0, H - 1.9, 0.38));
  ins.forEach((x) => paint(x, worn(P.glassDay, { ao: 0, mid: 0.65, vary: 0.05 })));
  put(g, mergeAll([...hw]), M.metal());
  put(g, mergeAll(ins), M.gloss());
  if (cables) {
    const cb = [];
    for (const x of insX) cb.push(tube(catenary([x, H - 0.38, 0.11], [x, H - 0.38, span + 0.11], 0.45 + r() * 0.15, 28), 0.011, { rad: 5, seg: 28 }));
    cb.push(tube(catenary([0.18, H - 4.0, 0.12], [0.18, H - 4.0, span], 0.6, 28), 0.022, { rad: 6, seg: 28 }));
    cb.push(tube(catenary([0.28, H - 4.05, 0.12], [0.28, H - 4.05, span], 0.7, 28), 0.014, { rad: 5, seg: 28 }));
    cb.push(tube([[0, H - 1.9, 0.38], [0.2, H - 1.4, 0.3], [0.55, H - 0.45, 0.11]], 0.008, { rad: 4, seg: 10 }));
    cb.forEach((x) => paint(x, P.rubber));
    put(g, mergeAll(cb), M.satin());
  }
  const out = bake(g);
  out.userData.collider = { r: 0.2 };
  out.name = "utilityPole";
  return out;
}

// ===================================================================== gallery

export const galleryItems = {
  lampCobra: () => streetLamp({ style: "cobra" }),
  lampGlobe: () => streetLamp({ style: "globe", seed: 2 }),
  trafficLight: () => trafficLight(),
  hydrant: () => hydrant({ seed: 1 }),
  hydrantYellow: () => hydrant({ seed: 3, paint: "yellow" }),
  trashCan: () => trashCan(),
  trashCanTipped: () => trashCan({ tipped: true, seed: 3 }),
  dumpster: () => dumpster(),
  dumpsterOpen: () => { const d = dumpster({ seed: 9 }); d.userData.setLid(0.7, 0); return d; },
  dryerVent: () => dryerVent(),
  bench: () => bench({ color: "awningGreen" }),
  benchPlaque: () => bench({ plaque: true, seed: 2 }),
  benchCovered: () => { const b = bench({ plaque: true, color: "awningGreen", seed: 3 }); b.userData.setPlaqueCovered(true); return b; },
  chainFence: () => chainFence(),
  fenceGate: () => fenceGate(),
  fenceGateOpen: () => { const f = fenceGate(); f.userData.setOpen(0.6); return f; },
  oak: () => tree({ species: "oak", seed: 1 }),
  oak2: () => tree({ species: "oak", seed: 4 }),
  maple: () => tree({ species: "maple", seed: 1 }),
  mapleAutumn: () => tree({ species: "maple", seed: 2 }),
  linden: () => tree({ species: "linden", seed: 3 }),
  streetTree: () => tree({ species: "street", seed: 5 }),
  streetTree2: () => tree({ species: "street", seed: 6 }),
  bush: () => bush({ seed: 1 }),
  bush2: () => bush({ seed: 2 }),
  flowerBed: () => flowerBed({ w: 2, d: 1, seed: 1 }),
  planter: () => planter(),
  planterPot: () => planter({ kind: "pot", seed: 4 }),
  mailbox: () => mailbox(),
  newsBox: () => newsBox({ seed: 1 }),
  newsBox2: () => newsBox({ seed: 2 }),
  bikeRack: () => bikeRack(),
  busShelter: () => busShelter(),
  manhole: () => manhole(),
  crate: () => crate(),
  cardboardBox: () => cardboardBox(),
  cardboardWet: () => cardboardBox({ wet: true, seed: 2 }),
  pallet: () => pallet(),
  forSaleSign: () => forSaleSign(),
  armchair: () => armchair(),
  curbPile: () => curbPile(),
  waterBowl: () => waterBowl(),
  waterBowlEmpty: () => waterBowl({ full: false }),
  foodBowl: () => foodBowl(),
  tennisBall: () => tennisBall(),
  kibble: () => kibble(),
  breadLoaf: () => breadLoaf(),
  acUnit: () => acUnit(),
  utilityPole: () => utilityPole(),
};

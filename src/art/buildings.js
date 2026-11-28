// buildings.js — the neighbourhood's buildings, built from a kit of facade parts.
//
// Every facade is a real wall with real openings: an extruded slab whose holes
// give brick reveals, with recessed frames, glazing bars, protruding sills and
// lintels or voussoir arches set into them (no boxes painted with a window
// texture). Small coloured parts (trim, curtains, plants, awning stripes, fruit,
// flyers…) are vertex-painted into ONE shared material, so a building with a
// broad palette still bakes to ≤ 8 draw calls.
//
// Conventions (docs/ART.md): metres, +Y up, origin on the ground at the
// footprint centre, FRONT faces +Z. Facade parts are authored in a "face"
// group whose local +Z points out of that wall and whose wall surface is z = 0.

import * as THREE from "three";
import { RoundedBoxGeometry } from "../../vendor/addons/RoundedBoxGeometry.js";
import { mergeGeometries } from "../../vendor/addons/BufferGeometryUtils.js";
import { mat, bake } from "./materials.js";
import { signTexture, windowGrid, glowDot } from "./textures.js";
import { P, rng, vary, mix } from "./palette.js";

const V2 = THREE.Vector2, V3 = THREE.Vector3;
const PI = Math.PI;
const T = 0.32; // facade wall thickness

// ------------------------------------------------------------------ materials

const VC = () => mat("vcolor", { roughness: 0.82 });
function litGlass() { const m = mat("glass", { color: P.glassNight, emissive: P.windowWarm, emissiveIntensity: 0 }); m.userData.base = 1.5; return m; }
const darkGlass = () => mat("glass", { color: P.glassDay, roughness: 0.32 });
function shopGlass() { const m = mat("color", { color: P.glassDay, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.24 }); m.userData.noShadow = true; m.depthWrite = false; return m; }
// painted iron: vertex colour in the shared material (saves a draw call on every building)
const ironMat = () => P.ramp("trimCharcoal", 7)[2];
const stoneMat = (tint) => mat("concrete", { color: tint ?? P.ramp("brickCream", 7)[6] });
const lampGlow = () => mat("glow", { color: P.windowWarm });

const _signs = new Map();
/** A painted sign board material; glows faintly at night (register in windows). */
function signMat(text, o = {}) {
  const key = text + JSON.stringify(o);
  if (_signs.has(key)) return _signs.get(key);
  const aspect = o.aspect ?? 4, h = 128, w = Math.min(2048, Math.max(256, Math.round(h * aspect / 32) * 32));
  const fs = Math.round(Math.min(o.size ?? 74, (w * 0.86) / Math.max(4, text.length * 0.66)));
  const tex = signTexture(text, { bg: o.bg ?? P.awningGreen, fg: o.fg ?? P.trimWhite, w, h, font: `bold ${fs}px Georgia, serif`, border: o.border ?? true });
  const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: P.flour, emissiveIntensity: 0, roughness: o.roughness ?? 0.55, metalness: o.metalness ?? 0 });
  m.userData.base = o.glow ?? 0.5;
  m.name = "sign:" + text;
  _signs.set(key, m);
  return m;
}

// ------------------------------------------------------------------ geometry kit

const _c = new THREE.Color();
/** Vertex-paint a geometry one colour (sRGB hex → linear working space). */
function paint(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  _c.setHex(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return geo;
}
/** Add a mesh; a numeric material means "this palette colour, vertex-painted". */
function put(g, geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  if (typeof m === "number") { geo = paint(geo, m); m = VC(); }
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  g.add(o);
  return o;
}
const box = (g, w, h, d, m, x, y, z, rx, ry, rz) => put(g, new THREE.BoxGeometry(w, h, d), m, x, y, z, rx, ry, rz);
function rbox(g, w, h, d, r, m, x, y, z, rx, ry, rz, seg = 1) {
  const rr = Math.max(0.002, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
  return put(g, new RoundedBoxGeometry(w, h, d, seg, rr), m, x, y, z, rx, ry, rz);
}
const cyl = (g, rt, rb, h, seg, m, x, y, z, rx, ry, rz) => put(g, new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z, rx, ry, rz);
function sph(g, r, m, x, y, z, sx = 1, sy = 1, sz = 1, seg = 12) {
  const o = put(g, new THREE.SphereGeometry(r, seg, Math.max(5, Math.round(seg * 0.6))), m, x, y, z);
  o.scale.set(sx, sy, sz);
  return o;
}
const lathe = (g, pts, m, x, y, z, seg = 16) => put(g, new THREE.LatheGeometry(pts.map(([a, b]) => new V2(a, b)), seg), m, x, y, z);
const _up = new V3(0, 1, 0);
/** A round bar between two points. */
function rod(g, a, b, r, m, seg = 8) {
  const A = new V3(...a), B = new V3(...b), dir = B.clone().sub(A), len = dir.length();
  const o = put(g, new THREE.CylinderGeometry(r, r, len, seg), m, (A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  o.quaternion.setFromUnitVectors(_up, dir.normalize());
  return o;
}
/** A square bar between two points (flat iron, balusters). */
function bar(g, a, b, s, m) {
  const A = new V3(...a), B = new V3(...b), dir = B.clone().sub(A), len = dir.length();
  const o = put(g, new THREE.BoxGeometry(s, len, s), m, (A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  o.quaternion.setFromUnitVectors(_up, dir.normalize());
  return o;
}
/** Extrude a shape in the XY plane from z0 to z1. */
function zExtrude(shape, z0, z1, curveSegments = 6) {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments });
  geo.translate(0, 0, z0);
  return geo;
}
/** Extrude a profile drawn in (z, y) along X from x0 to x1. */
function xExtrude(pts, x0, x1) {
  const s = new THREE.Shape(pts.map(([z, y]) => new V2(z, y)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: x1 - x0, bevelEnabled: false });
  geo.rotateY(-PI / 2);
  geo.translate(x1, 0, 0);
  return geo;
}
/** A parametric grid surface fn(u, v) → [x, y, z]. */
function surface(nu, nv, fn) {
  const pos = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(...fn(i / nu, j / nv));
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
    idx.push(a, b, d, a, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}
function twoSided(geo) {
  const b = geo.clone(), ix = b.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  const n = b.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return mergeGeometries([geo, b]);
}
/** A box whose UVs are scaled to metres / tile (for roofs that need rows along an eave). */
function tiledBox(w, h, d, tile) {
  const geo = new THREE.BoxGeometry(w, h, d), uv = geo.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile); }
  return geo;
}

// ------------------------------------------------------------------ openings

/**
 * Outline of an opening {x (centre), y (bottom), w, h, arch (rise of a
 * segmental head, 0 = square)} inset by i, counter-clockwise from bottom-left.
 */
function outline(o, i = 0) {
  const x0 = o.x - o.w / 2 + i, x1 = o.x + o.w / 2 - i, y0 = o.y + i;
  if (!o.arch) return [new V2(x0, y0), new V2(x1, y0), new V2(x1, o.y + o.h - i), new V2(x0, o.y + o.h - i)];
  const { R, yc } = archOf(o), Ri = R - i;
  const a = Math.acos(Math.min(1, (x1 - o.x) / Ri));
  const pts = [new V2(x0, y0), new V2(x1, y0)];
  const n = 14;
  for (let k = 0; k <= n; k++) { const t = a + (PI - 2 * a) * k / n; pts.push(new V2(o.x + Ri * Math.cos(t), yc + Ri * Math.sin(t))); }
  return pts;
}
function archOf(o) {
  const c = o.w / 2, rise = Math.min(o.arch, c);
  const R = (c * c + rise * rise) / (2 * rise), spring = o.y + o.h - rise;
  return { R, yc: spring + rise - R, spring, a0: Math.acos(Math.min(1, c / R)) };
}
/** A wall slab, outer face z = 0, back face z = -t, with openings; openings touching y = 0 become notches. */
function holeWall(len, h, t, holes) {
  const s = new THREE.Shape();
  const notches = holes.filter((o) => o.y <= 0.002).sort((a, b) => a.x - b.x);
  s.moveTo(-len / 2, 0);
  for (const n of notches) {
    const pts = outline({ ...n, y: 0 });
    s.lineTo(pts[0].x, 0);
    for (const p of pts.slice(2).reverse()) s.lineTo(p.x, Math.min(p.y, h - 0.01));
    s.lineTo(pts[1].x, 0);
  }
  s.lineTo(len / 2, 0); s.lineTo(len / 2, h); s.lineTo(-len / 2, h); s.lineTo(-len / 2, 0);
  for (const o of holes) if (o.y > 0.002) s.holes.push(new THREE.Path(outline(o)));
  return zExtrude(s, -t, 0, 4);
}
/** Put a horizontal band of wall [y0, y1] with the openings that fall in it. */
function band(face, m, len, y0, y1, holes, xc = 0, t = T) {
  const loc = [];
  for (const h of holes) {
    if (h.y >= y1 - 1e-3 || h.y + h.h <= y0 + 1e-3) continue;
    loc.push({ ...h, x: h.x - xc, y: Math.max(0, h.y - y0), h: h.h - Math.max(0, y0 - h.y) });
  }
  put(face, holeWall(len, y1 - y0, t, loc), m, xc, y0, 0);
}
/** A horizontal moulding/course from x0 to x1 at height y, broken around openings. */
function course(face, y, hgt, proud, col, x0, x1, holes = [], pad = 0.04) {
  const cuts = holes.filter((o) => o.y < y + hgt / 2 && o.y + o.h > y - hgt / 2).map((o) => [o.x - o.w / 2 - pad, o.x + o.w / 2 + pad]).sort((a, b) => a[0] - b[0]);
  let a = x0;
  const segs = [];
  for (const [c0, c1] of cuts) { if (c0 > a) segs.push([a, Math.min(c0, x1)]); a = Math.max(a, c1); }
  if (a < x1) segs.push([a, x1]);
  for (const [s0, s1] of segs) if (s1 - s0 > 0.05) box(face, s1 - s0, hgt, proud + 0.04, col, (s0 + s1) / 2, y, proud / 2 - 0.02);
}

/** A face group for one side of a w×d building. */
function makeFace(g, side, w, d) {
  const f = new THREE.Group();
  if (side === "front") f.position.set(0, 0, d / 2);
  else if (side === "back") { f.position.set(0, 0, -d / 2); f.rotation.y = PI; }
  else if (side === "right") { f.position.set(w / 2, 0, 0); f.rotation.y = PI / 2; }
  else { f.position.set(-w / 2, 0, 0); f.rotation.y = -PI / 2; }
  g.add(f);
  return f;
}
/** Face-local point → building-local point. */
function toLocal(face, x, y, z) { face.updateMatrix(); return new V3(x, y, z).applyMatrix4(face.matrix); }

// ------------------------------------------------------------------ windows & doors

const CURTAINS = [P.coatPlum, P.coatTeal, P.awningRed, P.apronWhite, P.khaki, P.coatMustard, P.flour, P.coatNavy, P.flowerPink, P.leafOlive];
const BLINDS = [P.apronWhite, P.flour, P.khaki, P.ramp("khaki", 7)[5], P.ramp("trimWhite", 7)[3], P.ramp("coatMustard", 7)[5]];
const PRODUCTS = [P.awningRed, P.coatMustard, P.coatTeal, P.flowerYellow, P.awningBlue, P.leafLime, P.trimWhite, P.coatPlum, P.leafAutumn, P.questTeal, P.flour];

/**
 * A window set in an opening: frame, glass, sashes and muntins, sill, head
 * (lintel | arch | hood | casing | none) and dressing (curtain, window box,
 * AC unit, potted plant, shutters).
 */
function windowUnit(f, M, o, S) {
  const rec = o.recess ?? 0.15, fw = o.fw ?? 0.075, trim = o.trim ?? S.trim;
  const fs = new THREE.Shape(outline(o, -0.015)); fs.holes.push(new THREE.Path(outline(o, fw)));
  put(f, zExtrude(fs, -rec - 0.05, -rec + 0.035), trim);
  put(f, new THREE.ShapeGeometry(new THREE.Shape(outline(o, fw - 0.012))), o.lit ? M.lit : M.dark, 0, 0, -rec);
  const gx0 = o.x - o.w / 2 + fw, gx1 = o.x + o.w / 2 - fw, gy0 = o.y + fw, gy1 = o.y + o.h - fw;
  const spring = o.arch ? archOf(o).spring : o.y + o.h;
  const meet = o.y + (spring - o.y) * (o.meet ?? 0.52);
  const panes = o.panes ?? 2;
  if (panes > 1) {
    box(f, gx1 - gx0, 0.06, 0.07, trim, o.x, meet, -rec + 0.02);
    if (panes === 2 || panes === 4) box(f, 0.035, gy1 - gy0, 0.04, trim, o.x, (gy0 + gy1) / 2, -rec + 0.012);
    if (panes === 6) {
      for (const k of [1, 2]) box(f, 0.03, gy1 - gy0, 0.035, trim, gx0 + (gx1 - gx0) * k / 3, (gy0 + gy1) / 2, -rec + 0.012);
    }
    if (panes >= 4) {
      box(f, gx1 - gx0, 0.03, 0.035, trim, o.x, (gy0 + meet) / 2, -rec + 0.012);
      box(f, gx1 - gx0, 0.03, 0.035, trim, o.x, (meet + Math.min(gy1, spring)) / 2, -rec + 0.012);
    }
  }
  // curtain / blind in front of the glass, behind the sashes
  const cz = -rec + 0.007, gw = gx1 - gx0, top = Math.min(spring, gy1);
  if (o.curtain === "drapes") {
    const cw = gw * 0.27, hh = top - gy0;
    for (const sgn of [-1, 1]) {
      const cx = sgn < 0 ? gx0 + cw / 2 : gx1 - cw / 2;
      put(f, surface(10, 1, (u, v) => [(u - 0.5) * cw, v * hh, Math.sin(u * PI * 5) * 0.012]), o.curtainCol, cx, gy0, cz + 0.006);
    }
    box(f, gw + 0.06, 0.03, 0.03, trim, o.x, top - 0.02, cz + 0.02);
  } else if (o.curtain === "blind") {
    const bh = (top - gy0) * (o.blindAmt ?? 0.4);
    box(f, gw, bh, 0.008, o.curtainCol, o.x, top - bh / 2, cz);
    box(f, gw * 0.98, 0.025, 0.02, mix(o.curtainCol, P.trimCharcoal, 0.3), o.x, top - bh, cz + 0.004);
  } else if (o.curtain === "cafe") {
    const bh = (top - gy0) * 0.34;
    put(f, surface(12, 1, (u, v) => [(u - 0.5) * gw, v * bh, Math.sin(u * PI * 9) * 0.008]), o.curtainCol, o.x, gy0, cz + 0.004);
    rod(f, [gx0, gy0 + bh, cz + 0.012], [gx1, gy0 + bh, cz + 0.012], 0.008, trim, 6);
  }
  // sill
  const sillD = 0.15 + rec - 0.03;
  rbox(f, o.w + 0.2, 0.08, sillD, 0.012, o.sillCol ?? S.sill, o.x, o.y - 0.035, 0.15 - sillD / 2);
  // head
  const hc = o.headCol ?? S.head;
  if (o.head === "lintel") {
    box(f, o.w + 0.3, 0.24, 0.06, hc, o.x, o.y + o.h + 0.12, 0.01);
    if (o.key) box(f, 0.2, 0.3, 0.09, hc, o.x, o.y + o.h + 0.13, 0.025);
  } else if (o.head === "arch" && o.arch) archHead(f, o, hc); else if (o.head === "hood") {
    const ty = o.y + o.h;
    box(f, o.w + 0.42, 0.22, 0.12, hc, o.x, ty + 0.13, 0.04);
    box(f, o.w + 0.58, 0.08, 0.24, hc, o.x, ty + 0.28, 0.1);
    if (o.pediment) {
      const pw = o.w / 2 + 0.3, ps = new THREE.Shape([new V2(-pw, 0), new V2(pw, 0), new V2(0, 0.34)]);
      put(f, zExtrude(ps, -0.02, 0.14), hc, o.x, ty + 0.32, 0);
    }
    for (const s of [-1, 1]) {
      const bx = o.x + s * (o.w / 2 + 0.13);
      put(f, xExtrude([[0, 0], [0.08, 0], [0.13, 0.12], [0.2, 0.28], [0.2, 0.36], [0, 0.36]], bx - 0.05, bx + 0.05), hc, 0, ty - 0.12, 0);
    }
  } else if (o.head === "casing") {
    const cw = 0.11, ty = o.y + o.h;
    for (const s of [-1, 1]) box(f, cw, o.h + 0.02, 0.04, trim, o.x + s * (o.w / 2 + cw / 2), o.y + o.h / 2, 0.01);
    box(f, o.w + 2 * cw + 0.04, 0.17, 0.045, trim, o.x, ty + 0.085, 0.012);
    box(f, o.w + 2 * cw + 0.1, 0.035, 0.09, trim, o.x, ty + 0.185, 0.03);
  }
  // shutters (louvered)
  if (o.shutters != null) {
    const sw = Math.min(0.46, o.w * 0.48), sh = o.h - 0.02;
    for (const s of [-1, 1]) {
      const sx = o.x + s * (o.w / 2 + (o.head === "casing" ? 0.13 : 0.03) + sw / 2);
      rbox(f, sw, sh, 0.035, 0.006, o.shutters, sx, o.y + sh / 2, 0.035);
      const dk = P.ramp(o.shutters, 7)[2];
      const n = Math.floor((sh - 0.16) / 0.075);
      for (let k = 0; k < n; k++) box(f, sw - 0.1, 0.012, 0.05, dk, sx, o.y + 0.1 + k * 0.075 + (k >= n / 2 ? 0.04 : 0), 0.05, -0.5);
      box(f, sw - 0.1, 0.05, 0.03, o.shutters, sx, o.y + sh / 2, 0.06);
    }
  }
  // window box
  if (o.box) {
    const bw = o.w - 0.02, by = o.y + 0.12;
    rbox(f, bw, 0.2, 0.22, 0.02, o.boxCol ?? P.ramp("coatRust", 7)[3], o.x, by, 0.2);
    for (const s of [-1, 1]) bar(f, [o.x + s * bw * 0.35, by - 0.12, 0.02], [o.x + s * bw * 0.35, by - 0.12, 0.3], 0.025, M.iron);
    const r = S.r, leaves = P.ramp("leafGreen", 7);
    const nf = Math.round(bw / 0.13);
    for (let k = 0; k < nf; k++) {
      const lx = o.x - bw / 2 + 0.07 + k * (bw - 0.14) / Math.max(1, nf - 1);
      sph(f, 0.09 + r() * 0.05, leaves[2 + Math.floor(r() * 4)], lx, by + 0.14 + r() * 0.05, 0.2 + (r() - 0.5) * 0.08, 1, 0.8, 0.9, 8);
      if (r() < 0.6) sph(f, 0.035, [P.flowerPink, P.flowerYellow, P.flowerViolet, P.awningRed, P.flour][Math.floor(r() * 5)], lx + (r() - 0.5) * 0.08, by + 0.24 + r() * 0.06, 0.26 + r() * 0.04, 1, 1, 1, 6);
      if (r() < 0.3) sph(f, 0.05, leaves[3], lx, by - 0.12, 0.31, 0.7, 2.2, 0.6, 6);
    }
  }
  // potted plant on the sill
  if (o.pot) {
    const px = o.x + (o.potX ?? 0), py = o.y + 0.005;
    lathe(f, [[0, 0], [0.085, 0], [0.11, 0.17], [0.125, 0.18], [0.125, 0.21], [0, 0.21]], P.ramp("coatRust", 7)[4], px, py, 0.06, 14);
    const lv = P.ramp("leafGreen", 7);
    sph(f, 0.15, lv[3], px, py + 0.33, 0.06, 1, 0.9, 1, 12);
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * PI * 2, l = put(f, new THREE.ConeGeometry(0.045, 0.32, 6), lv[2 + (k % 3)], px + Math.cos(a) * 0.08, py + 0.36, 0.06 + Math.sin(a) * 0.08);
      l.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
    }
  }
  // window air-conditioner
  if (o.ac) {
    const ay = o.y + 0.24, body = P.ramp("trimWhite", 7)[2];
    rbox(f, 0.66, 0.44, 0.6, 0.025, body, o.x, ay, 0.04, 0, 0, 0, 2);
    for (let k = 0; k < 6; k++) box(f, 0.56, 0.018, 0.02, P.ramp("steel", 7)[2], o.x, ay - 0.16 + k * 0.062, 0.345);
    for (const s of [-1, 1]) {
      box(f, (o.w - 0.66) / 2 - fw, 0.4, 0.015, P.flour, o.x + s * (0.33 + ((o.w - 0.66) / 2 - fw) / 2), ay, -rec + 0.03);
      bar(f, [o.x + s * 0.25, ay - 0.22, 0.3], [o.x + s * 0.25, ay - 0.5, 0.0], 0.025, M.iron);
    }
    box(f, 0.06, 0.9, 0.004, mix(P.trimCharcoal, P.concrete, 0.5), o.x + 0.12, o.y - 0.5, 0.003);
  }
}

/** Voussoir band and keystone around a segmental arch head. */
function archHead(f, o, hc, bw = 0.2) {
  const { R, yc, a0 } = archOf(o), pts = [], n = 16;
  for (let k = 0; k <= n; k++) { const t = a0 + (PI - 2 * a0) * k / n; pts.push(new V2(o.x + (R + bw) * Math.cos(t), yc + (R + bw) * Math.sin(t))); }
  for (let k = n; k >= 0; k--) { const t = a0 + (PI - 2 * a0) * k / n; pts.push(new V2(o.x + R * Math.cos(t), yc + R * Math.sin(t))); }
  put(f, zExtrude(new THREE.Shape(pts), -0.01, 0.035), hc);
  box(f, 0.17, 0.32, 0.07, hc, o.x, yc + R + bw * 0.45, 0.025);
}

/** A door in an opening: panelled single/double, glass shop door or a steel institutional door. */
function doorUnit(f, M, o, S) {
  const rec = o.recess ?? 0.26, tr = o.transom ?? 0;
  const col = o.col ?? S.door, trim = o.trim ?? S.trim;
  const rectTop = o.arch ? archOf(o).spring : o.y + o.h;
  const dh = Math.min(rectTop, o.y + o.h - tr) - o.y;
  const casing = o.kind === "steel" ? P.ramp("steelDark", 7)[3] : trim;
  const fs = new THREE.Shape(outline(o, -0.015)); fs.holes.push(new THREE.Path(outline(o, 0.08)));
  put(f, zExtrude(fs, -rec - 0.06, -rec + 0.05), casing);
  box(f, o.w + 0.04, 0.06, rec + 0.14, o.sillCol ?? S.sill, o.x, o.y + 0.03, -rec / 2 + 0.06);
  const lw = o.w - 0.16, lz = -rec - 0.02;
  const leaf = (cx, w, hinge) => {
    rbox(f, w, dh - 0.1, 0.06, 0.008, col, cx, o.y + 0.05 + (dh - 0.1) / 2, lz);
    if (o.kind === "steel") {
      box(f, w - 0.06, 0.26, 0.012, P.ramp("steel", 7)[4], cx, o.y + 0.2, lz + 0.035);
      const vy = o.y + dh * 0.68;
      box(f, 0.26, 0.62, 0.02, P.ramp("steelDark", 7)[2], cx, vy, lz + 0.03);
      put(f, new THREE.PlaneGeometry(0.2, 0.56), M.lit, cx, vy, lz + 0.041);
      for (let k = 1; k < 4; k++) box(f, 0.004, 0.56, 0.004, P.steel, cx - 0.1 + k * 0.05, vy, lz + 0.044);
      for (let k = 1; k < 9; k++) box(f, 0.2, 0.004, 0.004, P.steel, cx, vy - 0.28 + k * 0.062, lz + 0.044);
      box(f, 0.07, 0.24, 0.02, P.steel, cx - hinge * (w / 2 - 0.12), o.y + 1.0, lz + 0.04);
      rod(f, [cx - hinge * (w / 2 - 0.12), o.y + 1.02, lz + 0.07], [cx - hinge * (w / 2 - 0.3), o.y + 1.02, lz + 0.07], 0.014, P.steel, 8);
      box(f, 0.42, 0.08, 0.08, P.ramp("steelDark", 7)[4], cx + hinge * (w / 2 - 0.3), o.y + dh - 0.17, lz + 0.07);
      rod(f, [cx + hinge * (w / 2 - 0.15), o.y + dh - 0.14, lz + 0.1], [cx + hinge * 0.05, o.y + dh - 0.12, lz + 0.18], 0.012, P.steelDark, 6);
      return;
    }
    const rows = o.glassTop ? 2 : 3;
    const ph = (dh - 0.5) / rows;
    for (let k = 0; k < rows; k++) {
      const py = o.y + 0.25 + ph * (k + 0.5) + (k === rows - 1 ? 0.04 : 0);
      if (o.glassTop && k === rows - 1) {
        put(f, new THREE.PlaneGeometry(w - 0.24, ph - 0.12), o.lit ? M.lit : M.dark, cx, py, lz + 0.032);
        box(f, 0.03, ph - 0.12, 0.02, trim, cx, py, lz + 0.04);
      } else rbox(f, w - 0.24, ph - 0.14, 0.03, 0.012, mix(col, P.flour, 0.06), cx, py, lz + 0.035);
    }
    sph(f, 0.032, P.leafGold, cx - hinge * (w / 2 - 0.09), o.y + 1.0, lz + 0.075, 1, 1, 1, 10);
    rbox(f, 0.05, 0.16, 0.012, 0.004, P.leafGold, cx - hinge * (w / 2 - 0.09), o.y + 1.04, lz + 0.035);
  };
  if (o.kind === "double") { leaf(o.x - lw / 4, lw / 2 - 0.005, 1); leaf(o.x + lw / 4, lw / 2 - 0.005, -1); }
  else leaf(o.x, lw, o.hinge ?? 1);
  if (o.kind !== "steel" && o.kind !== "double") box(f, 0.28, 0.05, 0.012, P.leafGold, o.x, o.y + dh * 0.45, lz + 0.04);
  // transom light over the door
  const tTop = o.y + o.h;
  if (tTop - (o.y + dh) > 0.15) {
    box(f, o.w - 0.1, 0.08, 0.1, casing, o.x, o.y + dh + 0.0, -rec + 0.0);
    const to = { x: o.x, y: o.y + dh + 0.04, w: o.w - 0.16, h: tTop - (o.y + dh) - 0.12, arch: o.arch ? Math.min(o.arch, tTop - (o.y + dh) - 0.13) : 0 };
    put(f, new THREE.ShapeGeometry(new THREE.Shape(outline(to))), M.lit, 0, 0, -rec - 0.03);
    if (o.kind !== "steel") for (const k of [-1, 1]) box(f, 0.03, to.h, 0.03, casing, o.x + k * to.w / 6, to.y + to.h / 2 - (to.arch ? to.arch * 0.3 : 0), -rec - 0.015);
  }
}

/** Stone stoop with treads and (optionally) solid cheek walls and iron railings. Returns its depth. */
function stoop(f, M, S, { x, top, n, w = 1.7, run = 0.3, land = 1.0, wobble = -1, cheeks = true, lamps = null }) {
  const rise = top / n, D = land + (n - 1) * run;
  const st = M.stone;
  box(f, w, top - 0.05, land, st, x, (top - 0.05) / 2, land / 2);
  rbox(f, w + 0.06, 0.06, land + 0.04, 0.012, st, x, top - 0.03, land / 2 + 0.02);
  for (let k = 1; k < n; k++) {
    const yk = top - k * rise, zc = land + (k - 0.5) * run;
    box(f, w, yk - 0.05, run, st, x, (yk - 0.05) / 2, zc);
    const tr = rbox(f, w + 0.06, 0.06, run + 0.05, 0.012, st, x, yk - 0.03, zc + 0.025);
    if (k === wobble) { tr.rotation.set(0.05, 0.11, -0.06); tr.position.y += 0.02; tr.position.x += 0.04; }
  }
  const D1 = D + (cheeks ? 0.06 : 0);
  const sides = [-1, 1];
  const rails = [];
  if (cheeks) {
    const cw = 0.24;
    const prof = [[0, 0], [D1, 0], [D1, rise + 0.5], [land, top + 0.5], [0, top + 0.5]];
    for (const s of sides) {
      const xa = x + s * (w / 2 + cw / 2);
      put(f, xExtrude(prof, xa - cw / 2, xa + cw / 2), st);
      rbox(f, cw + 0.06, 0.08, 0.34, 0.015, st, xa, rise + 0.54, D1 - 0.17);
      rails.push({ xc: xa, base: (z) => (z >= land ? rise + 0.5 + (top - rise) * (D1 - z) / (D1 - land) : top + 0.5), z0: 0.06, z1: D1 - 0.15 });
    }
  } else {
    for (const s of sides) {
      const xa = x + s * (w / 2 - 0.05);
      rails.push({ xc: xa, base: (z) => (z <= land ? top : Math.max(rise, top - Math.ceil((z - land) / run) * rise)), z0: 0.08, z1: D - 0.08, steps: true });
    }
  }
  for (const R of rails) {
    const hr = cheeks ? 0.86 : 0.9;
    const yb = (z) => R.base(z);
    const yr = (z) => (z <= land ? (cheeks ? top + 0.5 : top) + hr : (cheeks ? R.base(z) : top - (z - land) / (D - land) * (top - rise)) + hr);
    rod(f, [R.xc, yr(R.z1), R.z1], [R.xc, yr(land), land], 0.024, M.iron, 8);
    rod(f, [R.xc, yr(land), land], [R.xc, yr(R.z0), R.z0 - 0.04], 0.024, M.iron, 8);
    for (let z = R.z0 + 0.07; z < R.z1 - 0.06; z += 0.13) rod(f, [R.xc, yb(z), z], [R.xc, yr(z), z], 0.011, M.iron, 6);
    if (!R.steps) {
      rod(f, [R.xc, yb(R.z1) + 0.1, R.z1], [R.xc, yb(land) + 0.1, land], 0.012, M.iron, 6);
    }
    // newel at the bottom
    const nb = yb(R.z1);
    cyl(f, 0.035, 0.04, yr(R.z1) - nb + 0.05, 10, M.iron, R.xc, (nb + yr(R.z1) + 0.05) / 2, R.z1);
    if (lamps) {
      const ly = yr(R.z1) + 0.05;
      lathe(f, [[0, 0], [0.06, 0], [0.04, 0.05], [0.025, 0.12], [0, 0.12]], M.iron, R.xc, ly, R.z1, 12);
      sph(f, 0.11, M.glow, R.xc, ly + 0.22, R.z1, 1, 1.15, 1, 16);
      lathe(f, [[0, 0], [0.09, 0], [0.04, 0.05], [0.008, 0.11], [0, 0.11]], M.iron, R.xc, ly + 0.33, R.z1, 12);
      lamps.push({ glow: M.glow, base: 0, col: P.windowWarm });
    } else {
      lathe(f, [[0, 0], [0.05, 0.02], [0.06, 0.06], [0.04, 0.11], [0.012, 0.15], [0.03, 0.19], [0, 0.25]], M.iron, R.xc, yr(R.z1) + 0.04, R.z1, 12);
    }
  }
  return D1;
}

/** Projecting moulded cornice with consoles and dentils, face-local, from x0 to x1, base at y. */
function cornice(f, x0, x1, y, col, { consoles = true, scale = 1, dentils = true } = {}) {
  const s = scale, prof = [];
  prof.push([-0.04, 0], [0.06 * s, 0], [0.06 * s, 0.12 * s], [0.1 * s, 0.12 * s], [0.1 * s, 0.2 * s], [0.16 * s, 0.2 * s], [0.16 * s, 0.24 * s]);
  for (let k = 1; k <= 8; k++) { const t = k / 8 * PI / 2; prof.push([(0.16 + 0.22 * (1 - Math.cos(t))) * s, (0.24 + 0.26 * Math.sin(t)) * s]); }
  prof.push([0.4 * s, 0.5 * s], [0.4 * s, 0.56 * s], [0.46 * s, 0.58 * s], [0.46 * s, 0.66 * s], [0.49 * s, 0.66 * s], [0.49 * s, 0.72 * s], [-0.04, 0.72 * s]);
  put(f, xExtrude(prof, x0, x1), col, 0, y, 0);
  const dark = P.ramp(col, 7)[2];
  if (dentils) for (let x = x0 + 0.08; x < x1 - 0.05; x += 0.15) box(f, 0.07, 0.07 * s, 0.05 * s, col, x, y + 0.16 * s, 0.11 * s);
  if (consoles) {
    const n = Math.max(2, Math.round((x1 - x0) / 1.1));
    const cp = [[0, -0.4], [0.07, -0.4], [0.1, -0.3], [0.13, -0.2], [0.2, -0.02], [0.28, 0.14], [0.35, 0.3], [0.38, 0.5], [0, 0.5]].map(([z, yy]) => [z * s, yy * s]);
    for (let k = 0; k < n; k++) {
      const cx = x0 + 0.12 + k * (x1 - x0 - 0.24) / (n - 1);
      put(f, xExtrude(cp, cx - 0.065, cx + 0.065), col, 0, y, 0);
      sph(f, 0.05 * s, dark, cx, y - 0.33 * s, 0.07 * s, 1.4, 1, 1, 8);
    }
  }
}

/** Cast-iron downpipe with hopper head, straps and shoe, face-local at x. */
function downpipe(f, x, y0, y1, col, z = 0.09) {
  cyl(f, 0.055, 0.055, y1 - y0, 12, col, x, (y0 + y1) / 2, z);
  lathe(f, [[0.05, 0], [0.11, 0.14], [0.13, 0.26], [0, 0.26]], col, x, y1 - 0.02, z, 10);
  for (let y = y0 + 0.6; y < y1 - 0.3; y += 1.9) box(f, 0.15, 0.04, 0.12, col, x, y, z - 0.03);
  rod(f, [x, y0 + 0.2, z], [x, y0 + 0.02, z + 0.2], 0.055, col, 10);
  box(f, 0.03, y1 - y0 - 0.4, 0.004, mix(P.trimCharcoal, P.concrete, 0.4), x + 0.08, (y0 + y1) / 2 - 0.2, 0.002);
}

/** A wall lantern; pushes a lamp entry. */
function lantern(f, M, x, y, z, lamps) {
  bar(f, [x, y + 0.28, 0.0], [x, y + 0.28, z], 0.03, M.iron);
  lathe(f, [[0, 0], [0.1, 0], [0.07, 0.06], [0.02, 0.12], [0, 0.14]], M.iron, x, y + 0.2, z, 12);
  cyl(f, 0.07, 0.055, 0.22, 14, M.glow, x, y + 0.09, z);
  lathe(f, [[0, 0], [0.065, 0], [0.04, -0.06], [0, -0.08]], M.iron, x, y - 0.02, z, 12);
  for (let k = 0; k < 4; k++) { const a = k / 4 * PI * 2 + PI / 4; rod(f, [x + Math.cos(a) * 0.075, y - 0.02, z + Math.sin(a) * 0.075], [x + Math.cos(a) * 0.09, y + 0.2, z + Math.sin(a) * 0.09], 0.006, M.iron, 4); }
  lamps.push({ glow: M.glow, base: 0, col: P.windowWarm });
}

/** Iron bars over a low window. */
function grate(f, M, o) {
  const z = 0.06;
  for (let x = o.x - o.w / 2 + 0.06; x <= o.x + o.w / 2 - 0.05; x += 0.11) {
    rod(f, [x, o.y - 0.03, z], [x, o.y + o.h + 0.06, z], 0.011, M.iron, 6);
    put(f, new THREE.ConeGeometry(0.02, 0.07, 6), M.iron, x, o.y + o.h + 0.09, z);
  }
  for (const yy of [o.y + 0.06, o.y + o.h - 0.05]) box(f, o.w + 0.06, 0.03, 0.03, M.iron, o.x, yy, z);
}

/** Fabric shop awning with stripes, a scalloped valance, closed sides and an iron frame. */
function awning(f, M, { x0, x1, y, depth = 1.35, drop = 0.75, val = 0.26, col, stripe = null, sw = 0.34 }) {
  const n = Math.max(1, Math.round((x1 - x0) / sw)), s = (x1 - x0) / n;
  const L = Math.hypot(depth, drop), th = Math.atan2(drop, depth);
  for (let i = 0; i < n; i++) {
    const c = stripe != null && i % 2 ? stripe : col;
    const cx = x0 + (i + 0.5) * s;
    box(f, s + 0.002, 0.014, L, c, cx, y - drop / 2, depth / 2, th);
    const sh = val * 0.4, pts = [new V2(-s / 2, val), new V2(-s / 2, sh)];
    for (let k = 1; k < 8; k++) { const a = PI + PI * k / 8; pts.push(new V2(Math.cos(a) * s / 2, sh + Math.sin(a) * sh)); }
    pts.push(new V2(s / 2, sh), new V2(s / 2, val));
    put(f, zExtrude(new THREE.Shape(pts), -0.006, 0.006, 4), c, cx, y - drop - val, depth);
  }
  const side = [[0, y], [0, y - drop - 0.08], [depth, y - drop - val * 0.6], [depth, y - drop]];
  put(f, xExtrude(side, x0 - 0.008, x0 + 0.004), col);
  put(f, xExtrude(side, x1 - 0.004, x1 + 0.008), col);
  rod(f, [x0, y - drop, depth - 0.01], [x1, y - drop, depth - 0.01], 0.016, M.iron, 8);
  for (const ax of [x0 + 0.03, x1 - 0.03]) rod(f, [ax, y - drop - 0.45, 0], [ax, y - drop + 0.02, depth - 0.03], 0.012, M.iron, 6);
}

/** A corrugated sheet in its own XY plane, ribs along `axis` ("x": waves along x). */
function corrugated(w, h, { pitch = 0.076, amp = 0.016, axis = "y", two = false } = {}) {
  const along = axis === "y" ? h : w, n = Math.max(2, Math.round(along / pitch * 6));
  const geo = surface(axis === "y" ? 1 : n, axis === "y" ? n : 1, (u, v) => {
    const t = axis === "y" ? v * h : u * w;
    return [(u - 0.5) * w, v * h, amp * Math.sin(t / pitch * PI * 2)];
  });
  return two ? twoSided(geo) : geo;
}

/** A chain-link panel (diamond wire ribbons, double-sided) w×h in the XY plane, bottom-left origin centred on x. */
function chainLink(w, h, cell = 0.11, wire = 0.008) {
  const pos = [];
  const quad = (ax, ay, bx, by) => {
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), nx = -dy / l * wire, ny = dx / l * wire;
    const p = [[ax - nx, ay - ny], [bx - nx, by - ny], [bx + nx, by + ny], [ax + nx, ay + ny]];
    for (const zz of [0.003, -0.003]) {
      const tri = zz > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const i of tri) pos.push(p[i][0] - w / 2, p[i][1], zz);
    }
  };
  const clip = (x0, y0, dx, dy) => { // clip the line (x0,y0)+t(dx,dy) to the rect
    let t0 = -1e9, t1 = 1e9;
    for (const [p, q, lo, hi] of [[x0, dx, 0, w], [y0, dy, 0, h]]) {
      if (Math.abs(q) < 1e-9) { if (p < lo || p > hi) return null; continue; }
      let a = (lo - p) / q, b = (hi - p) / q; if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    }
    return t1 > t0 ? [x0 + dx * t0, y0 + dy * t0, x0 + dx * t1, y0 + dy * t1] : null;
  };
  for (let c = -h; c < w + h; c += cell) {
    const a = clip(c, 0, 1, 1); if (a) quad(...a);
    const b = clip(c, 0, -1, 1); if (b) quad(...b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

// ------------------------------------------------------------------ shopfronts

/** Shop interior behind the glass: lit back wall, ceiling tubes and default shelving. */
function defaultInterior(R) {
  const { g, x0, x1, z1, h, r } = R;
  const wd = x1 - x0;
  for (const y of [0.45, 1.0, 1.55, 2.1]) {
    box(g, wd - 0.4, 0.04, 0.42, P.ramp("barkBrown", 7)[4], (x0 + x1) / 2, y, z1 + 0.24);
    for (let x = x0 + 0.3; x < x1 - 0.3; x += 0.13 + r() * 0.1) {
      if (r() < 0.15) continue;
      const bh = 0.12 + r() * 0.22;
      box(g, 0.09 + r() * 0.06, bh, 0.12 + r() * 0.12, PRODUCTS[Math.floor(r() * PRODUCTS.length)], x, y + 0.02 + bh / 2, z1 + 0.22);
    }
  }
  rbox(g, Math.min(1.8, wd * 0.3), 1.0, 0.6, 0.02, P.ramp("coatTeal", 7)[2], x1 - 1.2, 0.5, z1 + 1.4);
}

function shopfront(f, M, S, sf) {
  const { x0, x1, h } = sf, xm = (x0 + x1) / 2, hT = h - 0.62;
  const frame = sf.frame ?? S.shopFrame, pil = sf.pilaster ?? S.shopFrame;
  for (const [a, b] of [[x0 - 0.3, x0], [x1, x1 + 0.3]]) {
    box(f, b - a, h + 0.86, 0.1, pil, (a + b) / 2, (h + 0.86) / 2, 0.03);
    box(f, b - a + 0.08, 0.3, 0.15, pil, (a + b) / 2, 0.15, 0.05);
    box(f, b - a + 0.08, 0.12, 0.16, pil, (a + b) / 2, h - 0.04, 0.06);
  }
  const fasc = sf.fascia ?? frame;
  box(f, x1 - x0 + 0.62, 0.8, 0.12, fasc, xm, h + 0.42, 0.06);
  box(f, x1 - x0 + 0.82, 0.08, 0.26, fasc, xm, h + 0.86, 0.11);
  box(f, x1 - x0 + 0.7, 0.05, 0.18, P.ramp(fasc, 7)[5], xm, h + 0.8, 0.09);
  if (sf.sign) {
    const sw = Math.min(x1 - x0 - 0.3, sf.signW ?? 99);
    put(f, new THREE.PlaneGeometry(sw, 0.58), sf.sign, xm, h + 0.42, 0.122);
  }
  if (sf.shutter) {
    const sc = sf.shutterCol ?? P.ramp("steel", 7)[3];
    rbox(f, x1 - x0 + 0.06, 0.42, 0.34, 0.04, P.ramp("steel", 7)[2], xm, h - 0.21, 0.04, 0, 0, 0, 2);
    put(f, corrugated(x1 - x0 - 0.1, h - 0.44), sc, xm, 0.02, 0.03);
    for (const gx of [x0 + 0.035, x1 - 0.035]) box(f, 0.08, h - 0.42, 0.1, P.ramp("steel", 7)[2], gx, (h - 0.42) / 2, 0.03);
    box(f, x1 - x0 - 0.1, 0.07, 0.07, P.ramp("steel", 7)[1], xm, 0.06, 0.06);
    for (const lx of [xm - 0.6, xm + 0.6]) {
      box(f, 0.08, 0.1, 0.03, P.steelDark, lx, 0.08, 0.1);
      rbox(f, 0.07, 0.08, 0.03, 0.01, P.leafGold, lx, 0.06, 0.13);
    }
    const r = S.r;
    // tags and rust streaks
    for (let k = 0; k < 2; k++) {
      const tx = x0 + 0.6 + r() * (x1 - x0 - 2.0), ty = 0.55 + r() * 0.9;
      const tc = [P.neonPink, P.questTeal, P.flowerYellow, P.flour][Math.floor(r() * 4)], bg = [P.coatPlum, P.awningBlue, P.trimCharcoal][Math.floor(r() * 3)];
      rbox(f, 1.0 + r() * 0.5, 0.42, 0.004, 0.12, bg, tx + 0.55, ty + 0.05, 0.05);
      for (let j = 0; j < 7; j++) {
        const sx = tx + 0.1 + j * 0.15;
        box(f, 0.035, 0.22 + r() * 0.12, 0.004, tc, sx, ty + 0.05 + (r() - 0.5) * 0.06, 0.054, 0, 0, (r() - 0.5) * 0.7);
        if (j % 2) box(f, 0.13, 0.03, 0.004, tc, sx - 0.05, ty + 0.12 - r() * 0.15, 0.055, 0, 0, (r() - 0.5) * 0.4);
      }
    }
    for (let k = 0; k < 6; k++) box(f, 0.012 + r() * 0.02, 0.3 + r() * 0.9, 0.003, mix(P.ramp("rust", 7)[3], sc, 0.45), x0 + 0.3 + r() * (x1 - x0 - 0.6), h - 0.75 - r() * 0.5, 0.05);
    return;
  }
  // --- glazed shopfront
  const ex = sf.entryX ?? xm, ew = 1.15, er = 1.0;
  const glass = sf.glass ?? M.shop;
  const bulk = sf.bulk ?? frame;
  const sections = [[x0, ex - ew / 2], [ex + ew / 2, x1]].filter(([a, b]) => b - a > 0.3);
  for (const [a, b] of sections) {
    const cx = (a + b) / 2, sw = b - a;
    rbox(f, sw, 0.55, 0.16, 0.015, bulk, cx, 0.275, -0.1);
    const np = Math.max(1, Math.round(sw / 1.1)), pw = sw / np;
    for (let k = 0; k < np; k++) rbox(f, pw - 0.18, 0.3, 0.03, 0.012, mix(bulk, P.flour, 0.08), a + pw * (k + 0.5), 0.29, -0.01);
    put(f, new THREE.PlaneGeometry(sw, hT - 0.55), glass, cx, (0.55 + hT) / 2, -0.12);
    box(f, sw, 0.07, 0.14, frame, cx, 0.58, -0.1);
    const nm = Math.max(1, Math.round(sw / 1.6));
    for (let k = 0; k <= nm; k++) box(f, 0.07, hT - 0.55, 0.11, frame, a + 0.035 + k * (sw - 0.07) / nm, (0.55 + hT) / 2, -0.11);
  }
  // transom band across the whole front
  put(f, new THREE.PlaneGeometry(x1 - x0, h - hT - 0.1), glass, xm, (hT + h) / 2, -0.12);
  box(f, x1 - x0, 0.1, 0.15, frame, xm, hT, -0.1);
  box(f, x1 - x0, 0.07, 0.13, frame, xm, h - 0.035, -0.1);
  for (let x = x0 + 0.45; x < x1 - 0.2; x += 0.45) box(f, 0.035, h - hT - 0.1, 0.06, frame, x, (hT + h) / 2, -0.11);
  // recessed entry
  box(f, ew, 0.02, er, P.ramp("trimWhite", 7)[3], ex, 0.01, -er / 2);
  box(f, ew - 0.2, 0.022, er - 0.2, P.ramp("awningRed", 7)[2], ex, 0.012, -er / 2);
  box(f, ew, 0.06, er, frame, ex, hT - 0.06, -er / 2);
  for (const s of [-1, 1]) {
    const sx = ex + s * ew / 2;
    if ((s < 0 && ex - ew / 2 > x0 + 0.05) || (s > 0 && ex + ew / 2 < x1 - 0.05)) {
      rbox(f, 0.14, 0.55, er, 0.015, bulk, sx, 0.275, -er / 2);
      put(f, new THREE.PlaneGeometry(er - 0.1, hT - 0.55), glass, sx, (0.55 + hT) / 2, -er / 2, 0, -s * PI / 2);
      box(f, 0.08, hT - 0.55, 0.08, frame, sx, (0.55 + hT) / 2, -0.06);
    }
    box(f, 0.08, hT, 0.08, frame, sx - s * 0.04, hT / 2, -er + 0.04);
  }
  const dz = -er, dw = ew - 0.16, dtop = 2.25;
  for (const s of [-1, 1]) box(f, 0.1, dtop, 0.06, frame, ex + s * (dw / 2 - 0.05), dtop / 2, dz);
  box(f, dw, 0.12, 0.06, frame, ex, dtop - 0.06, dz);
  box(f, dw, 0.28, 0.06, frame, ex, 0.14, dz);
  put(f, new THREE.PlaneGeometry(dw - 0.2, dtop - 0.4), glass, ex, 0.28 + (dtop - 0.4) / 2, dz);
  rod(f, [ex - dw / 2 + 0.12, 1.05, dz + 0.07], [ex + dw / 2 - 0.12, 1.05, dz + 0.07], 0.016, P.steel, 8);
  box(f, ew, hT - dtop, 0.06, frame, ex, (dtop + hT) / 2, dz);
  // interior
  const ix0 = sf.ix0 ?? x0, ix1 = sf.ix1 ?? x1, D = sf.depth ?? 4.2, ih = h + 0.12;
  box(f, ix1 - ix0, 0.03, D, sf.floorCol ?? P.ramp("barkBrown", 7)[3], (ix0 + ix1) / 2, 0.015, -D / 2);
  box(f, ix1 - ix0, 0.04, D, P.ramp("trimWhite", 7)[3], (ix0 + ix1) / 2, ih, -D / 2);
  put(f, new THREE.PlaneGeometry(ix1 - ix0, ih), sf.back ?? M.lit, (ix0 + ix1) / 2, ih / 2, -D);
  const wallC = sf.wallCol ?? P.ramp("brickCream", 7)[4];
  if (!sf.openLeft) put(f, new THREE.PlaneGeometry(D, ih), wallC, ix0 + 0.01, ih / 2, -D / 2, 0, PI / 2);
  if (!sf.openRight) put(f, new THREE.PlaneGeometry(D, ih), wallC, ix1 - 0.01, ih / 2, -D / 2, 0, -PI / 2);
  for (const tz of [-1.3, -2.9]) for (let x = ix0 + 0.8; x < ix1 - 0.6; x += 1.9) box(f, 1.2, 0.04, 0.12, sf.tubes ?? M.lit, x + 0.3, ih - 0.04, tz);
  const R = { g: f, M, S, x0: ix0, x1: ix1, z0: -0.3, z1: -D, h: ih, r: S.r };
  (sf.interior || defaultInterior)(R);
  if (sf.awningCol != null) awning(f, M, { x0: x0 - 0.14, x1: x1 + 0.14, y: h + 0.02, col: sf.awningCol, stripe: sf.stripe ?? null, depth: sf.awningDepth ?? 1.35 });
}

/** Iron fire escape on a face: landings, railings, stairs and a stowed drop ladder. */
function fireEscape(f, M, { x0, x1, levels, depth = 1.05 }) {
  const ir = M.iron;
  levels.forEach((y, li) => {
    const xm = (x0 + x1) / 2, L = x1 - x0;
    for (let z = 0.06; z < depth; z += 0.07) box(f, L, 0.025, 0.025, ir, xm, y, z);
    box(f, L, 0.08, 0.04, ir, xm, y - 0.02, depth);
    for (const x of [x0, x1]) box(f, 0.04, 0.08, depth, ir, x, y - 0.02, depth / 2);
    for (const yy of [y + 1.0, y + 0.52]) {
      box(f, L, 0.035, 0.035, ir, xm, yy, depth);
      for (const x of [x0, x1]) box(f, 0.035, 0.035, depth, ir, x, yy, depth / 2);
    }
    for (let x = x0; x <= x1 + 1e-3; x += 0.12) box(f, 0.014, 1.0, 0.014, ir, x, y + 0.5, depth);
    for (let z = 0.1; z < depth; z += 0.12) for (const x of [x0, x1]) box(f, 0.014, 1.0, 0.014, ir, x, y + 0.5, z);
    for (const x of [x0 + 0.1, xm, x1 - 0.1]) bar(f, [x, y - 0.75, 0.02], [x, y - 0.03, depth - 0.05], 0.04, ir);
    if (li < levels.length - 1) {
      const y2 = levels[li + 1], sx0 = x0 + 0.25, run = Math.min(L - 0.6, (y2 - y) * 0.85), sx1 = sx0 + run;
      for (const z of [0.12, 0.62]) bar(f, [sx1, y, z], [sx0, y2, z], 0.05, ir);
      const n = Math.round((y2 - y) / 0.22);
      for (let k = 1; k < n; k++) box(f, run / n * 0.9, 0.02, 0.5, ir, sx1 - run * k / n, y + (y2 - y) * k / n, 0.37);
      rod(f, [sx1, y + 0.9, 0.66], [sx0, y2 + 0.9, 0.66], 0.016, ir, 6);
    }
    if (li === 0) {
      const lx = x1 - 0.45, lz = depth - 0.12, l0 = y - 1.25;
      for (const dx of [-0.2, 0.2]) box(f, 0.04, 1.35, 0.04, ir, lx + dx, (l0 + y + 0.1) / 2, lz);
      for (let yy = l0 + 0.1; yy < y; yy += 0.28) box(f, 0.4, 0.025, 0.025, ir, lx, yy, lz);
    }
  });
}

// ------------------------------------------------------------------ row house

/**
 * A walk-up / brownstone. See the file header for conventions. Extra options
 * beyond the brief: steps, resSteps, resDoor, door ("panel"|"double"|"steel"),
 * number, corner (right side faces a street), bays, groundH, floorH,
 * wobble (step counted from the bottom), mayaWindow {floor, bay}, extras(ctx),
 * store.{interior, glass, back, signBg, signFg, stripe, entry}.
 */
export function rowHouse(opt = {}) {
  const o = { w: 8, d: 12, floors: 3, facade: "brick:brickRed", trim: P.trimWhite, ground: "stoop", stoopSide: 0, cornice: true, fireEscape: false, seed: 1, ...opt };
  const store = { name: null, awning: P.awningGreen, glow: P.windowWarm, ...(opt.store || {}) };
  if (typeof store.awning === "string") store.awning = P[store.awning];   // the map names palette colours
  const { w, d, floors, trim, ground } = o;
  const r = rng(o.seed * 7919 + 13);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const isStore = ground === "store" || ground === "shuttered";
  const M = { wall: mat(o.facade), iron: ironMat(), lit: litGlass(), dark: darkGlass(), shop: shopGlass(), stone: stoneMat(o.stoneTint), glow: lampGlow() };
  const S = {
    r, trim,
    sill: o.sillCol ?? P.ramp("brickCream", 7)[5],
    head: o.headCol ?? (r() < 0.5 ? P.ramp("brickCream", 7)[4] : P.ramp(o.facade.split(":")[1] in P ? o.facade.split(":")[1] : "brickRed", 7)[2]),
    door: o.doorCol ?? pick([P.coatRed, P.awningGreen, P.coatNavy, P.trimCharcoal, P.coatPlum, P.barkBrown, P.coatTeal]),
    shopFrame: o.shopFrame ?? pick([P.trimCharcoal, P.awningGreen, P.coatNavy, P.barkBrown, P.coatPlum]),
  };
  const g = new THREE.Group(); g.name = o.name || "rowHouse";
  const ud = { footprint: { w, d }, windows: [M.lit], lamps: [], door: null, colliders: [{ x: 0, z: 0, w, d }] };
  const rise = 0.185;
  let yp = 0, gH;
  if (ground === "stoop") { yp = (o.steps ?? 6) * rise; gH = 3.45; }
  else if (isStore) gH = o.groundH ?? 4.3;
  else { yp = 0.37; gH = 3.3; }
  const fy = [yp];
  for (let i = 1; i <= floors; i++) fy.push(fy[i - 1] + (i === 1 ? gH : (o.floorH ?? 3.05)));
  const roofY = fy[floors] + 0.25, H = roofY + (o.cornice ? 0.85 : 0.6);
  const nb = o.bays ?? (w < 6.8 ? 2 : w < 9.6 ? 3 : 4);
  const bx = (i) => -w / 2 + (i + 0.5) * w / nb;
  const ww = Math.min(1.12, w / nb - 0.85);
  const styles = []; for (let i = 0; i <= floors; i++) styles.push(o.headStyle ?? (r() < 0.5 ? "arch" : "lintel"));
  const litP = o.lit ?? 0.42;
  let acLeft = r() < 0.7 ? 1 + Math.floor(r() * 2) : 0;

  const front = makeFace(g, "front", w, d);
  const holes = [], units = [];
  const dress = (u, upper) => {
    u.lit = r() < litP;
    const cr = r();
    u.curtain = cr < 0.28 ? "drapes" : cr < 0.5 ? "blind" : cr < 0.6 ? "cafe" : null;
    u.curtainCol = u.curtain === "drapes" ? mix(vary(pick(CURTAINS), r, { h: 6, s: 0.05, l: 0.05 }), P.flour, 0.25) : vary(pick(BLINDS), r, { h: 4, s: 0.04, l: 0.04 });
    u.blindAmt = 0.25 + r() * 0.45;
    if (upper && r() < (o.plants ?? 0.16)) u.box = true;
    else if (upper && acLeft > 0 && r() < 0.25) { u.ac = true; acLeft--; }
    return u;
  };
  // --- upper floors
  const feBays = o.fireEscape ? [0, Math.min(1, nb - 1)] : [];
  for (let i = 1; i < floors; i++) for (let b = 0; b < nb; b++) {
    const st = styles[i], u = { x: bx(b), y: fy[i] + 0.82, w: ww, h: st === "arch" ? 1.98 : 1.8, arch: st === "arch" ? 0.24 : 0, head: st, key: r() < 0.4, floor: i, bay: b };
    dress(u, !feBays.includes(b));
    holes.push(u); units.push(u);
  }
  // --- ground floor
  let doorSpec = null, stoopDepth = 0, shopSpec = null, resSpec = null;
  if (ground === "stoop") {
    const db = o.stoopSide < 0 ? 0 : o.stoopSide > 0 ? nb - 1 : Math.floor((nb - 1) / 2);
    const st0 = o.parlourHead ?? (r() < 0.5 ? "hood" : "arch");
    for (let b = 0; b < nb; b++) {
      if (b === db) continue;
      const u = { x: bx(b), y: yp + 0.6, w: ww + 0.06, h: st0 === "arch" ? 2.45 : 2.3, arch: st0 === "arch" ? 0.42 : 0, head: st0, pediment: r() < 0.4, floor: 0, bay: b, meet: 0.55 };
      dress(u, false); holes.push(u); units.push(u);
      const bw = { x: bx(b), y: 0.22, w: ww - 0.05, h: Math.min(0.72, yp - 0.4), basement: true, lit: r() < 0.3, head: "none", panes: 2 };
      holes.push(bw); units.push(bw);
    }
    doorSpec = { x: bx(db), y: yp, w: 1.3, h: 3.0, arch: st0 === "arch" ? 0.5 : 0, kind: o.door ?? (r() < 0.55 ? "double" : "panel"), transom: 0.55, glassTop: r() < 0.5, lit: r() < 0.5 };
    holes.push(doorSpec);
  } else if (isStore) {
    const side = o.stoopSide < 0 ? -1 : 1;
    const hasRes = o.resDoor ?? true;
    let sx0 = -w / 2 + 0.45, sx1 = w / 2 - 0.45, rdx = 0;
    if (hasRes) { rdx = side * (w / 2 - 0.42 - 0.65); if (side > 0) sx1 = rdx - 0.65 - 0.42; else sx0 = rdx + 0.65 + 0.42; }
    const sh = gH - 0.85;
    shopSpec = { x: (sx0 + sx1) / 2, y: 0, w: sx1 - sx0, h: sh, x0: sx0, x1: sx1 };
    holes.push(shopSpec);
    if (hasRes) {
      const ry = (o.resSteps ?? 1) * rise;
      resSpec = { x: rdx, y: ry, w: 1.25, h: Math.min(3.0, gH - 0.95 - ry + 0.6), kind: o.door ?? "panel", transom: 0.5, lit: r() < 0.6, recess: 0.24 };
      holes.push(resSpec);
    }
  } else {
    const db = o.stoopSide < 0 ? 0 : o.stoopSide > 0 ? nb - 1 : Math.floor((nb - 1) / 2);
    for (let b = 0; b < nb; b++) {
      if (b === db) continue;
      const u = { x: bx(b), y: yp + 0.85, w: ww, h: 1.85, head: styles[0], arch: styles[0] === "arch" ? 0.24 : 0, floor: 0, bay: b };
      dress(u, false); holes.push(u); units.push(u);
    }
    doorSpec = { x: bx(db), y: yp, w: 1.2, h: 2.75, kind: o.door ?? "panel", transom: 0.45, lit: r() < 0.5, glassTop: true };
    holes.push(doorSpec);
  }
  // --- Maya-style plant
  if (o.mayaWindow) {
    const u = units.find((q) => q.floor === o.mayaWindow.floor && q.bay === o.mayaWindow.bay);
    if (u) { u.pot = true; u.box = false; u.ac = false; u.lit = true; u.curtain = "drapes"; u.curtainCol = P.flowerYellow; ud.mayaWindow = { x: u.x, y: u.y + 0.3, z: d / 2 + 0.06 }; }
  }
  // --- front wall
  if (ground === "stoop") {
    band(front, M.stone, w, 0, yp, holes);
    band(front, M.wall, w, yp, H, holes);
    for (const y of [0.42, 0.78]) course(front, y, 0.025, 0.004, P.ramp("brickBrown", 7)[1], -w / 2, w / 2, holes, 0.05);
    course(front, yp + 0.04, 0.14, 0.07, S.sill, -w / 2, w / 2, holes, 0.02);
  } else {
    band(front, M.wall, w, 0, H, holes);
    if (!isStore) course(front, 0.3, 0.6, 0.04, P.ramp("concrete", 7)[3], -w / 2, w / 2, holes, 0.0);
  }
  for (let i = 1; i < floors; i++) course(front, fy[i] + 0.05, 0.12, 0.05, S.sill, -w / 2, w / 2, holes, 0.15);
  // --- shell: party walls, back, roof
  const sideH = H - 0.2, cope0 = P.ramp("concrete", 7)[4];
  const leftHoles = [];
  if (o.corner) {
    const right = makeFace(g, "right", w, d);
    const L = d - 2 * T, nsb = Math.max(2, Math.round(L / 2.8));
    const sideHoles = [];
    for (let i = 1; i < floors; i++) for (let b = 0; b < nsb; b++) {
      const u = { x: -L / 2 + 1.0 + b * (L - 2.0) / Math.max(1, nsb - 1), y: fy[i] + 0.82, w: ww, h: styles[i] === "arch" ? 1.98 : 1.8, arch: styles[i] === "arch" ? 0.24 : 0, head: styles[i], key: r() < 0.4 };
      dress(u, true); sideHoles.push(u); windowUnit(right, M, u, S);
    }
    if (isStore) for (const sx of [-L / 2 + 1.0, -L / 2 + 2.6]) {
      const u = { x: sx, y: 0.6, w: 1.25, h: gH - 1.75, side: true };
      sideHoles.push(u);
      put(right, new THREE.PlaneGeometry(u.w, u.h), store.glass ?? M.shop, u.x, u.y + u.h / 2, -0.12);
      const fr = new THREE.Shape(outline(u, -0.015)); fr.holes.push(new THREE.Path(outline(u, 0.07)));
      put(right, zExtrude(fr, -0.2, -0.06), S.shopFrame);
      box(right, 0.05, u.h, 0.08, S.shopFrame, u.x, u.y + u.h / 2, -0.1);
      rbox(right, u.w + 0.2, 0.08, 0.24, 0.012, S.sill, u.x, u.y - 0.04, 0.0);
    }
    band(right, M.wall, L, 0, H, sideHoles);
    for (let i = 1; i < floors; i++) course(right, fy[i] + 0.05, 0.12, 0.05, S.sill, -L / 2 - T, L / 2 + T, sideHoles, 0.15);
    if (o.cornice) { cornice(right, -L / 2 - T - 0.55, L / 2 + T, H - 0.72, o.corniceCol ?? trim, { consoles: true }); box(right, L + 2 * T, 0.36, 0.05, o.corniceCol ?? trim, 0, H - 0.9, 0.01); }
    else box(right, L + 2 * T + 0.08, 0.12, T + 0.1, cope0, 0, H + 0.06, -T / 2 + 0.05);
  } else box(g, T, sideH, d - 2 * T, M.wall, w / 2 - T / 2, sideH / 2, 0);
  box(g, T, sideH, d - 2 * T, M.wall, -w / 2 + T / 2, sideH / 2, 0);
  box(g, w, sideH, T, M.wall, 0, sideH / 2, -d / 2 + T / 2);
  box(g, w - 2 * T + 0.02, 0.2, d - 2 * T + 0.02, P.roofTar, 0, roofY - 0.1, 0);
  const cope = P.ramp("concrete", 7)[4];
  box(g, T + 0.08, 0.07, d, cope, -w / 2 + T / 2, sideH + 0.035, 0);
  if (!o.corner) box(g, T + 0.08, 0.07, d, cope, w / 2 - T / 2, sideH + 0.035, 0);
  box(g, w, 0.07, T + 0.08, cope, 0, sideH + 0.035, -d / 2 + T / 2);
  // roof furniture
  const chx = (r() < 0.5 ? -1 : 1) * (w / 2 - 0.62);
  box(g, 0.95, 1.5, 0.62, M.wall, chx, roofY + 0.75, -d / 4);
  box(g, 1.05, 0.08, 0.72, cope, chx, roofY + 1.52, -d / 4);
  for (const k of [-0.22, 0.22]) cyl(g, 0.09, 0.11, 0.38, 12, P.ramp("coatRust", 7)[4], chx + k, roofY + 1.75, -d / 4);
  box(g, 1.0, 0.75, 1.2, P.ramp("steelDark", 7)[4], -chx * 0.4, roofY + 0.37, -d / 3);
  cyl(g, 0.07, 0.07, 0.8, 10, P.ramp("steel", 7)[3], w * 0.15, roofY + 0.4, d / 6);
  if (r() < 0.5) { rod(g, [w * 0.2, roofY, -d / 6], [w * 0.2, roofY + 2.2, -d / 6], 0.02, M.iron, 6); for (const [ly, lw] of [[2.0, 1.1], [1.7, 0.8], [1.4, 0.5]]) rod(g, [w * 0.2 - lw / 2, roofY + ly, -d / 6], [w * 0.2 + lw / 2, roofY + ly, -d / 6], 0.01, M.iron, 4); }
  // --- cornice / parapet
  if (o.cornice) {
    cornice(front, -w / 2, w / 2 + (o.corner ? 0.55 : 0), H - 0.72, o.corniceCol ?? trim, {});
    box(front, w, 0.36, 0.05, o.corniceCol ?? trim, 0, H - 0.9, 0.01);
  } else {
    box(front, w + (o.corner ? 0.08 : 0), 0.12, T + 0.1, cope, 0, H + 0.06, -T / 2 + 0.05);
    course(front, H - 0.5, 0.18, 0.05, S.sill, -w / 2, w / 2);
  }
  // --- windows
  for (const u of units) {
    if (u.basement) {
      windowUnit(front, M, { ...u, recess: 0.12, panes: 2, sillCol: P.ramp("brickBrown", 7)[3] }, S);
      grate(front, M, u);
    } else windowUnit(front, M, u, S);
  }
  // --- ground floor entry
  const zf = d / 2;
  if (ground === "stoop") {
    doorUnit(front, M, doorSpec, S);
    const sw = 1.75;
    // door surround: pilasters and a hood on consoles
    for (const s of [-1, 1]) box(front, 0.2, doorSpec.h - 0.1, 0.08, S.sill, doorSpec.x + s * (doorSpec.w / 2 + 0.1), doorSpec.y + (doorSpec.h - 0.1) / 2, 0.03);
    if (!doorSpec.arch) {
      box(front, doorSpec.w + 0.6, 0.24, 0.16, S.sill, doorSpec.x, doorSpec.y + doorSpec.h + 0.14, 0.06);
      box(front, doorSpec.w + 0.78, 0.08, 0.3, S.sill, doorSpec.x, doorSpec.y + doorSpec.h + 0.3, 0.12);
    } else archHead(front, doorSpec, S.sill, 0.24);
    stoopDepth = stoop(front, M, S, { x: doorSpec.x, top: yp, n: o.steps ?? 6, w: sw, wobble: o.wobble != null ? (o.steps ?? 6) - o.wobble : -1, lamps: o.newelLamps === false ? null : ud.lamps });
    if (o.number && !o.noNumber) {
      const nm = signMat(String(o.number), { bg: P.trimCharcoal, fg: P.leafGold, aspect: 1.6, border: false, size: 90 });
      put(front, new THREE.PlaneGeometry(0.42, 0.26), nm, doorSpec.x, doorSpec.y + doorSpec.h - 0.27, -0.25);
      ud.windows.push(nm);
    }
    ud.door = { x: doorSpec.x, z: zf + stoopDepth + 0.35 };
    ud.colliders.push({ x: doorSpec.x, z: zf + stoopDepth / 2, w: sw + 0.5, d: stoopDepth });
    // low iron railing guarding the basement windows
    for (let b = 0; b < nb; b++) {
      if (Math.abs(bx(b) - doorSpec.x) < 0.1) continue;
      const x0 = bx(b) - w / nb / 2 + 0.1, x1 = bx(b) + w / nb / 2 - 0.1;
      const ax0 = Math.max(x0, doorSpec.x < bx(b) ? doorSpec.x + sw / 2 + 0.3 : x0), ax1 = Math.min(x1, doorSpec.x > bx(b) ? doorSpec.x - sw / 2 - 0.3 : x1);
      const rz = 0.75;
      rod(front, [ax0, 0.9, rz], [ax1, 0.9, rz], 0.018, M.iron, 6);
      rod(front, [ax0, 0.12, rz], [ax1, 0.12, rz], 0.012, M.iron, 6);
      for (let x = ax0; x <= ax1 + 1e-3; x += 0.12) { rod(front, [x, 0, rz], [x, 0.92, rz], 0.009, M.iron, 5); put(front, new THREE.ConeGeometry(0.018, 0.07, 5), M.iron, x, 0.96, rz); }
      for (const x of [ax0, ax1]) rod(front, [x, 0.9, rz], [x, 0.9, 0.02], 0.016, M.iron, 6);
      ud.colliders.push({ x: (ax0 + ax1) / 2, z: zf + rz / 2, w: ax1 - ax0, d: rz });
    }
  } else if (isStore) {
    const sign = store.name ? signMat(store.name, { bg: store.signBg ?? S.shopFrame, fg: store.signFg ?? P.leafGold, aspect: (shopSpec.w - 0.3) / 0.58, glow: store.signGlow ?? 0.6 }) : null;
    if (sign) ud.windows.push(sign);
    const sfOpts = {
      x0: shopSpec.x0, x1: shopSpec.x1, h: shopSpec.h, sign, shutter: ground === "shuttered",
      awningCol: ground === "store" && store.awning != null ? store.awning : null, stripe: store.stripe ?? null, awningDepth: store.awningDepth,
      glass: store.glass, back: store.back, interior: store.interior, entryX: store.entry != null ? shopSpec.x + store.entry * (shopSpec.w / 2 - 0.75) : undefined,
      ix0: -w / 2 + T, ix1: w / 2 - T, openRight: !!o.corner, fascia: store.fascia, wallCol: store.wallCol, floorCol: store.floorCol, tubes: store.tubes,
      bulk: store.bulk, frame: store.frame, depth: store.depth,
    };
    if (resSpec) { if (resSpec.x > 0) sfOpts.ix1 = resSpec.x - 0.72; else sfOpts.ix0 = resSpec.x + 0.72; }
    shopfront(front, M, S, sfOpts);
    const ex = sfOpts.entryX ?? shopSpec.x;
    ud.shopDoor = { x: ex, z: zf + 0.4 };
    ud.door = ud.shopDoor;
    if (store.glass) ud.windows.push(store.glass);
    if (resSpec) {
      doorUnit(front, M, resSpec, S);
      const n = o.resSteps ?? 1;
      let dep = 0.4;
      if (n > 1) dep = stoop(front, M, S, { x: resSpec.x, top: resSpec.y, n, w: 1.35, run: 0.3, land: 0.55, cheeks: false, wobble: o.wobble != null ? n - o.wobble : -1 });
      else box(front, 1.5, resSpec.y, 0.4, P.ramp("concrete", 7)[4], resSpec.x, resSpec.y / 2, 0.2);
      lantern(front, M, resSpec.x, resSpec.y + resSpec.h + 0.16, 0.24, ud.lamps);
      if (o.number) {
        const nm = signMat(String(o.number), { bg: P.trimCharcoal, fg: P.leafGold, aspect: 1.6, border: false, size: 90 });
        put(front, new THREE.PlaneGeometry(0.62, 0.38), nm, resSpec.x, resSpec.y + resSpec.h - 0.25, -0.25);
        ud.windows.push(nm);
      }
      // buzzer panel
      const bzx = resSpec.x + (resSpec.x > 0 ? 1 : -1) * 0.8;
      rbox(front, 0.14, 0.26, 0.03, 0.01, P.steel, bzx, resSpec.y + 1.35, 0.015);
      for (let k = 0; k < 4; k++) cyl(front, 0.012, 0.012, 0.02, 8, P.trimCharcoal, bzx, resSpec.y + 1.27 + k * 0.05, 0.035, PI / 2);
      ud.resDoor = { x: resSpec.x, z: zf + dep + 0.35 };
      ud.colliders.push({ x: resSpec.x, z: zf + dep / 2, w: 1.6, d: dep });
      if (ground === "shuttered" || o.mainDoor === "res") ud.door = ud.resDoor;
    }
  } else {
    doorUnit(front, M, doorSpec, S);
    box(front, 1.6, 0.185, 0.75, M.stone, doorSpec.x, 0.0925, 0.37);
    box(front, 1.6, 0.185, 0.4, M.stone, doorSpec.x, 0.2775, 0.2);
    lantern(front, M, doorSpec.x + 0.95, doorSpec.y + 2.0, 0.26, ud.lamps);
    ud.door = { x: doorSpec.x, z: zf + 1.05 };
  }
  // --- downpipe, fire escape
  const pipeSide = o.pipeSide ?? (o.stoopSide > 0 ? -1 : 1);
  if (!(o.corner && pipeSide > 0)) downpipe(front, pipeSide * (w / 2 - 0.1), 0.02, H - 0.85, o.pipeCol ?? P.ramp("trimCharcoal", 7)[4]);
  if (o.fireEscape) {
    const x0 = bx(0) - ww / 2 - 0.35, x1 = bx(Math.min(1, nb - 1)) + ww / 2 + 0.35;
    fireEscape(front, M, { x0, x1, levels: fy.slice(1, floors).map((y) => y + 0.12) });
  }
  // --- extras
  const ctx = { g, front, M, S, r, w, d, zf, H, fy, gH, ud, roofY, holes, units, shop: shopSpec, res: resSpec };
  if (o.extras) o.extras(ctx);
  g.userData = ud;
  const out = bake(g, { name: g.name });
  for (const x of ctx.keepLater || []) out.add(x);
  ud.windows = [...new Set(ud.windows)].filter((m) => out.children.some((c) => c.material === m));
  out.userData = { ...ud };
  return out;
}

// ------------------------------------------------------------------ named shopfronts

function breadLoaf(g, kind, x, y, z, r, ry = 0, seg = 14) {
  const crust = P.ramp("brickOchre", 7)[2 + Math.floor(r() * 3)];
  if (kind === 0) sph(g, 0.1, crust, x, y + 0.06, z, 1, 0.62, 1, seg);
  else if (kind === 1) { const o = put(g, new THREE.CapsuleGeometry(0.035, 0.46, seg > 10 ? 4 : 2, seg > 10 ? 10 : 6), crust, x, y + 0.035, z, 0, ry, PI / 2); o.rotation.order = "YXZ"; }
  else sph(g, 0.08, crust, x, y + 0.05, z, 1.9, 0.62, 1, seg).rotation.set(0, ry, 0);
  if (kind !== 1 && seg > 10) for (let k = -1; k <= 1; k++) box(g, 0.02, 0.006, 0.1, P.ramp("furCream", 7)[4], x + k * 0.04, y + 0.12 - Math.abs(k) * 0.015, z, 0, ry + 0.5, 0);
}

function bakeryInterior(R) {
  const { g, x0, x1, z1, r } = R, xm = (x0 + x1) / 2;
  // bread wall: shelves of loaves and baskets
  for (const [i, y] of [0.95, 1.5, 2.05].entries()) {
    box(g, x1 - x0 - 0.8, 0.04, 0.4, P.ramp("barkBrown", 7)[4], xm, y, z1 + 0.25);
    for (let x = x0 + 0.6; x < x1 - 0.6; x += 0.3) breadLoaf(g, (i + Math.floor(x * 3)) % 3, x, y + 0.02, z1 + 0.25, r, 0.3, 7);
  }
  // glass-fronted counter with pastries
  const cx0 = x0 + 0.8, cx1 = x1 - 1.6;
  rbox(g, cx1 - cx0, 0.95, 0.65, 0.02, P.ramp("trimWhite", 7)[4], (cx0 + cx1) / 2, 0.475, -1.9);
  for (let x = cx0 + 0.2; x < cx1 - 0.15; x += 0.2) sph(g, 0.06, [P.leafGold, P.flowerPink, P.brickOchre, P.flour][Math.floor(r() * 4)], x, 1.0, -1.9, 1, 0.6, 1, 8);
  rbox(g, 1.2, 1.0, 0.6, 0.02, P.ramp("awningGreen", 7)[3], x1 - 0.9, 0.5, -2.4);
}

function laundromatInterior(R) {
  const { g, M, x0, x1, z1 } = R;
  const white = P.ramp("trimWhite", 7)[4], chrome = P.ramp("steel", 7)[5];
  const n = Math.floor((x1 - x0 - 0.6) / 0.78);
  for (let k = 0; k < n; k++) {
    const x = x0 + 0.5 + k * 0.78;
    for (const [y, rr] of [[0.5, 0.21], [1.38, 0.2]]) {
      const z = z1 + 0.42;
      rbox(g, 0.72, 0.86, 0.75, 0.03, y < 1 ? white : P.ramp("steel", 7)[4], x, y, z);
      put(g, new THREE.TorusGeometry(rr, 0.035, 6, 20), chrome, x, y - 0.02, z + 0.39);
      put(g, new THREE.CircleGeometry(rr - 0.01, 24), M.dark, x, y - 0.02, z + 0.378);
      box(g, 0.6, 0.08, 0.02, P.ramp("trimCharcoal", 7)[3], x, y + 0.34, z + 0.38);
      sph(g, 0.02, P.questTeal, x + 0.22, y + 0.34, z + 0.39, 1, 1, 1, 6);
    }
  }
  // folding table and plastic chairs
  rbox(g, 2.2, 0.06, 0.7, 0.02, P.trimWhite, (x0 + x1) / 2, 0.85, -1.7);
  for (const dx of [-0.95, 0.95]) box(g, 0.05, 0.85, 0.6, P.steel, (x0 + x1) / 2 + dx, 0.425, -1.7);
  for (let k = 0; k < 4; k++) {
    const cx = x0 + 0.8 + k * 0.6;
    rbox(g, 0.42, 0.05, 0.42, 0.02, [P.awningBlue, P.coatMustard, P.coatTeal][k % 3], cx, 0.45, -0.85);
    rbox(g, 0.42, 0.42, 0.05, 0.02, [P.awningBlue, P.coatMustard, P.coatTeal][k % 3], cx, 0.7, -1.05);
    for (const dx of [-0.17, 0.17]) box(g, 0.025, 0.45, 0.025, P.steel, cx + dx, 0.22, -0.85);
  }
  // laundry carts
  rbox(g, 0.6, 0.45, 0.45, 0.03, P.awningBlue, x1 - 0.9, 0.7, -1.0);
  for (const dx of [-0.25, 0.25]) box(g, 0.03, 0.5, 0.03, P.steel, x1 - 0.9 + dx, 0.25, -1.0);
}

function groceryInterior(R) {
  defaultInterior(R);
  const { g, x0, r } = R;
  // aisle gondola + drinks cooler glow
  for (const y of [0.4, 0.9, 1.4]) {
    box(g, 0.6, 0.04, 2.0, P.ramp("trimWhite", 7)[3], x0 + 1.4, y, -2.2);
    for (let z = -3.1; z < -1.3; z += 0.15) { const bh = 0.15 + r() * 0.15; box(g, 0.5, bh, 0.11, PRODUCTS[Math.floor(r() * PRODUCTS.length)], x0 + 1.4, y + 0.02 + bh / 2, z); }
  }
  box(g, 0.08, 1.6, 2.0, P.ramp("trimWhite", 7)[2], x0 + 1.4, 0.8, -2.2);
}

/** Wooden tiered stand of fruit crates, face-local. */
function fruitStand(f, r, x0, x1, z0 = 0.15) {
  const wood = P.ramp("barkBrown", 7), fruits = [P.awningRed, P.leafAutumn, P.flowerYellow, P.leafLime, P.coatPlum, P.leafGreen, P.coatRed];
  const L = x1 - x0;
  for (const x of [x0 + 0.05, x1 - 0.05, (x0 + x1) / 2]) for (const z of [z0 + 0.05, z0 + 0.95]) box(f, 0.05, z > z0 + 0.5 ? 0.5 : 0.95, 0.05, wood[2], x, z > z0 + 0.5 ? 0.25 : 0.475, z);
  const n = Math.max(2, Math.floor(L / 0.55));
  const cw = L / n;
  for (const [row, y, z] of [[0, 0.95, z0 + 0.25], [1, 0.52, z0 + 0.75]]) {
    for (let k = 0; k < n; k++) {
      const cx = x0 + (k + 0.5) * cw, tilt = 0.22;
      const crate = new THREE.Group(); crate.position.set(cx, y, z); crate.rotation.x = tilt; f.add(crate);
      box(crate, cw - 0.04, 0.03, 0.46, wood[4], 0, 0, 0);
      for (const s of [-1, 1]) { box(crate, cw - 0.04, 0.12, 0.02, wood[3 + (k % 2)], 0, 0.06, s * 0.23); box(crate, 0.02, 0.12, 0.46, wood[3], s * (cw / 2 - 0.03), 0.06, 0); }
      const fc = fruits[(k + row * 3) % fruits.length], fr = fc === P.coatPlum ? 0.028 : fc === P.leafAutumn || fc === P.awningRed || fc === P.coatRed ? 0.042 : 0.036;
      box(crate, cw - 0.1, 0.06, 0.4, P.ramp(fc, 7)[2], 0, 0.06, 0);
      for (let ix = 0; ix < Math.floor((cw - 0.1) / (fr * 2.2)); ix++) for (let iz = 0; iz < 4; iz++) {
        if (iz === 3) continue;
        const o = put(crate, new THREE.SphereGeometry(fr, 6, 4), vary(fc, r, { h: 5, s: 0.06, l: 0.07 }), -cw / 2 + 0.06 + fr + ix * fr * 2.2 + (iz % 2) * fr * 0.6, 0.09 + fr * 0.8, -0.16 + iz * 0.105);
        if (fc === P.flowerYellow) o.scale.set(1, 0.8, 1.25);
      }
    }
  }
}

/** A flame-shaped stain plume on a wall (face-local), rising from (x, y). */
function plume(f, x, y, z, w, h, col, seed = 1) {
  const pts = [], n = 8, half = (t) => w / 2 * (0.45 + 0.8 * t);
  for (let k = 0; k <= n; k++) { const t = k / n; pts.push(new V2(x + half(t) + Math.sin(t * 9 + seed) * 0.03, y + t * h * 0.8)); }
  for (let k = 1; k < 6; k++) { const u = 1 - k / 6; pts.push(new V2(x + (u * 2 - 1) * half(1) * 0.95, y + h * (0.8 + 0.2 * Math.abs(Math.sin(k * 2.3 + seed))))); }
  for (let k = n; k >= 0; k--) { const t = k / n; pts.push(new V2(x - half(t) + Math.sin(t * 7 + seed * 2) * 0.03, y + t * h * 0.8)); }
  put(f, new THREE.ShapeGeometry(new THREE.Shape(pts)), col, 0, 0, z);
}

/** A spray-painted tag: a rounded bubble with letter strokes over it (face-local, on z = 0). */
function graffiti(f, x, y, r, s = 1) {
  const tc = [P.neonPink, P.questTeal, P.flowerYellow, P.flour, P.leafLime][Math.floor(r() * 5)], bg = [P.coatPlum, P.awningBlue, P.trimCharcoal, P.coatRed][Math.floor(r() * 4)];
  const n = 4 + Math.floor(r() * 4), w = n * 0.16 * s + 0.2;
  rbox(f, w, 0.5 * s, 0.004, 0.14 * s, bg, x, y, 0.004);
  for (let j = 0; j < n; j++) {
    const sx = x - w / 2 + 0.16 + j * 0.16 * s;
    box(f, 0.04 * s, (0.26 + r() * 0.12) * s, 0.004, tc, sx, y + (r() - 0.5) * 0.05, 0.008, 0, 0, (r() - 0.5) * 0.7);
    if (j % 2) box(f, 0.14 * s, 0.035 * s, 0.004, tc, sx - 0.05, y + (0.08 - r() * 0.16) * s, 0.009, 0, 0, (r() - 0.5) * 0.4);
  }
  box(f, w * 0.9, 0.025 * s, 0.004, tc, x, y - 0.3 * s, 0.006, 0, 0, 0.05);
}

/** Marigold Bakery: a two-floor corner shop with a gold window, a day-old rack and the cinnamon vent. */
export function bakery({ seed = 7 } = {}) {
  const fog = mat("color", { color: mix(P.windowWarm, P.flour, 0.3), roughness: 0.3, transparent: true, opacity: 0.4, emissive: P.windowWarm, emissiveIntensity: 0 });
  fog.userData.base = 1.4; fog.userData.noShadow = true; fog.depthWrite = false;
  const back = mat("glow", { color: mix(P.windowWarm, P.amberScent, 0.35) });
  return rowHouse({
    name: "bakery", w: 10, d: 12, floors: 2, facade: "brick:brickOchre", trim: P.ramp("brickCream", 7)[5], ground: "store", seed, corner: true, resDoor: false,
    corniceCol: P.awningGreen, sillCol: P.ramp("brickCream", 7)[5], headCol: P.ramp("brickCream", 7)[4], headStyle: "arch", shopFrame: P.ramp("awningGreen", 7)[2],
    store: { name: "MARIGOLD BAKERY", awning: P.ramp("awningGreen", 7)[2], stripe: P.ramp("brickCream", 7)[6], signBg: P.ramp("awningGreen", 7)[1], signFg: P.leafGold, signGlow: 0.9, glass: fog, back, interior: bakeryInterior, entry: 0.55, awningDepth: 1.5, floorCol: P.ramp("brickCream", 7)[2], wallCol: P.ramp("brickCream", 7)[5], tubes: back },
    extras: ({ g, front, M, S, r, w, d, zf, ud }) => {
      // day-old bread rack beside the door
      const rx = ud.shopDoor.x - 1.5, wood = P.ramp("barkBrown", 7);
      const rack = new THREE.Group(); rack.position.set(rx, 0, 0.55); front.add(rack);
      for (const x of [-0.55, 0.55]) for (const z of [-0.2, 0.2]) box(rack, 0.05, 1.2, 0.05, wood[3], x, 0.6, z);
      for (const [k, y] of [0.35, 0.72, 1.08].entries()) {
        box(rack, 1.15, 0.03, 0.44, wood[4], 0, y, 0, 0.18);
        box(rack, 1.15, 0.06, 0.02, wood[3], 0, y + 0.04, 0.22);
        for (let i = 0; i < 4; i++) breadLoaf(rack, (i + k) % 3, -0.42 + i * 0.28, y + 0.02, -0.02 + (i % 2) * 0.06, r, 0.4 * (i % 2));
      }
      rbox(rack, 0.5, 0.32, 0.02, 0.01, P.trimCharcoal, 0, 1.42, 0.0);
      for (let k = 0; k < 3; k++) box(rack, 0.3 - k * 0.06, 0.02, 0.005, P.flour, -0.04, 1.5 - k * 0.07, 0.012);
      ud.colliders.push({ x: rx, z: zf + 0.55, w: 1.3, d: 0.6 });
      ud.breadRack = { x: rx, z: zf + 0.55 };
      // sandwich board
      const sb = new THREE.Group(); sb.position.set(ud.shopDoor.x + 1.1, 0, zf + 1.6); sb.rotation.y = 0.3; g.add(sb);
      for (const s of [-1, 1]) rbox(sb, 0.6, 0.9, 0.03, 0.01, P.ramp("awningGreen", 7)[2], 0, 0.45, s * 0.16, s * -0.18);
      for (let k = 0; k < 4; k++) box(sb, 0.4 - (k % 2) * 0.1, 0.03, 0.01, P.flour, 0, 0.7 - k * 0.12, 0.19, -0.18);
      // the alley side: cinnamon vent, back door, crates
      const left = makeFace(g, "left", w, d);
      const vx = -d / 2 + 1.6, vy = 1.7;
      rbox(left, 0.7, 0.55, 0.22, 0.02, P.ramp("steel", 7)[4], vx, vy, 0.11);
      for (let k = 0; k < 6; k++) box(left, 0.6, 0.02, 0.1, P.ramp("steel", 7)[2], vx, vy - 0.21 + k * 0.08, 0.23, 0.6);
      // a soft plume of grease and soot rising from the vent
      plume(left, vx, vy + 0.26, 0.004, 0.66, 0.55, mix(P.brickOchre, P.trimCharcoal, 0.3), 1);
      for (const [dx, l] of [[-0.18, 0.5], [0.05, 0.85], [0.22, 0.35]]) box(left, 0.025, l, 0.004, mix(P.brickOchre, P.trimCharcoal, 0.4), vx + dx, vy - 0.27 - l / 2, 0.004);
      ud.vent = { x: -w / 2 - 0.3, y: vy, z: vx };
      const bd = { x: -d / 2 + 3.6, y: 0.2, w: 1.0, h: 2.2, kind: "steel", col: P.ramp("awningGreen", 7)[1] };
      put(left, new THREE.PlaneGeometry(bd.w + 0.1, bd.h + 0.1), P.trimCharcoal, bd.x, bd.y + bd.h / 2, 0.001);
      rbox(left, bd.w, bd.h, 0.06, 0.01, bd.col, bd.x, bd.y + bd.h / 2, 0.03);
      box(left, bd.w - 0.1, 0.25, 0.01, P.steel, bd.x, bd.y + 0.2, 0.065);
      box(left, 1.4, 0.2, 0.6, P.ramp("concrete", 7)[4], bd.x, 0.1, 0.3);
      lantern(left, M, bd.x + 0.85, 2.3, 0.26, ud.lamps);
      downpipe(left, -d / 2 + 0.4, 0.02, 7.6, P.ramp("awningGreen", 7)[2]);
      for (let k = 0; k < 3; k++) rbox(left, 0.5, 0.3, 0.38, 0.02, [P.awningRed, P.awningBlue, P.awningRed][k], bd.x + 1.2 + (k === 2 ? 0.05 : 0), 0.15 + (k === 2 ? 0.3 : 0), 0.3 + (k === 1 ? 0.45 : 0));
      ud.backDoor = { x: -w / 2 - 0.9, z: bd.x };
    },
  });
}

/** Maya's building: a narrow 4-floor walk-up over a shuttered store, wobbly third step, heavy door. */
export function wrenStreet44({ seed = 44 } = {}) {
  return rowHouse({
    name: "wren44", w: 6.4, d: 11, floors: 4, facade: "brick:brickCream", trim: P.trimWhite, ground: "shuttered", stoopSide: 1, resSteps: 4, wobble: 3,
    door: "steel", doorCol: P.ramp("coatTeal", 7)[2], number: 44, mayaWindow: { floor: 2, bay: 0 }, seed, headStyle: "lintel", corniceCol: P.ramp("coatTeal", 7)[2],
    sillCol: P.ramp("brickOchre", 7)[5], headCol: P.ramp("brickOchre", 7)[3], store: { fascia: P.ramp("coatTeal", 7)[2] }, plants: 0.2, groundH: 4.1,
  });
}

/** SUDS Laundromat: two floors over a laundromat with a row of round washer doors and a side dryer vent. */
export function laundromat({ seed = 31 } = {}) {
  return rowHouse({
    name: "laundromat", w: 8.6, d: 12, floors: 2, facade: "brick:brickPlum", trim: P.trimWhite, ground: "store", seed, stoopSide: 1, headStyle: "lintel",
    shopFrame: P.ramp("awningBlue", 7)[2], corniceCol: P.ramp("trimWhite", 7)[3],
    store: { name: "SUDS LAUNDROMAT", awning: P.awningBlue, stripe: P.trimWhite, signBg: P.ramp("awningBlue", 7)[2], signFg: P.trimWhite, interior: laundromatInterior, entry: -1, floorCol: P.ramp("trimWhite", 7)[2], wallCol: P.ramp("questTeal", 7)[5] },
    extras: ({ g, M, w, d, ud }) => {
      const left = makeFace(g, "left", w, d);
      const vx = 0.4, vy = 0.5;
      cyl(left, 0.07, 0.07, 0.12, 14, P.steel, vx, vy, 0.06, PI / 2);
      const hood = rbox(left, 0.26, 0.24, 0.16, 0.02, P.ramp("steel", 7)[4], vx, vy, 0.14);
      hood.rotation.x = 0.0;
      box(left, 0.22, 0.2, 0.01, P.ramp("steel", 7)[2], vx, vy - 0.03, 0.215, 0.35);
      put(left, new THREE.PlaneGeometry(0.6, 0.7), mix(P.brickPlum, P.flour, 0.35), vx, vy + 0.3, 0.004);
      ud.dryerVent = { x: -w / 2 - 0.25, y: vy, z: vx };
      downpipe(left, -d / 2 + 0.5, 0.02, 6.8, P.ramp("trimCharcoal", 7)[4]);
    },
  });
}

/** Delancey Deli & Grocery: a corner grocery with fruit crates under the awning. */
export function grocery({ seed = 12 } = {}) {
  return rowHouse({
    name: "grocery", w: 9.4, d: 12, floors: 2, facade: "brick:brickRed", trim: P.ramp("brickCream", 7)[5], ground: "store", seed, corner: true, resDoor: false, headStyle: "arch",
    shopFrame: P.ramp("coatTeal", 7)[2], corniceCol: P.ramp("coatTeal", 7)[2],
    store: { name: "DELANCEY DELI & GROCERY", awning: P.awningRed, stripe: P.ramp("brickCream", 7)[6], signBg: P.ramp("coatTeal", 7)[1], signFg: P.coatMustard, interior: groceryInterior, entry: 0.7, awningDepth: 1.6 },
    extras: ({ front, r, w, ud, zf }) => {
      fruitStand(front, r, -w / 2 + 0.7, 0.6, 0.12);
      ud.colliders.push({ x: (-w / 2 + 0.7 + 0.6) / 2, z: zf + 0.65, w: 0.6 + w / 2 - 0.7, d: 1.1 });
      const wood = P.ramp("barkBrown", 7);
      for (let k = 0; k < 3; k++) {
        const bx2 = 0.95 + k * 0.4;
        lathe(front, [[0, 0], [0.13, 0], [0.16, 0.34], [0, 0.34]], P.ramp("steel", 7)[3], bx2, 0, 0.35, 14);
        for (let j = 0; j < 6; j++) {
          const a = j / 6 * PI * 2;
          rod(front, [bx2, 0.2, 0.35], [bx2 + Math.cos(a) * 0.12, 0.62 + r() * 0.15, 0.35 + Math.sin(a) * 0.12], 0.008, P.leafGreen, 4);
          sph(front, 0.05, [P.flowerPink, P.flowerYellow, P.flowerViolet, P.awningRed][(j + k) % 4], bx2 + Math.cos(a) * 0.12, 0.66 + r() * 0.15, 0.35 + Math.sin(a) * 0.12, 1, 0.8, 1, 8);
        }
      }
      box(front, 0.5, 0.25, 0.4, wood[3], w / 2 - 0.9, 0.125, 0.4);
    },
  });
}

// ------------------------------------------------------------------ clapboard house

/** A Peralta Street wooden house: gable roof, front porch, shutters; Errol's sags and is for sale. */
export function clapboardHouse({ color = "clapboardBlue", seed = 1, forSale = false, porch = true, sagging = false, w = 7.4, d = 9, floors = 2, fence = true, trim = P.trimWhite, shutterCol = null, porchLight = false } = {}) {
  const r = rng(seed * 4241 + 7);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const M = { wall: mat("clapboard:" + color), shingle: mat("shingles:roofShingle"), brick: mat("brick:brickRed"), lit: litGlass(), dark: darkGlass(), iron: ironMat(), glow: lampGlow(), stone: stoneMat() };
  const S = { r, trim, sill: trim, head: trim, door: pick([P.coatRed, P.awningGreen, P.coatNavy, P.coatMustard, P.trimWhite]) };
  const shut = shutterCol ?? pick([P.ramp("awningGreen", 7)[1], P.trimCharcoal, P.ramp("coatNavy", 7)[2], P.ramp("coatRed", 7)[2]]);
  const g = new THREE.Group(); g.name = "clapboardHouse";
  const ud = { footprint: { w, d }, windows: [M.lit], lamps: [], door: null, colliders: [{ x: 0, z: 0, w, d }] };
  const fl = 0.7, fh = 2.8, Ye = fl + floors * fh - (floors > 1.6 ? 0 : 0.6), pitch = 0.68;
  const Yr = Ye + (w / 2) * Math.tan(pitch);
  const front = makeFace(g, "front", w, d), back = makeFace(g, "back", w, d), right = makeFace(g, "right", w, d), left = makeFace(g, "left", w, d);
  const doorX = (r() < 0.5 ? -1 : 1) * (w / 2 - 1.5);
  const winX = doorX > 0 ? -w / 4 : w / 4;
  const dressW = (u) => { u.lit = r() < 0.4; const c = r(); u.curtain = c < 0.35 ? "drapes" : c < 0.6 ? "blind" : c < 0.75 ? "cafe" : null; u.curtainCol = pick(CURTAINS); u.panes = 6; u.head = "casing"; u.trim = trim; u.sillCol = trim; u.shutters = shut; return u; };
  const fHoles = [];
  const dspec = { x: doorX, y: fl, w: 1.0, h: 2.3, kind: "panel", glassTop: true, lit: r() < 0.5, recess: 0.18, trim };
  fHoles.push(dspec);
  fHoles.push(dressW({ x: winX - 0.7, y: fl + 0.85, w: 0.95, h: 1.6 }), dressW({ x: winX + 0.7, y: fl + 0.85, w: 0.95, h: 1.6 }));
  for (let b = 0; b < 2; b++) fHoles.push(dressW({ x: (b ? 1 : -1) * w / 4, y: fl + fh + 0.75, w: 0.92, h: 1.55 }));
  const wallH = Ye - fl;
  band(front, M.wall, w, fl, Ye, fHoles, 0, 0.2);
  for (const u of fHoles) if (u !== dspec) windowUnit(front, M, { ...u, recess: 0.1 }, S);
  doorUnit(front, M, dspec, S);
  for (const s of [-1, 1]) box(front, 0.13, dspec.h + 0.1, 0.04, trim, dspec.x + s * (dspec.w / 2 + 0.065), dspec.y + dspec.h / 2, 0.01);
  box(front, dspec.w + 0.4, 0.2, 0.05, trim, dspec.x, dspec.y + dspec.h + 0.1, 0.015);
  // gable with an attic window
  const gs = new THREE.Shape([new V2(-w / 2, 0), new V2(w / 2, 0), new V2(0, Yr - Ye)]);
  const att = { x: 0, y: 0.45, w: 0.62, h: 0.95, arch: 0.31 };
  gs.holes.push(new THREE.Path(outline(att)));
  put(front, zExtrude(gs, -0.2, 0, 8), M.wall, 0, Ye, 0);
  windowUnit(front, M, { ...att, y: Ye + 0.45, head: "none", panes: 1, lit: r() < 0.3, recess: 0.1, trim }, S);
  box(front, 0.8, 0.06, 0.12, trim, 0, Ye + 0.42, 0.04);
  put(back, zExtrude(new THREE.Shape([new V2(-w / 2, 0), new V2(w / 2, 0), new V2(0, Yr - Ye)]), -0.2, 0), M.wall, 0, Ye, 0);
  band(back, M.wall, w, fl, Ye, [dressW({ x: -w / 4, y: fl + 0.85, w: 0.9, h: 1.5 }), dressW({ x: w / 4, y: fl + fh + 0.75, w: 0.9, h: 1.45 })].map((u) => { windowUnit(back, M, { ...u, recess: 0.1 }, S); return u; }), 0, 0.2);
  for (const [face, sgn] of [[right, 1], [left, -1]]) {
    const L = d - 0.4, hs = [];
    for (const [x, y, hh] of [[-L / 4, fl + 0.85, 1.6], [L / 4, fl + 0.85, 1.6], [0, fl + fh + 0.75, 1.5]]) {
      const u = dressW({ x, y, w: 0.9, h: hh });
      if (sgn < 0 && x > 0 && y < 2) continue;
      hs.push(u); windowUnit(face, M, { ...u, recess: 0.1 }, S);
    }
    band(face, M.wall, L, fl, Ye, hs, 0, 0.2);
  }
  // corner boards, frieze, foundation
  for (const [x, z] of [[-w / 2, d / 2], [w / 2, d / 2], [-w / 2, -d / 2], [w / 2, -d / 2]]) box(g, 0.16, wallH + 0.05, 0.16, trim, x - Math.sign(x) * 0.06, fl + wallH / 2, z - Math.sign(z) * 0.06);
  box(front, w + 0.04, 0.22, 0.05, trim, 0, Ye - 0.11, 0.015);
  box(g, w + 0.06, fl, d + 0.06, M.brick, 0, fl / 2, 0);
  box(g, w + 0.12, 0.08, d + 0.12, trim, 0, fl + 0.04, 0);
  // roof: two shingled slabs with rows along the eave (own UVs), fascia, rakes, ridge, gutters
  const ov = 0.45, ovg = 0.35, slope = (w / 2 + ov) / Math.cos(pitch), rl = d + 2 * ovg;
  for (const s of [-1, 1]) {
    const geo = tiledBox(rl, 0.12, slope, 2.2);
    geo.rotateY(PI / 2);
    const m = put(g, geo, M.shingle, s * (w / 2 + ov) / 2, Ye - ov * Math.tan(pitch) + (w / 2 + ov) / 2 * Math.tan(pitch) + 0.065, 0, 0, 0, -s * pitch);
    m.userData.ownUV = true;
    box(g, 0.05, 0.2, rl, trim, s * (w / 2 + ov - 0.02), Ye - ov * Math.tan(pitch) + 0.02, 0);
    put(g, new THREE.CylinderGeometry(0.07, 0.07, rl, 10, 1, true, 0, PI), P.ramp("trimWhite", 7)[2], s * (w / 2 + ov + 0.05), Ye - ov * Math.tan(pitch) - 0.04, 0, PI / 2, 0, s > 0 ? 0 : PI);
    const ey = Ye - ov * Math.tan(pitch) - 0.08, dz = -d / 2 + 0.25;
    rod(g, [s * (w / 2 + ov + 0.05), ey, dz], [s * (w / 2 + 0.1), ey - 0.35, dz], 0.045, P.ramp("trimWhite", 7)[3], 10);
    cyl(g, 0.045, 0.045, ey - 0.35, 10, P.ramp("trimWhite", 7)[3], s * (w / 2 + 0.1), (ey - 0.35) / 2, dz);
    for (const zz of [d / 2 + ovg - 0.03, -d / 2 - ovg + 0.03]) {
      const rk = box(g, slope + 0.05, 0.22, 0.05, trim, s * (w / 2 + ov) / 2, Ye - ov * Math.tan(pitch) + (w / 2 + ov) / 2 * Math.tan(pitch) + 0.02, zz);
      rk.rotation.z = -s * pitch;
    }
  }
  box(g, 0.22, 0.12, rl + 0.02, P.ramp("roofShingle", 7)[2], 0, Yr + 0.17, 0);
  // chimney
  const chx = -(w / 2) * 0.55;
  box(g, 0.8, Yr - Ye + 2.2, 0.7, M.brick, chx, Ye + (Yr - Ye + 2.2) / 2 - 0.3, -d / 4);
  box(g, 0.92, 0.1, 0.82, P.ramp("concrete", 7)[4], chx, Ye + Yr - Ye + 1.85, -d / 4);
  // porch
  const pd = 2.3, zf = d / 2;
  let doorZ = zf + 0.6;
  if (porch) {
    const deckY = fl, py0 = deckY + 2.55;
    box(front, w + 0.1, 0.12, pd, P.ramp("steelDark", 7)[4], 0, deckY - 0.06, pd / 2);
    for (let z = 0.06; z < pd; z += 0.11) box(front, w + 0.08, 0.005, 0.006, P.ramp("steelDark", 7)[2], 0, deckY + 0.001, z);
    // lattice skirt
    put(front, new THREE.PlaneGeometry(w, deckY - 0.12), P.ramp("trimCharcoal", 7)[1], 0, (deckY - 0.12) / 2, pd - 0.06);
    for (let x = -w / 2; x < w / 2 - 0.5; x += 0.2) for (const s of [-1, 1]) {
      const hh = deckY - 0.16;
      box(front, 0.035, hh * 1.414, 0.012, trim, x + 0.25 + s * 0, hh / 2 + 0.02, pd - 0.04, 0, 0, s * PI / 4);
    }
    // steps
    const ns = 4, sr = deckY / ns, sw = 1.5;
    for (let k = 1; k < ns; k++) {
      const yk = deckY - k * sr, zc = pd + (k - 0.5) * 0.28;
      const tr = box(front, sw, 0.05, 0.3, P.ramp("steelDark", 7)[4], dspec.x, yk - 0.025, zc + 0.01);
      box(front, sw - 0.04, sr - 0.05, 0.02, trim, dspec.x, yk - sr / 2 - 0.02, zc + 0.13);
      if (sagging && k === 2) tr.rotation.set(0.04, 0, 0.03);
    }
    for (const s of [-1, 1]) {
      const geo = xExtrude([[0, 0], [ns * 0.28, 0], [0, deckY]], 0, 0.06);
      put(front, geo, trim, dspec.x + s * (sw / 2), 0, pd);
    }
    doorZ = zf + pd + (ns - 1) * 0.28 + 0.4;
    // posts, railing
    const sagA = sagging ? 0.05 : 0;
    const beamY = (x) => py0 - (sagging ? (w / 2 - x) * Math.tan(sagA * 0.5) : 0);
    const postXs = [-w / 2 + 0.15, dspec.x - sw / 2 - 0.08, dspec.x + sw / 2 + 0.08, w / 2 - 0.15];
    for (const x of postXs) {
      const ph = beamY(x) - deckY;
      const p = lathe(front, [[0.08, 0], [0.08, 0.18], [0.06, 0.22], [0.055, 0.3], [0.045, 0.5], [0.05, ph * 0.5], [0.045, ph - 0.5], [0.055, ph - 0.3], [0.07, ph - 0.12], [0.08, ph - 0.06], [0.08, ph], [0, ph]], trim, x, deckY, pd - 0.15, 16);
      if (sagging && x === postXs[0]) p.rotation.z = 0.025;
    }
    const runs = [[postXs[0], postXs[1]], [postXs[2], postXs[3]]];
    let bi = 0;
    for (const [a, b] of runs) {
      box(front, b - a - 0.12, 0.06, 0.1, trim, (a + b) / 2, deckY + 0.9, pd - 0.15);
      box(front, b - a - 0.12, 0.05, 0.07, trim, (a + b) / 2, deckY + 0.12, pd - 0.15);
      for (let x = a + 0.15; x < b - 0.1; x += 0.13) {
        bi++;
        if (sagging && bi === 9) continue;
        const bb = box(front, 0.04, 0.74, 0.04, trim, x, deckY + 0.51, pd - 0.15);
        if (sagging && bi === 14) bb.rotation.z = 0.12;
      }
    }
    for (const s of [-1, 1]) {
      const x = s < 0 ? -w / 2 + 0.15 : w / 2 - 0.15;
      box(front, 0.1, 0.06, pd - 0.3, trim, x, deckY + 0.9, (pd - 0.15) / 2);
      for (let z = 0.2; z < pd - 0.25; z += 0.13) box(front, 0.04, 0.74, 0.04, trim, x, deckY + 0.51, z);
    }
    // roof: tilted when sagging
    const pr = new THREE.Group();
    pr.position.set(w / 2, 0, 0); pr.rotation.z = sagging ? sagA * 0.5 : 0; front.add(pr);
    const pitchP = 0.2, prl = (pd + 0.35) / Math.cos(pitchP);
    box(pr, w + 0.1, 0.24, 0.16, trim, -w / 2, py0 + 0.12, pd - 0.15);
    box(pr, w + 0.1, 0.04, pd, P.ramp("clapboardBlue", 7)[5], -w / 2, py0 + 0.23, pd / 2);
    const prg = tiledBox(w + 0.5, 0.1, prl, 2.2);
    const pm = put(pr, prg, M.shingle, -w / 2, py0 + 0.35 + (pd + 0.35) / 2 * Math.tan(pitchP), (pd + 0.35) / 2 - 0.05, pitchP, 0, 0);
    pm.userData.ownUV = true;
    box(pr, w + 0.52, 0.18, 0.05, trim, -w / 2, py0 + 0.32, pd + 0.32);
    // porch light
    const ll = [];
    lantern(front, M, dspec.x + (dspec.x > 0 ? -0.85 : 0.85), fl + 1.9, 0.24, ll);
    ud.lamps.push(...ll);
    if (porchLight) {
      const pl = new THREE.PointLight(P.windowWarm, 0, 7, 2);
      pl.position.copy(toLocal(front, dspec.x + (dspec.x > 0 ? -0.85 : 0.85), fl + 1.95, 0.5));
      ud.lamps[ud.lamps.length - 1] = { light: pl, glow: M.glow, base: 2.5, col: P.windowWarm };
      ud._light = pl;
    }
    // rocking chair & mat
    const cx = winX, cz = 0.9;
    const ch = new THREE.Group(); ch.position.set(cx, deckY, cz); ch.rotation.y = 0.35; front.add(ch);
    const cw2 = P.ramp("barkBrown", 7)[3];
    box(ch, 0.55, 0.05, 0.5, cw2, 0, 0.45, 0);
    for (let k = 0; k < 5; k++) box(ch, 0.06, 0.6, 0.03, cw2, -0.22 + k * 0.11, 0.8, -0.25, -0.15);
    for (const s of [-1, 1]) { put(ch, new THREE.TorusGeometry(0.9, 0.025, 6, 16, 0.8), cw2, s * 0.25, 0.9, 0, 0, PI / 2, -PI / 2 - 0.4); box(ch, 0.05, 0.45, 0.05, cw2, s * 0.25, 0.25, 0.2); box(ch, 0.05, 0.45, 0.05, cw2, s * 0.25, 0.25, -0.2); box(ch, 0.05, 0.04, 0.5, cw2, s * 0.27, 0.68, 0); }
    box(front, 0.8, 0.012, 0.5, P.ramp("coatRust", 7)[3], dspec.x, deckY + 0.006, 0.45);
    ud.porch = { x: 0, z: zf + pd / 2 };
    ud.colliders.push({ x: 0, z: zf + pd / 2, w: w + 0.1, d: pd });
  } else {
    box(front, 1.4, fl, 0.9, M.stone, dspec.x, fl / 2, 0.45);
    lantern(front, M, dspec.x + 0.8, fl + 1.9, 0.24, ud.lamps);
    ud.porch = { x: dspec.x, z: zf + 0.5 };
    doorZ = zf + 1.2;
  }
  ud.door = { x: dspec.x, z: doorZ };
  // foundation shrubs
  const lv = P.ramp("leafGreen", 7);
  for (let k = 0; k < 7; k++) {
    const sx = -w / 2 + 0.4 + k * (w - 0.8) / 6;
    if (Math.abs(sx - dspec.x) < 1.1) continue;
    for (let j = 0; j < 3; j++) sph(g, 0.32 + r() * 0.15, lv[1 + Math.floor(r() * 4)], sx + (r() - 0.5) * 0.4, 0.35 + r() * 0.15, zf + (porch ? pd : 0) + 0.35 + r() * 0.2, 1, 0.85, 1, 10);
  }
  // front walk + picket fence
  const fz = zf + (porch ? pd : 0) + 3.2;
  box(g, 1.1, 0.04, fz - (doorZ - 0.4), P.ramp("concrete", 7)[4], dspec.x, 0.02, (fz + doorZ - 0.4) / 2);
  if (fence) {
    const picket = new THREE.Shape([new V2(-0.04, 0), new V2(0.04, 0), new V2(0.04, 0.88), new V2(0, 0.96), new V2(-0.04, 0.88)]);
    const x0 = -w / 2 - 0.8, x1 = w / 2 + 0.8;
    for (let x = x0; x <= x1; x += 0.15) {
      if (Math.abs(x - dspec.x) < 0.62) continue;
      const pk = put(g, zExtrude(picket, -0.012, 0.012, 1), trim, x, 0, fz);
      if (sagging && r() < 0.12) pk.rotation.z = (r() - 0.5) * 0.15;
    }
    for (const y of [0.25, 0.72]) for (const [a, b] of [[x0, dspec.x - 0.62], [dspec.x + 0.62, x1]]) box(g, b - a, 0.07, 0.035, trim, (a + b) / 2, y, fz - 0.03);
    for (const x of [x0, dspec.x - 0.66, dspec.x + 0.66, x1]) { box(g, 0.1, 1.1, 0.1, trim, x, 0.55, fz - 0.03); sph(g, 0.06, trim, x, 1.14, fz - 0.03, 1, 1, 1, 8); }
    ud.colliders.push({ x: (x0 + dspec.x - 0.62) / 2, z: fz, w: dspec.x - 0.62 - x0, d: 0.15 }, { x: (dspec.x + 0.62 + x1) / 2, z: fz, w: x1 - dspec.x - 0.62, d: 0.15 });
  }
  if (forSale) {
    const sm = signMat("FOR SALE", { bg: P.awningRed, fg: P.trimWhite, aspect: 1.6, size: 64 });
    const sx = dspec.x > 0 ? -w / 2 + 1.0 : w / 2 - 1.0, sz = fz - 1.0;
    box(g, 0.08, 1.3, 0.08, P.trimWhite, sx, 0.65, sz);
    box(g, 0.75, 0.06, 0.06, P.trimWhite, sx + 0.33, 1.22, sz);
    for (const k of [0.1, 0.56]) rod(g, [sx + k, 1.19, sz], [sx + k, 1.06, sz], 0.005, M.iron, 4);
    rbox(g, 0.62, 0.4, 0.03, 0.01, P.trimWhite, sx + 0.33, 0.86, sz);
    for (const s of [1, -1]) put(g, new THREE.PlaneGeometry(0.58, 0.36), sm, sx + 0.33, 0.86, sz + s * 0.017, 0, s > 0 ? 0 : PI, 0);
    ud.windows.push(sm);
    ud.forSale = { x: sx, z: sz };
  }
  g.userData = ud;
  const out = bake(g, { name: forSale ? "errolHouse" : "clapboardHouse" });
  if (ud._light) { out.add(ud._light); delete out.userData._light; }
  out.userData.windows = ud.windows.filter((m) => out.children.some((c) => c.material === m));
  return out;
}

// ------------------------------------------------------------------ City Animal Services

/** Single-storey shelter with a lobby, found-pets board and a covered kennel block behind. */
export function animalServices({ seed = 5 } = {}) {
  const r = rng(seed * 31 + 3);
  const W = 16, DT = 15.5, bd = 9.5, zf = DT / 2, zb = zf - bd, H = 4.4;
  const M = { wall: mat("brick:blockPale", { tile: 5.2 }), conc: mat("concrete"), lit: litGlass(), dark: darkGlass(), shop: shopGlass(), metal: mat("metal", { color: P.steel, roughness: 0.45, metalness: 0.7 }), iron: ironMat() };
  const blue = P.uniformBlue, S = { r, trim: P.ramp("steel", 7)[4], sill: P.ramp("concrete", 7)[5], head: P.ramp("concrete", 7)[5], door: blue, shopFrame: P.ramp("steel", 7)[4] };
  const g = new THREE.Group(); g.name = "animalServices";
  const ud = { footprint: { w: W, d: DT }, windows: [M.lit], lamps: [], door: null, colliders: [{ x: 0, z: zb + bd / 2, w: W, d: bd }] };
  const body = new THREE.Group(); body.position.z = zb + bd / 2; g.add(body);
  const front = makeFace(body, "front", W, bd);
  const ex = -2.2, ew = 3.0, eh = 3.0;
  const holes = [{ x: ex, y: 0, w: ew, h: eh }];
  const ribbons = [];
  for (const x of [-6.3, 2.0, 5.6]) { const u = { x, y: 0.95, w: x === 2.0 ? 3.2 : 2.6, h: 1.55 }; holes.push(u); ribbons.push(u); }
  band(front, M.wall, W, 0, H, holes, 0, 0.3);
  // ribbon windows with aluminium mullions
  for (const u of ribbons) {
    put(front, new THREE.PlaneGeometry(u.w, u.h), r() < 0.5 ? M.lit : M.dark, u.x, u.y + u.h / 2, -0.14);
    const fr = new THREE.Shape(outline(u, -0.015)); fr.holes.push(new THREE.Path(outline(u, 0.06)));
    put(front, zExtrude(fr, -0.2, -0.08), S.trim);
    for (let k = 1; k < Math.round(u.w / 1.0); k++) box(front, 0.05, u.h, 0.08, S.trim, u.x - u.w / 2 + k * u.w / Math.round(u.w / 1.0), u.y + u.h / 2, -0.12);
    box(front, u.w + 0.2, 0.08, 0.3, S.sill, u.x, u.y - 0.04, 0.0);
    box(front, u.w - 0.2, u.h * 0.35, 0.01, P.ramp("trimWhite", 7)[3], u.x, u.y + u.h * 0.8, -0.13);
  }
  // institutional blue band, sign and canopy
  box(front, W + 0.04, 0.55, 0.06, blue, 0, H - 0.5, 0.02);
  box(front, W + 0.1, 0.12, 0.4, P.ramp("concrete", 7)[5], 0, H + 0.06, -0.14);
  box(front, W + 0.02, 0.1, 0.04, P.ramp("awningBlue", 7)[5], 0, 0.9 - 0.04 + 0.0, 0.01);
  const sign = signMat("CITY ANIMAL SERVICES", { bg: blue, fg: P.trimWhite, aspect: 7.2, glow: 0.7 });
  ud.windows.push(sign);
  box(front, 5.2, 0.9, 0.1, P.ramp("uniformBlue", 7)[2], ex, eh + 0.75, 0.5);
  put(front, new THREE.PlaneGeometry(5.0, 0.7), sign, ex, eh + 0.75, 0.556);
  box(front, 5.6, 0.14, 1.6, P.ramp("concrete", 7)[5], ex, eh + 0.22, 0.75);
  for (const s of [-1, 1]) cyl(front, 0.06, 0.06, eh + 0.15, 14, P.steel, ex + s * 2.6, (eh + 0.15) / 2, 1.45);
  for (const x of [ex - 1.6, ex - 0.4, ex + 0.8]) { box(front, 0.5, 0.03, 0.12, M.lit, x, eh + 0.14, 1.0); }
  // glass entrance: storefront frame, double doors, lobby with desk
  const dz = -0.15;
  put(front, new THREE.PlaneGeometry(ew, eh), M.shop, ex, eh / 2, dz);
  for (const x of [ex - ew / 2 + 0.04, ex - 0.8, ex, ex + 0.8, ex + ew / 2 - 0.04]) box(front, 0.08, eh, 0.12, S.trim, x, eh / 2, dz);
  for (const y of [0.05, 2.35, eh - 0.04]) box(front, ew, 0.08, 0.12, S.trim, ex, y, dz);
  for (const x of [ex - 0.3, ex + 0.3]) rod(front, [x, 0.8, dz + 0.1], [x, 1.5, dz + 0.1], 0.016, P.steel, 8);
  const LD = 4.0;
  box(front, ew + 2, 0.03, LD, P.ramp("concrete", 7)[4], ex, 0.015, -LD / 2);
  box(front, ew + 2, 0.04, LD, P.trimWhite, ex, eh + 0.02, -LD / 2);
  put(front, new THREE.PlaneGeometry(ew + 2, eh), M.lit, ex, eh / 2, -LD);
  for (const s of [-1, 1]) put(front, new THREE.PlaneGeometry(LD, eh), P.ramp("questTeal", 7)[5], ex + s * (ew / 2 + 1) - s * 0.01, eh / 2, -LD / 2, 0, -s * PI / 2);
  rbox(front, 2.4, 1.05, 0.7, 0.03, P.ramp("uniformBlue", 7)[4], ex, 0.525, -2.6);
  box(front, 2.5, 0.05, 0.8, P.trimWhite, ex, 1.08, -2.6);
  rbox(front, 0.45, 0.32, 0.05, 0.01, P.trimCharcoal, ex - 0.5, 1.3, -2.8);
  for (let k = 0; k < 3; k++) rbox(front, 0.42, 0.45, 0.42, 0.04, P.ramp("coatMustard", 7)[3], ex + 1.0 + k * 0.5 - 2.6 - 0.5, 0.25, -1.2);
  ud.desk = toLocal(front, ex, 0, -2.0); ud.desk = { x: ud.desk.x, z: body.position.z + ud.desk.z };
  ud.door = { x: ex, z: zf + 0.6 };
  // found-pets corkboard by the door
  const cb = new THREE.Group(); cb.position.set(ex + ew / 2 + 0.75, 1.55, 0.04); front.add(cb);
  rbox(cb, 1.1, 0.8, 0.05, 0.01, P.ramp("barkBrown", 7)[3], 0, 0, 0);
  box(cb, 1.0, 0.7, 0.02, P.ramp("cedarChips", 7)[5], 0, 0, 0.022);
  for (let k = 0; k < 9; k++) {
    const fx = -0.4 + (k % 4) * 0.26 + (r() - 0.5) * 0.04, fyy = 0.2 - Math.floor(k / 4) * 0.25 + (r() - 0.5) * 0.04;
    const pc = [P.flour, P.flowerYellow, P.flowerPink, P.flour, P.ramp("awningBlue", 7)[6], P.leafLime][Math.floor(r() * 6)];
    box(cb, 0.17, 0.21, 0.003, pc, fx, fyy, 0.035, 0, 0, (r() - 0.5) * 0.25);
    box(cb, 0.1, 0.07, 0.003, P.ramp("furBrown", 7)[2 + Math.floor(r() * 3)], fx, fyy + 0.035, 0.038, 0, 0, 0);
    for (let j = 0; j < 3; j++) box(cb, 0.11, 0.008, 0.002, P.trimCharcoal, fx, fyy - 0.04 - j * 0.025, 0.038);
    sph(cb, 0.012, [P.awningRed, P.awningBlue, P.flowerYellow][k % 3], fx, fyy + 0.09, 0.04, 1, 1, 1, 6);
  }
  ud.corkboard = { x: ex + ew / 2 + 0.75, z: zf + 0.3 };
  // shell, roof and rooftop units
  for (const s of [-1, 1]) box(body, 0.3, H, bd - 0.6, M.wall, s * (W / 2 - 0.15), H / 2, 0);
  box(body, W, H, 0.3, M.wall, 0, H / 2, -bd / 2 + 0.15);
  box(body, W - 0.6, 0.25, bd - 0.6, P.roofTar, 0, H - 0.4, 0);
  for (const [x, z, w2, d2] of [[-4.5, -1.5, 2.2, 1.6], [3.5, -2.0, 1.6, 1.4]]) {
    rbox(body, w2, 1.1, d2, 0.04, M.metal, x, H - 0.27 + 0.55, z, 0, 0, 0, 2);
    for (let k = 0; k < 8; k++) box(body, w2 * 0.9, 0.025, 0.02, P.steelDark, x, H - 0.1 + k * 0.1, z + d2 / 2 + 0.01);
    cyl(body, w2 * 0.28, w2 * 0.28, 0.12, 20, P.steelDark, x, H + 0.88, z);
    for (let k = 0; k < 4; k++) box(body, w2 * 0.5, 0.01, 0.06, P.steel, x, H + 0.95, z, 0, k * PI / 4, 0);
  }
  rod(body, [-4.5, H + 0.2, -0.7], [-4.5, H + 0.2, 3.0], 0.12, M.metal, 12);
  downpipe(front, W / 2 - 0.15, 0.02, H - 0.3, P.ramp("steel", 7)[3]);
  // bollards
  for (const x of [ex - 1.8, ex + 1.8]) { lathe(front, [[0, 0], [0.12, 0], [0.12, 0.85], [0.08, 0.95], [0, 0.97]], P.coatMustard, x, 0, 2.2, 16); ud.colliders.push({ x, z: zf + 2.2, w: 0.3, d: 0.3 }); }
  // --- kennel block
  const kz1 = zb - 1.4, kd = 3.4, kz0 = kz1 - kd, nr = 5, kw = 1.8, kx0 = -W / 2 + 0.5;
  // the runs open away from the building, onto the back lot: build facing +Z, then turn the block round
  const kxc = kx0 + nr * kw / 2, kzc = (kz0 + kz1 + 1.3 - 0.4) / 2;
  const kg = new THREE.Group(); kg.position.set(kxc, 0, kzc); kg.rotation.y = PI; g.add(kg);
  const ki = new THREE.Group(); ki.position.set(-kxc, 0, -kzc); kg.add(ki);
  const kmap = (x, z) => ({ x: 2 * kxc - x, z: 2 * kzc - z });
  box(ki, nr * kw + 0.4, 0.15, kd + 1.2, P.ramp("concrete", 7)[4], kx0 + (nr * kw) / 2, 0.075, (kz0 + kz1) / 2 + 0.6);
  box(ki, nr * kw + 0.4, 2.2, 0.25, M.wall, kx0 + nr * kw / 2, 1.1, kz0 - 0.12);
  ud.kennels = [];
  const gates = [];
  for (let k = 0; k <= nr; k++) {
    const x = kx0 + k * kw;
    box(ki, 0.2, 1.1, kd, M.wall, x, 0.55 + 0.15, (kz0 + kz1) / 2);
    box(ki, 0.24, 0.06, kd + 0.04, P.ramp("concrete", 7)[5], x, 1.28, (kz0 + kz1) / 2);
    const cl = put(ki, chainLink(kd - 0.1, 1.0), P.chainLink, x, 1.31, (kz0 + kz1) / 2, 0, PI / 2, 0);
    void cl;
    rod(ki, [x, 2.32, kz0], [x, 2.32, kz1], 0.022, P.chainLink, 8);
    cyl(ki, 0.03, 0.03, 2.3, 10, P.chainLink, x, 1.3, kz1, 0, 0, 0);
  }
  for (let k = 0; k < nr; k++) {
    const cx = kx0 + (k + 0.5) * kw;
    ud.kennels.push(kmap(cx, (kz0 + kz1) / 2));
    // drain
    cyl(ki, 0.12, 0.12, 0.01, 20, P.steelDark, cx, 0.156, kz1 - 0.5);
    for (let j = -2; j <= 2; j++) box(ki, 0.18, 0.012, 0.015, P.trimCharcoal, cx, 0.161, kz1 - 0.5 + j * 0.04);
    // fixed front panel + gate (gate is its own mesh, hinged on its left post)
    const gw = kw - 0.75;
    const fp = put(ki, chainLink(kw - gw - 0.22, 2.0), P.chainLink, cx + gw / 2 + 0.0, 0.17, kz1, 0, 0, 0);
    fp.position.x = kx0 + k * kw + 0.1 + gw + (kw - gw - 0.22) / 2 + 0.01;
    const parts = [chainLink(gw - 0.08, 1.85)];
    parts[0].translate(gw / 2, 0.08, 0);
    const pipe = (a, b, rr = 0.02) => { const A = new V3(...a), B = new V3(...b), dir = B.clone().sub(A); const cg = new THREE.CylinderGeometry(rr, rr, dir.length(), 8); cg.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(_up, dir.clone().normalize())); cg.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2); parts.push(cg.toNonIndexed()); };
    pipe([0, 0.04, 0], [0, 1.98, 0]); pipe([gw, 0.04, 0], [gw, 1.98, 0]); pipe([0, 1.98, 0], [gw, 1.98, 0]); pipe([0, 0.04, 0], [gw, 0.04, 0]); pipe([0, 1.0, 0], [gw, 1.0, 0], 0.014);
    const latch = new THREE.BoxGeometry(0.06, 0.12, 0.05); latch.translate(gw - 0.03, 1.05, 0.04); parts.push(latch.toNonIndexed());
    for (const p of parts) { for (const k2 of Object.keys(p.attributes)) if (k2 !== "position" && k2 !== "normal") p.deleteAttribute(k2); }
    const gg = paint(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), P.ramp("chainLink", 7)[4]);
    const gate = new THREE.Mesh(gg, VC());
    gate.position.set(kx0 + k * kw + 0.1, 0.17, kz1); gate.userData.keep = true; gate.name = "kennelGate" + k;
    gate.castShadow = true; gate.receiveShadow = true;
    if (k === 2) gate.rotation.y = -0.6;
    ki.add(gate); gates.push(gate);
    box(ki, 0.5, 0.08, 0.35, P.ramp("coatTeal", 7)[3], cx + 0.4, 0.2, kz0 + 0.5);
    rbox(ki, 0.7, 0.12, 0.55, 0.04, P.ramp("awningBlue", 7)[3], cx - 0.3, 0.24, kz0 + 0.55);
    lathe(ki, [[0, 0], [0.12, 0], [0.1, 0.06], [0, 0.06]], P.steel, cx + 0.5, 0.155, kz1 - 1.1, 14);
  }
  // walkway roof: corrugated sheet on posts
  const rx0 = kx0 - 0.3, rx1 = kx0 + nr * kw + 0.3, rz0 = kz0 - 0.4, rz1 = kz1 + 1.3, ry = 2.75;
  for (const x of [rx0 + 0.1, (rx0 + rx1) / 2, rx1 - 0.1]) for (const z of [rz0 + 0.3, rz1 - 0.15]) cyl(ki, 0.06, 0.06, z > kz1 ? ry : ry + 0.3, 12, M.metal, x, (z > kz1 ? ry : ry + 0.3) / 2, z);
  for (const z of [rz0 + 0.3, rz1 - 0.15]) box(ki, rx1 - rx0, 0.18, 0.1, M.metal, (rx0 + rx1) / 2, (z > kz1 ? ry : ry + 0.3), z);
  const sl = Math.atan2(0.3, rz1 - rz0), rl2 = Math.hypot(0.3, rz1 - rz0);
  const sheet = corrugated(rx1 - rx0, rl2, { axis: "x", pitch: 0.12, amp: 0.025, two: true });
  sheet.rotateX(-PI / 2);
  put(ki, sheet, M.metal, (rx0 + rx1) / 2, ry + 0.12, rz1, sl, 0, 0);
  ud.colliders.push({ ...kmap((rx0 + rx1) / 2, (kz0 + kz1) / 2), w: rx1 - rx0, d: kd + 0.2 });
  const backF = makeFace(body, "back", W, bd);
  lantern(backF, { iron: M.iron, glow: lampGlow() }, W / 2 - (rx0 + rx1) / 2, 2.6, 0.26, ud.lamps);
  g.userData = ud;
  const out = bake(g, { name: "animalServices" });
  out.userData.gates = out.children.filter((c) => c.name.startsWith("kennelGate"));
  out.userData.windows = ud.windows.filter((m) => out.children.some((c) => c.material === m));
  return out;
}

// ------------------------------------------------------------------ rail underpass

const rivet = (g, m, x, y, z, zs) => put(g, new THREE.CylinderGeometry(0.016, 0.024, 0.02, 6), m, x, y, z + zs * 0.01, PI / 2);

/** A concrete rail viaduct over a road running along Z; opening 16 m wide, 5.5 m clear. */
export function railUnderpass({ length = 30, seed = 3 } = {}) {
  const r = rng(seed * 101 + 5);
  const open = 16, clear = 5.5, D = 9, aw = (length - open) / 2;
  const M = { conc: mat("concrete"), steel: mat("metal", { color: mix(P.steelDark, P.rust, 0.25), roughness: 0.7, metalness: 0.5 }), wood: mat("wood:barkBrown"), glow: mat("glow", { color: P.sodium }), iron: ironMat() };
  const g = new THREE.Group(); g.name = "railUnderpass";
  const ud = { footprint: { w: length, d: D }, windows: [], lamps: [], colliders: [], door: null };
  const deckY = clear + 1.7;
  const stain = P.ramp("concreteDark", 7);
  for (const s of [-1, 1]) {
    const xc = s * (open / 2 + aw / 2);
    box(g, aw, deckY, D, M.conc, xc, deckY / 2, 0);
    // stepped bearing shelf and plinth
    box(g, 0.6, 0.4, D + 0.2, M.conc, s * (open / 2 + 0.2), clear + 0.2, 0);
    box(g, 0.25, 0.5, D + 0.1, M.conc, s * (open / 2 - 0.1), 0.25, 0);
    // pilaster ribs on the road face + formwork lines
    for (let z = -D / 2 + 0.5; z <= D / 2 - 0.4; z += 2.0) box(g, 0.3, clear - 0.5, 0.6, M.conc, s * (open / 2 - 0.12), (clear - 0.5) / 2 + 0.5, z);
    for (let y = 1.2; y < clear; y += 1.2) box(g, 0.02, 0.025, D, stain[3], s * (open / 2 - 0.005), y, 0);
    // dripping-seam stains under the deck joints
    for (let k = 0; k < 9; k++) {
      const z = -D / 2 + 0.4 + r() * (D - 0.8), l = 1.2 + r() * 3.2;
      box(g, 0.006, l, 0.08 + r() * 0.18, stain[1 + Math.floor(r() * 2)], s * (open / 2 - 0.004 + (r() < 0.3 ? -0.1 : 0) * 0), clear - l / 2, z);
      if (r() < 0.5) box(g, 0.006, l * 0.6, 0.05, P.ramp("concrete", 7)[6], s * (open / 2 - 0.006), clear - l * 0.3 - 0.2, z + 0.15);
    }
    // the faces toward the approaching road (±Z) also streak
    for (const zs of [-1, 1]) for (let k = 0; k < 5; k++) {
      const x = xc + (r() - 0.5) * (aw - 1), l = 1 + r() * 3;
      box(g, 0.04 + r() * 0.1, l, 0.006, stain[3 + Math.floor(r() * 2)], x, deckY - 0.3 - l / 2, zs * (D / 2 + 0.003));
    }
    box(g, aw + 0.1, 0.3, D + 0.3, M.conc, xc, deckY + 0.15, 0);
    // rising damp band, expansion joints, a graffiti patch, rust bleeding from the bearings
    box(g, 0.006, 0.7, D - 0.2, stain[2], s * (open / 2 - 0.003), 0.85, 0);
    for (const zz of [-D / 2 + 1.5, D / 2 - 1.5]) box(g, 0.01, clear - 0.6, 0.03, stain[0], s * (open / 2 - 0.004), clear / 2 + 0.2, zz);
    for (const zs of [-1, 1]) for (let x = xc - aw / 2 + 1.2; x < xc + aw / 2 - 0.5; x += 2.4) box(g, 0.03, deckY - 0.4, 0.01, stain[1], x, (deckY - 0.4) / 2, zs * (D / 2 + 0.004));
    const wf = new THREE.Group(); wf.position.set(s * (open / 2 - 0.005), 0, 0); wf.rotation.y = -s * PI / 2; g.add(wf);
    for (const [gz, gy, gs] of [[-3.0, 1.2, 1.3], [1.6 * s, 0.9, 1.0], [3.2, 1.6, 0.8]]) graffiti(wf, gz, gy, r, gs);
    for (let z = -D / 2 + 0.6; z < D / 2; z += 1.0) box(g, 0.006, 0.6 + r() * 1.4, 0.06, P.ramp("rust", 7)[2], s * (open / 2 - 0.006), clear - 0.5 - r() * 0.4, z);
    // wall-mounted sodium lamps (one per wall, two lights total)
    const lx = s * (open / 2 - 0.3);
    const lz = s * 1.0;
    box(g, 0.25, 0.35, 0.5, M.iron, s * (open / 2 - 0.1), 4.6, lz);
    bar(g, [s * (open / 2 - 0.1), 4.7, lz], [lx - s * 0.35, 4.75, lz], 0.06, M.iron);
    rbox(g, 0.4, 0.14, 0.6, 0.04, M.iron, lx - s * 0.45, 4.72, lz);
    box(g, 0.32, 0.03, 0.48, M.glow, lx - s * 0.45, 4.64, lz);
    const light = new THREE.PointLight(P.sodium, 6, 14, 2);
    light.position.set(lx - s * 0.6, 4.4, lz);
    ud.lamps.push({ light, glow: M.glow, base: 6, col: P.sodium });
    ud.colliders.push({ x: xc, z: 0, w: aw, d: D });
  }
  // steel deck: two plate girders with stiffeners and rivet rows, cross beams beneath
  const gd = 1.5, gy = clear + gd / 2;
  for (const zs of [-1, 1]) {
    const z = zs * (D / 2 - 0.35);
    box(g, open + 1.2, gd, 0.04, M.steel, 0, gy, z);
    for (const yy of [clear + 0.04, clear + gd - 0.04]) box(g, open + 1.2, 0.08, 0.5, M.steel, 0, yy, z);
    for (let x = -open / 2 - 0.4; x <= open / 2 + 0.45; x += 1.0) {
      box(g, 0.12, gd - 0.16, 0.24, M.steel, x, gy, z + zs * 0.12);
      for (let k = 0; k < 6; k++) rivet(g, M.steel, x - 0.1, clear + 0.18 + k * 0.23, z + zs * 0.03, zs);
    }
    for (const yy of [clear + 0.1, clear + gd - 0.1]) for (let x = -open / 2 - 0.5; x <= open / 2 + 0.5; x += 0.2) rivet(g, M.steel, x, yy, z + zs * 0.25, zs);
    // rust streaks below the girders on the concrete faces
  }
  for (let x = -open / 2 + 0.6; x < open / 2; x += 1.4) {
    box(g, 0.3, 0.6, D - 0.7, M.steel, x, clear + 0.3, 0);
    box(g, 0.3, 0.04, D - 0.7, M.steel, x, clear + 0.02, 0);
  }
  box(g, open + 1.2, 0.25, D - 0.7, P.ramp("concreteDark", 7)[3], 0, clear + gd - 0.12, 0);
  // ballast, sleepers, rails on top
  box(g, length, 0.35, D - 0.8, P.ramp("dirt", 7)[2], 0, deckY + 0.47, 0);
  for (const tz of [-1.6, 1.6]) {
    for (let x = -length / 2 + 0.3; x < length / 2; x += 0.62) box(g, 0.24, 0.14, 2.5, P.ramp("barkBrown", 7)[2], x, deckY + 0.68, tz);
    for (const rz of [-0.72, 0.72]) { box(g, length, 0.16, 0.07, P.steel, 0, deckY + 0.83, tz + rz); box(g, length, 0.03, 0.15, P.steelDark, 0, deckY + 0.76, tz + rz); }
  }
  // guard rails and catenary masts
  for (const zs of [-1, 1]) {
    const z = zs * (D / 2 - 0.1);
    for (let x = -length / 2 + 0.3; x <= length / 2 - 0.2; x += 1.6) box(g, 0.08, 1.1, 0.08, M.iron, x, deckY + 0.3 + 0.55, z);
    for (const yy of [0.65, 1.3]) box(g, length - 0.4, 0.06, 0.06, M.iron, 0, deckY + 0.3 + yy, z);
    box(g, length - 0.4, 0.2, 0.03, M.steel, 0, deckY + 0.5, z);
  }
  for (const mx of [-open / 2 - 2.5, open / 2 + 2.5]) {
    for (const zs of [-1, 1]) box(g, 0.25, 6.0, 0.25, M.steel, mx, deckY + 3.0, zs * (D / 2 - 0.25));
    box(g, 0.2, 0.3, D - 0.3, M.steel, mx, deckY + 5.8, 0);
    for (const tz of [-1.6, 1.6]) { rod(g, [mx, deckY + 5.6, tz], [mx, deckY + 5.0, tz], 0.02, P.steelDark, 6); lathe(g, [[0, 0], [0.06, 0.02], [0.06, 0.05], [0, 0.07]], P.ramp("coatRust", 7)[4], mx, deckY + 5.0, tz, 10); }
  }
  for (const tz of [-1.6, 1.6]) rod(g, [-length / 2, deckY + 4.95, tz], [length / 2, deckY + 4.95, tz], 0.012, P.steelDark, 5);
  // abandoned crate
  const cr = new THREE.Group(); cr.position.set(-open / 2 + 1.1, 0, 2.2); cr.rotation.y = 0.35; g.add(cr);
  rbox(cr, 0.9, 0.7, 0.7, 0.02, M.wood, 0, 0.35, 0);
  for (const y of [0.12, 0.58]) for (const s of [-1, 1]) box(cr, 0.94, 0.08, 0.04, M.wood, 0, y, s * 0.36);
  for (const s of [-1, 1]) box(cr, 0.08, 0.7, 0.74, M.wood, s * 0.45, 0.35, 0);
  const lid = rbox(cr, 0.92, 0.04, 0.72, 0.01, M.wood, 0.05, 0.75, 0.05); lid.rotation.set(0.0, 0.2, 0.06);
  for (let k = 0; k < 3; k++) box(cr, 0.25, 0.012, 0.05, P.rust, -0.3 + k * 0.3, 0.775, 0.1, 0, 0.2, 0.06);
  ud.crate = { x: -open / 2 + 1.1, z: 2.2 };
  ud.colliders.push({ x: -open / 2 + 1.1, z: 2.2, w: 0.95, d: 0.95 });
  // litter of leaves and puddle stains at the wall foot
  for (let k = 0; k < 6; k++) box(g, 0.6 + r() * 1.2, 0.004, 0.3 + r() * 0.6, P.ramp("asphaltWet", 7)[2], (r() < 0.5 ? -1 : 1) * (open / 2 - 0.6 - r() * 0.6), 0.003, -D / 2 + r() * D);
  g.userData = ud;
  const out = bake(g, { name: "railUnderpass" });
  for (const l of ud.lamps) out.add(l.light);
  return out;
}

// ------------------------------------------------------------------ park pavilion

/** A timber park pavilion: four posts, beams, a shingled hip roof and a picnic table. */
export function pavilion({ w = 6, d = 5, seed = 2 } = {}) {
  const M = { wood: mat("wood:cedarChips"), shingle: mat("shingles:roofShingle"), conc: mat("concrete") };
  const g = new THREE.Group(); g.name = "pavilion";
  const ud = { footprint: { w: w + 1.2, d: d + 1.2 }, windows: [], lamps: [], colliders: [] };
  box(g, w + 0.6, 0.15, d + 0.6, M.conc, 0, 0.075, 0);
  const ph = 2.7, pw = 0.22;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (w / 2 - 0.15), z = sz * (d / 2 - 0.15);
    rbox(g, pw, ph, pw, 0.02, M.wood, x, 0.15 + ph / 2, z);
    box(g, 0.34, 0.12, 0.34, P.ramp("steelDark", 7)[3], x, 0.21, z);
    for (const [a, b] of [[[x, 0.15 + ph - 0.7, z], [x - sx * 0.6, 0.15 + ph - 0.05, z]], [[x, 0.15 + ph - 0.7, z], [x, 0.15 + ph - 0.05, z - sz * 0.6]]]) bar(g, a, b, 0.1, M.wood);
    ud.colliders.push({ x, z, w: pw, d: pw });
  }
  const by = 0.15 + ph + 0.12;
  for (const s of [-1, 1]) { rbox(g, w + 0.3, 0.28, 0.16, 0.02, M.wood, 0, by, s * (d / 2 - 0.15)); rbox(g, 0.16, 0.28, d + 0.3, 0.02, M.wood, s * (w / 2 - 0.15), by, 0); }
  for (let x = -w / 2 + 0.9; x < w / 2 - 0.5; x += 0.9) rbox(g, 0.1, 0.22, d - 0.3, 0.02, M.wood, x, by, 0);
  // hip roof: four faces with rows along each eave (own UVs), plus fascia and ridge cap
  const ov = 0.55, ex = w / 2 + ov, ez = d / 2 + ov, y0 = by + 0.14, rh = 1.6, rr = Math.max(0.2, ex - ez);
  const E = [[-ex, y0, ez], [ex, y0, ez], [ex, y0, -ez], [-ex, y0, -ez]], Rg = [[-rr, y0 + rh, 0], [rr, y0 + rh, 0]];
  const faces = [[E[0], E[1], Rg[1], Rg[0]], [E[2], E[3], Rg[0], Rg[1]], [E[1], E[2], Rg[1], Rg[1]], [E[3], E[0], Rg[0], Rg[0]]];
  const pos = [], uv = [], und = [];
  for (const [a, b, c, dd] of faces) {
    const A = new V3(...a), B = new V3(...b), C = new V3(...c), Dd = new V3(...dd);
    const ux = B.clone().sub(A).normalize(), mid = A.clone().add(B).multiplyScalar(0.5);
    const nrm = B.clone().sub(A).cross(C.clone().sub(A)).normalize(), vx = nrm.clone().cross(ux).normalize();
    const uvOf = (p) => [p.clone().sub(mid).dot(ux) / 2.2, p.clone().sub(mid).dot(vx) / 2.2];
    const tris = C.distanceTo(Dd) < 1e-6 ? [[A, B, C]] : [[A, B, C], [A, C, Dd]];
    for (const tri of tris) {
      for (const p of tri) { pos.push(p.x, p.y, p.z); uv.push(...uvOf(p)); }
      for (const p of [tri[0], tri[2], tri[1]]) und.push(p.x, p.y - 0.12, p.z);
    }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  rg.computeVertexNormals();
  const roof = put(g, rg, M.shingle); roof.userData.ownUV = true;
  const ug = new THREE.BufferGeometry(); ug.setAttribute("position", new THREE.Float32BufferAttribute(und, 3)); ug.computeVertexNormals();
  put(g, ug, P.ramp("barkBrown", 7)[4]);
  for (const [a, b] of [[E[0], E[1]], [E[1], E[2]], [E[2], E[3]], [E[3], E[0]]]) {
    const A = new V3(...a), B = new V3(...b), L = A.distanceTo(B);
    const f = put(g, new THREE.BoxGeometry(L + 0.06, 0.2, 0.05), P.ramp("barkBrown", 7)[3], (A.x + B.x) / 2, y0 - 0.06, (A.z + B.z) / 2);
    f.rotation.y = Math.abs(A.z - B.z) > 0.01 ? PI / 2 : 0;
  }
  for (const [a, b] of [[Rg[0], Rg[1]], [E[0], Rg[0]], [E[1], Rg[1]], [E[2], Rg[1]], [E[3], Rg[0]]]) rod(g, [a[0], a[1] + 0.03, a[2]], [b[0], b[1] + 0.03, b[2]], 0.05, P.ramp("roofShingle", 7)[2], 6);
  lathe(g, [[0, 0], [0.08, 0], [0.05, 0.2], [0.02, 0.35], [0, 0.4]], P.ramp("steelDark", 7)[4], rr, y0 + rh, 0, 10);
  lathe(g, [[0, 0], [0.08, 0], [0.05, 0.2], [0.02, 0.35], [0, 0.4]], P.ramp("steelDark", 7)[4], -rr, y0 + rh, 0, 10);
  // picnic table
  const tw = 2.0, wood = M.wood;
  for (let k = 0; k < 5; k++) rbox(g, tw, 0.05, 0.15, 0.01, wood, 0, 0.9, -0.33 + k * 0.165);
  for (const s of [-1, 1]) for (let k = 0; k < 2; k++) rbox(g, tw, 0.05, 0.14, 0.01, wood, 0, 0.55, s * (0.62 + k * 0.15));
  for (const sx of [-1, 1]) {
    for (const s of [-1, 1]) bar(g, [sx * 0.75, 0.15, s * 0.75], [sx * 0.75, 0.88, s * 0.05], 0.09, wood);
    box(g, 0.08, 0.1, 1.6, wood, sx * 0.75, 0.5, 0);
    box(g, 0.08, 0.08, 0.8, wood, sx * 0.75, 0.86, 0);
  }
  ud.colliders.push({ x: 0, z: 0, w: tw, d: 1.7 });
  ud.table = { x: 0, z: 0 };
  // a bin and a sign of rules on one post
  lathe(g, [[0, 0], [0.24, 0], [0.26, 0.85], [0.28, 0.9], [0, 0.9]], P.ramp("awningGreen", 7)[2], w / 2 - 0.6, 0.15, d / 2 - 0.6, 18);
  g.userData = ud;
  return bake(g, { name: "pavilion" });
}

// ------------------------------------------------------------------ skyline tower

/** A cheap distant tower: setbacks, banding, a crown or water tower; emissive window grid the stage can dim. */
export function skylineTower({ w = 18, d = 16, h = 60, seed = 1 } = {}) {
  const r = rng(seed * 977 + 1);
  const facade = vary([P.ramp("concrete", 7)[3], P.ramp("brickBrown", 7)[3], P.ramp("roofSlate", 7)[4], P.ramp("brickCream", 7)[3]][Math.floor(r() * 4)], r, { l: 0.04 });
  const em = windowGrid(seed, 8, 16, 0.3 + r() * 0.2);
  const key = "tower" + seed + facade;
  let m = _signs.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: facade, roughness: 0.85, emissiveMap: em, emissive: P.flour, emissiveIntensity: 0 });
    m.userData.base = 1.3; m.name = key; _signs.set(key, m);
  }
  const g = new THREE.Group(); g.name = "skylineTower";
  const tiers = [[1, 0.62], [0.82, 0.24], [0.62, 0.14]];
  let y = 0;
  const floorH = 3.4;
  for (const [s, frac] of tiers) {
    const tw = w * s, td = d * s, th = h * frac;
    const geo = new THREE.BoxGeometry(tw, th, td), uv = geo.attributes.uv;
    const dims = [td, td, tw, tw, tw, tw];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      if (f === 2 || f === 3) uv.setXY(i, 0.001, 0.001);
      else uv.setXY(i, uv.getX(i) * dims[f] / 24, uv.getY(i) * th / (16 * floorH) + y / (16 * floorH));
    }
    const mm = put(g, geo, m, 0, y + th / 2, 0); mm.userData.ownUV = true;
    box(g, tw + 0.5, 0.6, td + 0.5, P.ramp("concrete", 7)[2], 0, y + th, 0);
    const pier = mix(facade, P.flour, 0.18);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 0.6, th, 0.6, pier, sx * tw / 2, y + th / 2, sz * td / 2);
    for (let x = -tw / 2 + 3; x < tw / 2 - 1; x += 3) for (const sz of [-1, 1]) box(g, 0.3, th, 0.16, pier, x, y + th / 2, sz * (td / 2 + 0.06));
    for (let z = -td / 2 + 3; z < td / 2 - 1; z += 3) for (const sx of [-1, 1]) box(g, 0.16, th, 0.3, pier, sx * (tw / 2 + 0.06), y + th / 2, z);
    y += th;
  }
  if (r() < 0.55) {
    const tx = (r() - 0.5) * w * 0.3, tz = (r() - 0.5) * d * 0.3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) box(g, 0.25, 2.5, 0.25, P.steelDark, tx + a * 1.3, y + 1.25, tz + b * 1.3);
    cyl(g, 1.9, 1.9, 3.2, 14, P.ramp("barkBrown", 7)[3], tx, y + 4.1, tz);
    put(g, new THREE.ConeGeometry(2.05, 1.3, 14), P.ramp("barkGray", 7)[2], tx, y + 6.35, tz);
  } else {
    box(g, w * 0.4, 3.5, d * 0.4, P.ramp("roofSlate", 7)[3], 0, y + 1.75, 0);
    put(g, new THREE.ConeGeometry(w * 0.26, 5, 4), P.ramp("steel", 7)[4], 0, y + 6, 0, 0, PI / 4, 0);
    cyl(g, 0.12, 0.12, 6, 6, P.steel, 0, y + 11, 0);
  }
  g.userData = { footprint: { w, d }, windows: [m], lamps: [], colliders: [{ x: 0, z: 0, w, d }] };
  return bake(g, { name: "skylineTower" });
}

// ------------------------------------------------------------------ gallery

export const galleryItems = {
  rowBrick: () => rowHouse({ seed: 3, w: 8, floors: 3, facade: "brick:brickRed", ground: "stoop", stoopSide: -1, number: 128, fireEscape: false }),
  rowBrown: () => rowHouse({ seed: 8, w: 7, floors: 4, facade: "brick:brickBrown", ground: "stoop", stoopSide: 1, number: 131, corniceCol: P.ramp("barkBrown", 7)[2], stoneTint: P.ramp("brickBrown", 7)[6] }),
  rowStore: () => rowHouse({ seed: 5, w: 8, floors: 4, facade: "brick:brickRed", ground: "store", fireEscape: true, store: { name: "ROSA'S HARDWARE", awning: P.awningMustard, stripe: P.trimWhite, signBg: P.coatTeal, signFg: P.trimWhite } }),
  rowShuttered: () => rowHouse({ seed: 9, w: 7.5, floors: 3, facade: "brick:brickPlum", ground: "shuttered", stoopSide: -1, cornice: false, store: { name: "CHEN'S RADIO", signBg: P.ramp("coatRust", 7)[2], signFg: P.ramp("brickCream", 7)[5] } }),
  rowPlain: () => rowHouse({ seed: 14, w: 6.5, floors: 3, facade: "stucco:stuccoRose", ground: "plain", stoopSide: 1, cornice: true, corniceCol: P.ramp("trimWhite", 7)[4] }),
  bakery: () => bakery(),
  wren44: () => wrenStreet44(),
  laundromat: () => laundromat(),
  grocery: () => grocery(),
  errolHouse: () => clapboardHouse({ color: "clapboardBlue", seed: 4, forSale: true, sagging: true }),
  houseCream: () => clapboardHouse({ color: "clapboardCream", seed: 9, shutterCol: P.ramp("awningGreen", 7)[2] }),
  houseGreen: () => clapboardHouse({ color: "clapboardGreen", seed: 21, porch: true, fence: false }),
  animalServices: () => animalServices(),
  underpass: () => railUnderpass(),
  pavilion: () => pavilion(),
  tower: () => skylineTower({ w: 18, d: 16, h: 64, seed: 3 }),
};

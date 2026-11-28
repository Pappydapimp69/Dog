// sculpt.js — shared tools for the animated characters (dog.js, human.js).
//
// Characters are sculpted, not stacked: each body part is an implicit surface
// (a smooth union of ellipsoids, round boxes and tapered capsules — a signed
// distance field) and a regular base mesh is shrink-wrapped onto it by casting
// each vertex outward from a skeleton axis until it meets the surface. Normals
// come from the field's gradient, so seams in the base mesh never show.
// Limbs and tails are tubes swept along their joint chains. Everything that
// bends is skinned to a THREE.Skeleton, so elbows, hocks and waists fold
// without the cracks of separate boxes; rigid bits (heads, eyes, hands, props)
// ride their joints as ordinary meshes.
//
// Also here: per-vertex painting helpers (coats, clothes), skin-weight
// helpers, a tiny value noise, and the pose blender both characters animate with.

import * as THREE from "three";
import { mergeGeometries } from "../../vendor/addons/BufferGeometryUtils.js";

// ------------------------------------------------------------------ field maths
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function smin(a, b, k) { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
export const smax = (a, b, k) => -smin(-a, -b, k);

/** Ellipsoid (Quilez's bound), centre c, radii r. Returns f(x,y,z). */
export function ellipsoid(c, r) {
  const [cx, cy, cz] = c, [rx, ry, rz] = r;
  return (x, y, z) => {
    const X = x - cx, Y = y - cy, Z = z - cz;
    const k0 = Math.hypot(X / rx, Y / ry, Z / rz);
    const k1 = Math.hypot(X / (rx * rx), Y / (ry * ry), Z / (rz * rz));
    return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
}
/** Tapered capsule from a (radius ra) to b (radius rb). */
export function capsule(a, b, ra, rb = ra) {
  const [ax, ay, az] = a, bx = b[0] - ax, by = b[1] - ay, bz = b[2] - az;
  const bb = bx * bx + by * by + bz * bz;
  return (x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az;
    const h = clamp((px * bx + py * by + pz * bz) / bb, 0, 1);
    return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - (ra + (rb - ra) * h);
  };
}
/** Rounded box: centre c, inner half-extents h, rounding r (outer = h + r). */
export function roundBox(c, h, r) {
  return (x, y, z) => {
    const qx = Math.abs(x - c[0]) - h[0], qy = Math.abs(y - c[1]) - h[1], qz = Math.abs(z - c[2]) - h[2];
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
  };
}
export function sphere(c, r) { return (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r; }
/** Smooth union of a list of [field, k] (k = blend radius with what came before). */
export function union(list) {
  return (x, y, z) => {
    let d = 1e9;
    for (const [f, k] of list) d = smin(d, f(x, y, z), k);
    return d;
  };
}

// ------------------------------------------------------------------ noise
function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth 3D value noise in 0..1. */
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const L = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash3(xi + i, yi + j, zi + k);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v),
    L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
export const fbm3 = (x, y, z) => noise3(x, y, z) * 0.6 + noise3(x * 2.1 + 7, y * 2.1, z * 2.1) * 0.3 + noise3(x * 4.3, y * 4.3 + 3, z * 4.3) * 0.1;

// ------------------------------------------------------------------ shrink-wrap
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion();

/**
 * Shrink-wrap a capsule-shaped base mesh, laid along the axis a→b, onto the
 * field `sdf`. Each vertex is cast from its nearest axis point outward until it
 * leaves the solid. `radial`/`rings` set resolution (rings along the straight
 * part, `cap` rings per rounded end). `sink(x,y,z)` may push vertices inward
 * (metres) to hide a part's base inside a neighbour. UVs are metric / `tile`.
 */
export function wrap(sdf, a, b, { radial = 32, rings = 24, cap = 8, tile = 0.3, sink = null, bias = 0 } = {}) {
  _a.set(...a); _b.set(...b);
  const axis = _b.clone().sub(_a); const len = axis.length(); axis.normalize();
  _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
  // profile: pole at -len/2, cap arc, straight part, cap arc, pole
  const prof = []; // [radiusFactor, axialOffset, axial origin]
  for (let i = 0; i <= cap; i++) { const t = (i / cap) * Math.PI / 2; prof.push([Math.sin(t), -Math.cos(t), 0]); }
  for (let i = 1; i < rings; i++) prof.push([1, 0, i / rings]);
  for (let i = 0; i <= cap; i++) { const t = (i / cap) * Math.PI / 2; prof.push([Math.cos(t), Math.sin(t), 1]); }
  const cols = radial + 1, rows = prof.length;
  const pos = new Float32Array(cols * rows * 3), nor = new Float32Array(cols * rows * 3), uv = new Float32Array(cols * rows * 2);
  const o = new THREE.Vector3(), d = new THREE.Vector3(), p = new THREE.Vector3();
  const eps = 0.0007;
  let k = 0;
  for (let r = 0; r < rows; r++) {
    const [rf, ax, s] = prof[r];
    for (let c = 0; c < cols; c++) {
      const ang = (c / radial) * Math.PI * 2 + Math.PI / 2; // seam underneath
      // direction in local (axis = +Y) frame
      d.set(Math.cos(ang) * rf, ax, Math.sin(ang) * rf).normalize().applyQuaternion(_q);
      o.copy(_a).addScaledVector(axis, s * len + bias * (s - 0.5));
      // march out of the solid
      let t = 0, f = sdf(o.x, o.y, o.z);
      if (f > 0) { t = 0; } else {
        for (let it = 0; it < 120; it++) {
          p.copy(o).addScaledVector(d, t); f = sdf(p.x, p.y, p.z);
          if (f >= -1e-5) break;
          t += Math.max(-f * 0.9, 0.0004);
        }
        // refine by bisection between t-step and t
        let lo = Math.max(0, t - 0.01), hi = t;
        for (let it = 0; it < 18; it++) { const m = (lo + hi) / 2; p.copy(o).addScaledVector(d, m); if (sdf(p.x, p.y, p.z) < 0) lo = m; else hi = m; }
        t = hi;
      }
      p.copy(o).addScaledVector(d, t);
      const gx = sdf(p.x + eps, p.y, p.z) - sdf(p.x - eps, p.y, p.z);
      const gy = sdf(p.x, p.y + eps, p.z) - sdf(p.x, p.y - eps, p.z);
      const gz = sdf(p.x, p.y, p.z + eps) - sdf(p.x, p.y, p.z - eps);
      const gl = Math.hypot(gx, gy, gz) || 1;
      if (sink) { const sk = sink(p.x, p.y, p.z); if (sk) p.addScaledVector(d, -sk); }
      pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z;
      nor[k * 3] = gx / gl; nor[k * 3 + 1] = gy / gl; nor[k * 3 + 2] = gz / gl;
      k++;
    }
  }
  arcUV(pos, uv, rows, cols, tile);
  return gridGeometry(pos, nor, uv, rows, cols);
}


/**
 * Shrink-wrap along a bent spine: rings are cast from points on a smooth curve
 * through `points` (perpendicular to it), with domed ends cast from the end
 * points. Use for bodies whose axis bends (trunk flowing into neck).
 * Adds a `chainS` attribute (curve parameter 0..n-1) for skinning.
 */
export function wrapPath(sdf, points, { radial = 32, rings = 40, cap = 8, tile = 0.3, side = [1, 0, 0], sink = null, smoothT = 0, seam = -Math.PI / 2, capStart = true, capEnd = true } = {}) {
  const pts = points.map((q) => new THREE.Vector3(...q));
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
  const n = pts.length - 1;
  const Sd = new THREE.Vector3(...side).normalize();
  const rowsD = []; // [origin, X, Y, T, capAngle(-1..1 → dome), s]
  const T = new THREE.Vector3();
  const T2 = new THREE.Vector3();
  const frame = (u) => {
    const c = curve.getPoint(u); curve.getTangent(u, T);
    if (smoothT > 0) { // average the tangent over a window so ring planes turn slowly through bends (no folded rays)
      T.set(0, 0, 0);
      for (let k = -8; k <= 8; k++) { const uu = clamp(u + (k / 8) * smoothT, 0, 1); curve.getTangent(uu, T2); T.addScaledVector(T2, 1 - Math.abs(k) / 9); }
      T.normalize();
    }
    const Y = new THREE.Vector3().crossVectors(T, Sd).normalize(), X = new THREE.Vector3().crossVectors(Y, T).normalize();
    return [c, X, Y, T.clone()];
  };
  if (capStart) for (let i = 0; i < cap; i++) { const [c, X, Y, t] = frame(0); rowsD.push([c, X, Y, t, -Math.cos((i / cap) * Math.PI / 2), 0]); }
  for (let i = 0; i <= rings; i++) { const u = i / rings; const [c, X, Y, t] = frame(u); rowsD.push([c, X, Y, t, 0, u * n]); }
  if (capEnd) for (let i = 1; i <= cap; i++) { const [c, X, Y, t] = frame(1); rowsD.push([c, X, Y, t, Math.sin((i / cap) * Math.PI / 2), n]); }
  const rows = rowsD.length, cols = radial + 1;
  const pos = new Float32Array(rows * cols * 3), nor = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2), cs = new Float32Array(rows * cols);
  const d = new THREE.Vector3(), p = new THREE.Vector3(), eps = 0.0007;
  for (let r = 0; r < rows; r++) {
    const [o, X, Y, t, ca, sv] = rowsD[r];
    const rf = Math.sqrt(Math.max(0, 1 - ca * ca));
    for (let k = 0; k < cols; k++) {
      const ang = (k / radial) * Math.PI * 2 + seam; // seam underneath by default
      d.copy(X).multiplyScalar(Math.cos(ang) * rf).addScaledVector(Y, Math.sin(ang) * rf).addScaledVector(t, ca).normalize();
      let tt = 0, f;
      for (let it = 0; it < 160; it++) { p.copy(o).addScaledVector(d, tt); f = sdf(p.x, p.y, p.z); if (f >= -1e-5) break; tt += Math.max(-f * 0.9, 0.0004); }
      let lo = Math.max(0, tt - 0.01), hi = tt;
      for (let it = 0; it < 18; it++) { const m = (lo + hi) / 2; p.copy(o).addScaledVector(d, m); if (sdf(p.x, p.y, p.z) < 0) lo = m; else hi = m; }
      p.copy(o).addScaledVector(d, hi);
      const gx = sdf(p.x + eps, p.y, p.z) - sdf(p.x - eps, p.y, p.z), gy = sdf(p.x, p.y + eps, p.z) - sdf(p.x, p.y - eps, p.z), gz = sdf(p.x, p.y, p.z + eps) - sdf(p.x, p.y, p.z - eps);
      const gl = Math.hypot(gx, gy, gz) || 1;
      if (sink) { const sk = sink(p.x, p.y, p.z); if (sk) p.addScaledVector(d, -sk); }
      const i = r * cols + k;
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      nor[i * 3] = gx / gl; nor[i * 3 + 1] = gy / gl; nor[i * 3 + 2] = gz / gl;
      cs[i] = sv;
    }
  }
  arcUV(pos, uv, rows, cols, tile);
  const g = gridGeometry(pos, nor, uv, rows, cols);
  g.setAttribute("chainS", new THREE.BufferAttribute(cs, 1));
  return g;
}

/** Metric UVs on a grid: u = arc length round each ring from the seam, v = mean arc length along. */
function arcUV(pos, uv, rows, cols, tile) {
  const D = (i, j) => Math.hypot(pos[i * 3] - pos[j * 3], pos[i * 3 + 1] - pos[j * 3 + 1], pos[i * 3 + 2] - pos[j * 3 + 2]);
  let v = 0;
  for (let r = 0; r < rows; r++) {
    if (r > 0) { let m = 0; for (let c = 0; c < cols; c++) m += D(r * cols + c, (r - 1) * cols + c); v += m / cols; }
    let u = 0;
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (c > 0) u += D(i, i - 1);
      uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
    }
  }
}

function gridGeometry(pos, nor, uv, rows, cols) {
  const idx = [];
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = r * cols + c, b = a + 1, cc = a + cols, dd = cc + 1;
    idx.push(a, cc, b, b, cc, dd);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  // winding check: flip if the first real face points inward
  return fixWinding(g);
}

/** Reverse winding and normals. */
export function flipGeometry(g) {
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g;
}

/** Make triangle winding agree with the stored normals (so FrontSide culling works). */
export function fixWinding(g) {
  const p = g.attributes.position, n = g.attributes.normal, ix = g.index.array;
  let score = 0;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i < ix.length; i += 3 * 7) {
    A.fromBufferAttribute(p, ix[i]); B.fromBufferAttribute(p, ix[i + 1]); C.fromBufferAttribute(p, ix[i + 2]);
    N.subVectors(B, A).cross(C.sub(A));
    if (N.lengthSq() < 1e-14) continue;
    score += Math.sign(N.dot(new THREE.Vector3().fromBufferAttribute(n, ix[i])));
  }
  if (score < 0) { for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
  return g;
}

/**
 * Sweep a tube through `points` (rest-pose joint chain). `radius(s, ang)`
 * gives the radius at chain parameter s (0 at the first point, n-1 at the last)
 * and angle ang around the tube (0 = `side` vector, π/2 = the in-plane normal).
 * Ends are domed. Returns geometry with attribute-ready `chainS` per vertex.
 */
export function tube(points, radius, { radial = 20, perSeg = 10, side = [1, 0, 0], cap = 4, tile = 0.3, capStart = true, capEnd = true } = {}) {
  const pts = points.map((q) => new THREE.Vector3(...q));
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal", 0.5);
  const n = pts.length - 1;
  const N = n * perSeg;
  const S = new THREE.Vector3(...side).normalize();
  const rowsData = []; // [centre, tangent, s, capFactor]
  const T = new THREE.Vector3();
  const pushRow = (u, ext, f) => {
    const c = curve.getPoint(u); curve.getTangent(u, T);
    rowsData.push([c.clone().addScaledVector(T, ext), T.clone(), u * n, f]);
  };
  const r0 = radius(0, 0), r1 = radius(n, 0);
  if (capStart) for (let i = 0; i < cap; i++) { const a = (1 - i / cap) * Math.PI / 2; pushRow(0, -Math.sin(a) * r0, Math.cos(a)); }
  for (let i = 0; i <= N; i++) pushRow(i / N, 0, 1);
  if (capEnd) for (let i = 1; i <= cap; i++) { const a = (i / cap) * Math.PI / 2; pushRow(1, Math.sin(a) * r1, Math.cos(a)); }
  const rows = rowsData.length, cols = radial + 1;
  const pos = new Float32Array(rows * cols * 3), uv = new Float32Array(rows * cols * 2), cs = new Float32Array(rows * cols);
  const X = new THREE.Vector3(), Y = new THREE.Vector3();
  let vlen = 0, perAvg = 0;
  for (const rd of rowsData) perAvg += 2 * Math.PI * radius(rd[2], 0) / rowsData.length;
  const repAll = Math.max(1, Math.round(perAvg / tile));
  for (let r = 0; r < rows; r++) {
    const [c, t, s, f] = rowsData[r];
    Y.crossVectors(t, S).normalize(); X.crossVectors(Y, t).normalize();
    if (r > 0) vlen += c.distanceTo(rowsData[r - 1][0]);
    const rep = repAll;
    for (let k = 0; k < cols; k++) {
      const ang = (k / radial) * Math.PI * 2;
      const rr = radius(s, ang) * f;
      const i = r * cols + k;
      pos[i * 3] = c.x + (X.x * Math.cos(ang) + Y.x * Math.sin(ang)) * rr;
      pos[i * 3 + 1] = c.y + (X.y * Math.cos(ang) + Y.y * Math.sin(ang)) * rr;
      pos[i * 3 + 2] = c.z + (X.z * Math.cos(ang) + Y.z * Math.sin(ang)) * rr;
      uv[i * 2] = (k / radial) * rep; uv[i * 2 + 1] = vlen / tile;
      cs[i] = s;
    }
  }
  const nor = new Float32Array(rows * cols * 3);
  const g = gridGeometry(pos, nor, uv, rows, cols);
  g.computeVertexNormals();
  // weld the seam column's normals and the domed poles
  const na = g.attributes.normal;
  for (let r = 0; r < rows; r++) {
    const a = r * cols, b = a + radial;
    const x = na.getX(a) + na.getX(b), y = na.getY(a) + na.getY(b), z = na.getZ(a) + na.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    na.setXYZ(a, x / l, y / l, z / l); na.setXYZ(b, x / l, y / l, z / l);
  }
  for (const r of [capStart ? 0 : -1, capEnd ? rows - 1 : -1]) {
    if (r < 0) continue;
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < cols; k++) { x += na.getX(r * cols + k); y += na.getY(r * cols + k); z += na.getZ(r * cols + k); }
    const l = Math.hypot(x, y, z) || 1;
    for (let k = 0; k < cols; k++) na.setXYZ(r * cols + k, x / l, y / l, z / l);
  }
  g.setAttribute("chainS", new THREE.BufferAttribute(cs, 1));
  // make sure faces and normals point away from the chain
  const mr = Math.floor(rows / 2), [mc] = rowsData[mr];
  const vi = mr * cols + 3;
  const out = (pos[vi * 3] - mc.x) * na.getX(vi) + (pos[vi * 3 + 1] - mc.y) * na.getY(vi) + (pos[vi * 3 + 2] - mc.z) * na.getZ(vi);
  if (out < 0) flipGeometry(g);
  return g;
}

/** A unit-ish blob: a UV sphere wrapped onto `sdf` from centre c (star-shaped parts: paws, hands, shoes). */
export function blob(sdf, c, { w = 24, h = 16, tile = 0.2 } = {}) {
  return wrap(sdf, [c[0], c[1] - 0.0005, c[2]], [c[0], c[1] + 0.0005, c[2]], { radial: w, rings: 1, cap: Math.round(h / 2), tile });
}

// ------------------------------------------------------------------ painting & skinning
const _c = new THREE.Color();
/** Linear-space colour from a palette hex (cached THREE.Color math). */
export const lin = (hex) => new THREE.Color(hex);
/** Blend linear colours: mixc(a, b, t) → new Color. */
export const mixc = (a, b, t) => new THREE.Color().copy(a).lerp(b, clamp(t, 0, 1));

/** Write a vertex-colour attribute: fn(x,y,z,nx,ny,nz,i) → THREE.Color. `gain` lifts for dark tiled maps. */
export function paint(geo, fn, gain = 1) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = fn(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), i);
    col[i * 3] = c.r * gain; col[i * 3 + 1] = c.g * gain; col[i * 3 + 2] = c.b * gain;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Write skinIndex/skinWeight: fn(x,y,z,i) → [[bone, w], ...] (normalised, top 4 kept). */
export function skin(geo, fn) {
  const p = geo.attributes.position;
  const si = new Uint16Array(p.count * 4), sw = new Float32Array(p.count * 4);
  for (let i = 0; i < p.count; i++) {
    let list = fn(p.getX(i), p.getY(i), p.getZ(i), i).filter((e) => e[1] > 1e-4);
    // merge duplicates
    const m = new Map(); for (const [b, w] of list) m.set(b, (m.get(b) || 0) + w);
    list = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = list.reduce((s, e) => s + e[1], 0) || 1;
    list.forEach(([b, w], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = w / tot; });
    if (!list.length) sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
  return geo;
}

/** Chain weights for a tube: bones[j] owns segment j; joints blend over `blend` of a segment. */
export function chainWeights(bones, blend = 0.3, extra = null) {
  return (s) => {
    const n = bones.length;
    const j = clamp(Math.floor(s), 0, n - 1), f = s - j;
    const out = [];
    if (f < blend && j > 0) { const w = 0.5 + 0.5 * (f / blend); out.push([bones[j], w], [bones[j - 1], 1 - w]); }
    else if (f > 1 - blend && j < n - 1) { const w = 0.5 + 0.5 * ((1 - f) / blend); out.push([bones[j], w], [bones[j + 1], 1 - w]); }
    else out.push([bones[j], 1]);
    return out;
  };
}

/** Merge geometries keeping only the listed attributes (drops helpers like chainS). */
export function merge(list, keep = ["position", "normal", "uv", "color", "skinIndex", "skinWeight"]) {
  const clean = list.map((g) => {
    let q = g.index ? g : g;
    for (const k of Object.keys(q.attributes)) if (!keep.includes(k)) q.deleteAttribute(k);
    return q;
  });
  return mergeGeometries(clean, false);
}

/** Transform a geometry's positions+normals by a matrix (in place). */
export const xform = (g, m4) => { g.applyMatrix4(m4); return g; };

// ------------------------------------------------------------------ pose blending
/**
 * Joints are animated by channels "<joint>.<x|y|z>" (radians added to the
 * joint's rest rotation) and "<joint>.<px|py|pz>" (metres added to its rest
 * position). Each animation is a function returning a channel map; the poser
 * keeps a weight per animation that eases (rate/s) toward the requested one,
 * and every frame evaluates all live animations and sums them by weight. So
 * cycles stay crisp while poses cross-fade and nothing ever snaps.
 */
export class Poser {
  constructor(joints, rate = 8) {
    this.j = joints; // name -> Object3D
    this.rest = {};
    for (const [k, o] of Object.entries(joints)) this.rest[k] = { r: o.rotation.clone(), p: o.position.clone() };
    this.w = new Map();
    this.rate = rate;
    this.started = false;
    this.out = {};
  }
  /** targets: Map/obj name -> weight (sums to 1). */
  blend(dt, targets) {
    const k = this.started ? 1 - Math.exp(-this.rate * dt) : 1;
    this.started = true;
    for (const name of new Set([...this.w.keys(), ...Object.keys(targets)])) {
      const cur = this.w.get(name) || 0, tg = targets[name] || 0;
      const v = cur + (tg - cur) * k;
      if (v < 1e-3 && tg === 0) this.w.delete(name); else this.w.set(name, v);
    }
    return this.w;
  }
  /** Evaluate: fns name -> () => channels. Returns summed channel map. */
  evaluate(fns) {
    const out = {}; let tot = 0;
    for (const [, w] of this.w) tot += w;
    tot = tot || 1;
    for (const [name, w] of this.w) {
      const f = fns[name]; if (!f) continue;
      const ch = f();
      for (const c in ch) out[c] = (out[c] || 0) + ch[c] * (w / tot);
    }
    this.out = out;
    return out;
  }
  apply(ch) {
    for (const [k, o] of Object.entries(this.j)) {
      const r = this.rest[k];
      o.rotation.set(r.r.x + (ch[k + ".x"] || 0), r.r.y + (ch[k + ".y"] || 0), r.r.z + (ch[k + ".z"] || 0));
      o.position.set(r.p.x + (ch[k + ".px"] || 0), r.p.y + (ch[k + ".py"] || 0), r.p.z + (ch[k + ".pz"] || 0));
    }
  }
}

/** Critically-damped-ish spring for secondary motion (ears, tails, hair). */
export class Spring {
  constructor(k = 120, c = 9) { this.x = 0; this.v = 0; this.k = k; this.c = c; }
  step(dt, target, force = 0) {
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (this.k * (target - this.x) - this.c * this.v + force) * h; this.x += this.v * h; }
    return this.x;
  }
}

/** Drop triangles whose three vertices all fail keep(i) (or any, with mode "any"). Returns g. */
export function cull(g, keep, mode = "any") {
  const ix = g.index.array, out = [];
  for (let i = 0; i < ix.length; i += 3) {
    const k = [keep(ix[i]), keep(ix[i + 1]), keep(ix[i + 2])];
    if (mode === "any" ? k[0] && k[1] && k[2] : k[0] || k[1] || k[2]) out.push(ix[i], ix[i + 1], ix[i + 2]);
  }
  g.setIndex(out);
  return g;
}

/**
 * An open surface of revolution about +Y (skirts, coat tails, aprons, cones):
 * prof(v) → [y, radius] for v in 0..1 (top to hem); angular span a0..a1 (0 = +Z front).
 * `bend(x,y,z,a,v)` may return a displaced [x,y,z]. Has `ang` and `vv` attributes.
 */
export function shell(prof, { a0 = -Math.PI, a1 = Math.PI, cols = 40, rows = 16, tile = 0.25, bend = null } = {}) {
  const C = cols + 1, R = rows + 1;
  const pos = new Float32Array(C * R * 3), uv = new Float32Array(C * R * 2), an = new Float32Array(C * R), vv = new Float32Array(C * R);
  for (let r = 0; r < R; r++) {
    const v = r / rows, [y, rad] = prof(v);
    for (let c = 0; c < C; c++) {
      const a = a0 + (a1 - a0) * (c / cols);
      let p = [Math.sin(a) * rad, y, Math.cos(a) * rad];
      if (bend) p = bend(p[0], p[1], p[2], a, v);
      const i = r * C + c;
      pos.set(p, i * 3); an[i] = a; vv[i] = v;
    }
  }
  arcUV(pos, uv, R, C, tile);
  const g = gridGeometry(pos, new Float32Array(C * R * 3), uv, R, C);
  g.computeVertexNormals();
  // outward check (from the axis)
  const n = g.attributes.normal, mid = Math.floor(R / 2) * C + Math.floor(C / 2);
  if (pos[mid * 3] * n.getX(mid) + pos[mid * 3 + 2] * n.getZ(mid) < 0) flipGeometry(g);
  g.setAttribute("ang", new THREE.BufferAttribute(an, 1));
  g.setAttribute("vv", new THREE.BufferAttribute(vv, 1));
  return g;
}

/**
 * Merge the plain rigid Mesh children of `parent` that share a material (and
 * attribute layout) into one mesh each — fewer draw calls for buttons, pouches,
 * rims. Children with their own children, skinned meshes and lights are left alone.
 */
export function consolidate(parent) {
  const groups = new Map();
  for (const c of [...parent.children]) {
    if (!c.isMesh || c.isSkinnedMesh || c.children.length || c.userData.keep) continue;
    const key = c.material.uuid + "|" + Object.keys(c.geometry.attributes).sort().join(",") + "|" + (c.geometry.index ? 1 : 0);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => { m.updateMatrix(); const g = m.geometry.clone(); g.applyMatrix4(m.matrix); return g; });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mm = new THREE.Mesh(merged, list[0].material);
    mm.castShadow = list.some((m) => m.castShadow); mm.receiveShadow = list.some((m) => m.receiveShadow);
    mm.visible = list[0].visible;
    for (const m of list) parent.remove(m);
    parent.add(mm);
  }
  return parent;
}

/** Count triangles under an object (for budgets). */
export function triCount(root) {
  let t = 0;
  root.traverse((o) => { if (o.isMesh && o.visible !== false) { const g = o.geometry; t += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
  return t;
}

// vehicles.js — parked and passing cars, Officer Vega's animal-services van,
// Dennis's old sedan.
//
// A car is a side profile (with real wheel arches) extruded across its width
// with a deep bevel, plus a greenhouse extruded the same way. After baking,
// one shape deformation runs over every static part (pinched nose and tail,
// tucked sills, tumblehome, crowned hood and roof), so the box becomes a
// rounded body and every attached detail (seams, glass, lamps) follows it.
// Wheels are lathe tyres + rims, kept as separate meshes so they roll.

import * as THREE from "three";
import { mat, color, bake } from "./materials.js";
import { signTexture } from "./textures.js";
import { P, rng, vary, mix, css } from "./palette.js";
import { lathe, rbox as rbox2, cyl, tube, T, put, mergeAll, extrudeSide, shapeFrom, sstep, clamp01, lerp, uid, paint, TAU, signMat } from "./props.js";

// ------------------------------------------------------------------ helpers

/** Rounded box with a single bevel segment unless asked (vehicle details are small). */
const rbox = (w, h, d, r, s = 1) => rbox2(w, h, d, r, s);

const KINDS = {
  sedan: {
    L: 4.6, W: 1.8, wf: 1.38, wr: -1.36, R: 0.32, sill: 0.3, belt: 0.95, th: 0.17, crown: 0.04,
    body: [[-2.3, 0.33, 0.08], [-2.34, 0.62, 0.12], [-2.27, 0.9, 0.1], [-1.65, 0.96, 0.12], [1.15, 0.96, 0.15], [2.15, 0.84, 0.2], [2.34, 0.6, 0.14], [2.3, 0.33, 0.08]],
    gh: { bf: 1.18, tf: 0.3, tr: -0.8, br: -1.62, roof: 1.44 }, splits: [-0.22], doors: [1.12, -0.22, -1.38],
  },
  hatch: {
    L: 3.95, W: 1.76, wf: 1.27, wr: -1.22, R: 0.3, sill: 0.29, belt: 0.96, th: 0.15, crown: 0.035,
    body: [[-1.96, 0.32, 0.08], [-1.99, 0.62, 0.1], [-1.93, 0.98, 0.06], [1.05, 0.97, 0.14], [1.82, 0.84, 0.2], [1.98, 0.6, 0.14], [1.95, 0.32, 0.08]],
    gh: { bf: 1.08, tf: 0.22, tr: -1.6, br: -1.9, roof: 1.5 }, splits: [-0.3, -1.25], doors: [1.02, -0.3, -1.2],
  },
  van: {
    L: 4.9, W: 1.92, wf: 1.6, wr: -1.5, R: 0.34, sill: 0.33, belt: 1.08, th: 0.1, crown: 0.03,
    body: [[-2.42, 0.36, 0.08], [-2.46, 0.7, 0.1], [-2.43, 1.08, 0.04], [1.6, 1.08, 0.12], [2.25, 0.96, 0.2], [2.44, 0.66, 0.14], [2.4, 0.36, 0.08]],
    gh: { bf: 1.6, tf: 0.82, tr: -2.32, br: -2.42, roof: 1.86 }, splits: [0.2, -1.15], doors: [1.55, 0.2, -1.1],
  },
  pickup: {
    L: 5.3, W: 1.92, wf: 1.72, wr: -1.62, R: 0.37, sill: 0.4, belt: 1.12, th: 0.12, crown: 0.03,
    body: [[-0.62, 0.42, 0.04], [-0.62, 1.12, 0.03], [1.1, 1.12, 0.15], [2.45, 1.0, 0.22], [2.64, 0.72, 0.14], [2.6, 0.42, 0.08]],
    gh: { bf: 1.05, tf: 0.35, tr: -0.42, br: -0.56, roof: 1.86 }, splits: [], doors: [1.0, -0.5], bed: true, rearZ: -2.68,
  },
};
KINDS.taxi = KINDS.sedan;

/** Body side outline: upper nodes, then the sill running front -> rear with wheel arches cut in. */
function bodyNodes(k, upper, arches) {
  const ar = k.R + 0.065, cy = k.R + 0.03;
  const a0 = Math.asin(clamp01((cy - k.sill) / ar));
  const out = [...upper];
  for (const wz of arches) out.push({ arc: [wz, cy, ar, -a0, Math.PI + a0, false] });
  return out;
}

/** Where the body outline crosses height y: { f: front-most z, r: rear-most z } incl. bevel growth. */
function profileZ(nodes, y, grow = 0.07) {
  let f = -1e9, r = 1e9;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i], b = nodes[(i + 1) % nodes.length];
    if ((a[1] - y) * (b[1] - y) > 0 || a[1] === b[1]) continue;
    const z = a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]);
    f = Math.max(f, z); r = Math.min(r, z);
  }
  return { f: f + grow, r: r - grow };
}
/** Decal text on a transparent canvas (alpha-tested), for vehicle livery. */
function decalMat(text, fg, font) {
  const key = "decal:" + text + fg + font;
  decalMat.c ||= new Map();
  if (decalMat.c.has(key)) return decalMat.c.get(key);
  const c = document.createElement("canvas"); c.width = 1024; c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = css(fg); x.font = font; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, 512, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.35, roughness: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  decalMat.c.set(key, m);
  return m;
}

/**
 * A quad from 4 corners (BL, BR, TR, TL), wound to face `n`, split into `nx`
 * columns so the body deformation (crown, tumblehome) bends it with the panel.
 */
function quad(a, b, c, d, n, nx = 10) {
  const g = new THREE.BufferGeometry();
  const ab = new THREE.Vector3().subVectors(b, a), ac = new THREE.Vector3().subVectors(c, a);
  const face = ab.cross(ac);
  const pts = [];
  for (let i = 0; i < nx; i++) {
    const t0 = i / nx, t1 = (i + 1) / nx;
    const A = a.clone().lerp(b, t0), B = a.clone().lerp(b, t1), C = d.clone().lerp(c, t1), D = d.clone().lerp(c, t0);
    pts.push(...(face.dot(n) >= 0 ? [A, B, C, A, C, D] : [A, C, B, A, D, C]));
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap((p) => [p.x, p.y, p.z]), 3));
  const nn = n.clone().normalize();
  g.setAttribute("normal", new THREE.Float32BufferAttribute(pts.flatMap(() => [nn.x, nn.y, nn.z]), 3));
  return g;
}

/** Side glass between pillars, on the greenhouse flank at |x| = xs. */
function sideGlass(polys, xs) {
  const out = [];
  for (const nodes of polys) {
    for (const s of [1, -1]) {
      const sh = shapeFrom(nodes.map(([z, y, r]) => [s > 0 ? -z : z, y, r]));
      const g = new THREE.ShapeGeometry(sh, 6);
      g.rotateY(s > 0 ? Math.PI / 2 : -Math.PI / 2);
      g.translate(s * xs, 0, 0);
      out.push(g);
    }
  }
  return out;
}

/** Lathe tyre + rim with spokes and lug nuts, axis along X, outer face +X. Two groups: [tyre, rim]. */
function wheelGeo(R, { tw = 0.21, spokes = 5, hubcap = false } = {}) {
  const rr = R * 0.66, h = tw / 2;
  const tyre = lathe([[rr + 0.004, -h + 0.016], [R - 0.035, -h], [R - 0.01, -h + 0.022], [R, -h + 0.055], [R - 0.003, -0.02], [R - 0.014, -0.012],
    [R - 0.014, 0.012], [R - 0.003, 0.02], [R, h - 0.055], [R - 0.01, h - 0.022], [R - 0.035, h], [rr + 0.004, h - 0.016]], 22);
  paint(tyre, (x, y, z, nx, ny, nz) => P.ramp("rubber", 7)[Math.abs(Math.hypot(x, z)) > R - 0.016 ? 2 : 3]);
  const rim = [];
  if (hubcap) {
    rim.push(lathe([[rr + 0.006, h - 0.012], [rr - 0.01, h - 0.006], [rr * 0.8, h - 0.012], [rr * 0.6, h - 0.004], [rr * 0.35, h + 0.004], [rr * 0.15, h + 0.014], [0, h + 0.016]], 22));
    for (let i = 0; i < 12; i++) rim.push(T(new THREE.BoxGeometry(rr * 0.3, 0.006, 0.012), rr * 0.7, h - 0.005, 0, 0, 0, 0).rotateY((i / 12) * TAU));
  } else {
    rim.push(lathe([[rr + 0.006, h - 0.01], [rr - 0.012, h - 0.012], [rr - 0.02, h - 0.045], [R * 0.32, h - 0.06], [R * 0.22, h - 0.026], [R * 0.12, h - 0.016], [0, h - 0.012]], 22));
    for (let i = 0; i < spokes; i++) {
      const sp = new THREE.BoxGeometry(rr - R * 0.16, 0.026, 0.05).translate((rr + R * 0.12) / 2, h - 0.03, 0);
      sp.rotateY((i / spokes) * TAU);
      rim.push(sp);
    }
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU + 0.3; rim.push(T(cyl(0.011, 0.011, 0.02, 6), Math.cos(a) * R * 0.17, h - 0.008, Math.sin(a) * R * 0.17)); }
  }
  const rimG = mergeAll(rim);
  paint(rimG, (x, y, z) => (Math.hypot(x, z) < R * 0.2 ? P.ramp(hubcap ? "chrome" : "steel", 7)[3] : P.ramp(hubcap ? "chrome" : "steel", 7)[5]));
  const g = mergeAll([tyre, rimG]);
  g.rotateZ(-Math.PI / 2);
  return g;
}

/** The shape deformation every static part goes through (see header). */
function deformer(k) {
  const hl = k.L / 2, hw = k.W / 2, roof = k.gh.roof;
  return (pos) => {
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i), y = pos.getY(i);
      const z = pos.getZ(i);
      const zn = Math.abs(z) / hl;
      const pinch = 1 - (k.pinch ?? 0.09) * Math.pow(sstep(0.5, 1.04, zn), 1.4);
      const tuck = 1 - 0.05 * (1 - sstep(k.sill, k.sill + 0.22, y));
      const f = y <= k.belt ? 1 - 0.035 * sstep(k.belt - 0.3, k.belt, y) : 0.965 - k.th * clamp01((y - k.belt) / (roof - k.belt));
      x *= pinch * tuck * f;
      const cr = Math.max(0, 1 - (x / hw) ** 2);
      y += k.crown * cr * sstep(k.belt - 0.35, k.belt, y);
      pos.setXYZ(i, x, y, z);
    }
    pos.needsUpdate = true;
  };
}

const plateTex = (text) => signTexture(text, { bg: P.plateWhite, fg: P.coatNavy, w: 256, h: 128, font: "bold 62px Helvetica, Arial, sans-serif", border: true });
function checkerMat() {
  if (checkerMat.m) return checkerMat.m;
  const c = document.createElement("canvas"); c.width = 256; c.height = 16;
  const x = c.getContext("2d");
  for (let i = 0; i < 32; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? css(P.trimCharcoal) : css(P.trimWhite); x.fillRect(i * 8, j * 8, 8, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(4, 1);
  return (checkerMat.m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 }));
}

/**
 * Build a vehicle from a spec. Returns the baked group with wheels, lights,
 * collider and helpers. Extra static parts can be added through spec.extra(g, k, mats).
 */
function buildVehicle(k, { seed = 1, paintCol, old = false, extra, windowsFn, windshield } = {}) {
  const r = rng(seed * 7 + 3);
  const g = new THREE.Group();
  const paintM = mat("color", { color: paintCol, roughness: old ? 0.42 : 0.24, metalness: old ? 0.05 : 0.12 });
  const trim = color(P.plasticBlack, 0.7);
  const chrome = mat("metal", { color: P.chrome, roughness: 0.2, metalness: 0.75 });
  const glass = mat("glass", { color: P.ramp("glassNight", 7)[4], roughness: 0.06 });
  const dark = trim;
  const head = mat("color", { color: P.headWhite, roughness: 0.1, emissive: P.headWhite, emissiveIntensity: 0.0, uid: uid() });
  const tail = mat("color", { color: P.ramp("tailRed", 7)[2], roughness: 0.15, emissive: P.tailRed, emissiveIntensity: 0.15, uid: uid() });
  const brake = mat("color", { color: P.ramp("tailRed", 7)[3], roughness: 0.15, emissive: P.tailRed, emissiveIntensity: 0, uid: uid() });
  const mats = { paintM, trim, chrome, glass, dark, head, tail, brake };
  const hl = k.L / 2, hw = k.W / 2, gh = k.gh;
  // ---- body + greenhouse
  const arches = k.bed ? [k.wf] : [k.wf, k.wr];
  put(g, extrudeSide(bodyNodes(k, k.body, arches), k.W, { bevel: 0.07, bevelSeg: 3, steps: 4, curveSeg: 8 }), paintM);
  const Wg = k.Wg ?? k.W - 0.22;
  const ghNodes = k.ghNodes ?? [[gh.br, k.belt - 0.06, 0], [gh.bf + 0.1, k.belt - 0.06, 0], [gh.bf, k.belt + 0.02, 0.04], [gh.tf, gh.roof, 0.16], [gh.tr, gh.roof + 0.01, 0.2], [gh.br, k.belt + 0.02, 0.06]];
  put(g, extrudeSide(ghNodes, Wg, { bevel: 0.05, bevelSeg: 2, steps: 4, curveSeg: 6 }), paintM);
  // ---- glass
  const glassG = [];
  const ws = windshield ?? [[gh.bf, k.belt + 0.02], [gh.tf, gh.roof]];
  const quadOn = ([z0, y0], [z1, y1], t0, t1, inset, out) => {
    const dz = z1 - z0, dy = y1 - y0, len = Math.hypot(dz, dy);
    const n = new THREE.Vector3(0, -dz / len, dy / len);
    if (n.z * (out) < 0) n.negate();
    const off = 0.05 + 0.006;
    const P0 = new THREE.Vector3(0, y0 + dy * t0, z0 + dz * t0).addScaledVector(n, off);
    const P1 = new THREE.Vector3(0, y0 + dy * t1, z0 + dz * t1).addScaledVector(n, off);
    const w0 = Wg / 2 - inset, w1 = Wg / 2 - inset - 0.03;
    return quad(new THREE.Vector3(-w0, P0.y, P0.z), new THREE.Vector3(w0, P0.y, P0.z), new THREE.Vector3(w1, P1.y, P1.z), new THREE.Vector3(-w1, P1.y, P1.z), n);
  };
  glassG.push(quadOn(ws[0], ws[1], 0.07, 0.8, 0.07, 1));
  if (!k.noRearGlass) glassG.push(quadOn([gh.br, k.belt + 0.02], [gh.tr, gh.roof], 0.08, 0.74, 0.08, -1));
  const xs = Wg / 2 + 0.004;
  const polys = windowsFn ? windowsFn(k) : (() => {
    const y0 = k.belt + 0.06, y1 = gh.roof - 0.075;
    const zf = (y) => gh.bf + (gh.tf - gh.bf) * (y - k.belt) / (gh.roof - k.belt) - 0.1;
    const zr = (y) => gh.br + (gh.tr - gh.br) * (y - k.belt) / (gh.roof - k.belt) + 0.11;
    const cuts = [zf(y0), ...k.splits, zr(y0)];
    const list = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const front = i === 0, rear = i === cuts.length - 2;
      const a = front ? null : cuts[i] - 0.05, b = rear ? null : cuts[i + 1] + 0.05;
      list.push([[b ?? zr(y0), y0, 0.035], [a ?? zf(y0), y0, 0.035], [a ?? zf(y1), y1, 0.05], [b ?? zr(y1), y1, 0.05]]);
    }
    return list;
  })();
  glassG.push(...sideGlass(polys, xs));
  put(g, mergeAll(glassG), glass);
  // ---- door seams, handles, mirrors
  const seams = [], chromeG = [];
  for (const s of [1, -1]) {
    for (const z of k.doors) seams.push(T(new THREE.BoxGeometry(0.008, k.belt - k.sill - 0.14, 0.01), s * (hw + 0.0005), (k.belt + k.sill) / 2 + 0.01, z));
    for (let i = 0; i < k.doors.length - 1; i++) chromeG.push(T(rbox(0.02, 0.026, 0.13, 0.008), s * (hw + 0.004), k.belt - 0.1, k.doors[i + 1] + 0.18));
    // mirror
    const mz = gh.bf - 0.14, my = k.belt + 0.08;
    put(g, T(rbox(0.13, 0.1, 0.17, 0.035), s * (Wg / 2 + 0.13), my, mz), paintM);
    seams.push(T(rbox(0.1, 0.03, 0.05, 0.01), s * (Wg / 2 + 0.05), my - 0.02, mz + 0.01));
    seams.push(T(new THREE.PlaneGeometry(0.1, 0.07), s * (Wg / 2 + 0.14), my, mz - 0.087, 0, Math.PI, 0));
  }
  // underbody + wheel wells
  seams.push(T(rbox(k.W - 0.24, 0.06, k.L - 0.6, 0.02), 0, k.sill - 0.02, (k.bed ? -0.2 : 0)));
  for (const wz of [k.wf, k.wr]) seams.push(T(rbox(k.W - 0.42, k.R * 1.7, k.R * 2.2, 0.05), 0, k.R + 0.06, wz));
  put(g, mergeAll(seams), dark);
  // ---- front: lamps, grille, bumper, plate
  const hy = k.headY ?? 0.72, ty = k.tailY ?? 0.8, by = k.sill + 0.12;
  const zH = profileZ(k.body, hy).f, zG = profileZ(k.body, hy - 0.08).f, zT = (k.rearZ ?? profileZ(k.body, ty).r), zB = profileZ(k.body, by);
  for (const s of [1, -1]) {
    put(g, T(rbox(0.34, 0.12, 0.14, 0.045), s * (hw - 0.3), hy, zH - 0.04), head);
    put(g, T(rbox(0.3, 0.13, 0.14, 0.04), s * (hw - 0.26), ty, zT + 0.035), tail);
    put(g, T(rbox(0.14, 0.06, 0.15, 0.02), s * (hw - 0.2), ty - 0.02, zT + 0.03), brake);
  }
  const grille = [T(rbox(k.W * 0.42, 0.15, 0.1, 0.03), 0, hy - 0.08, zG - 0.02)];
  put(g, mergeAll(grille), trim);
  for (let i = 0; i < 3; i++) chromeG.push(T(rbox(k.W * 0.4, 0.012, 0.02, 0.005), 0, hy - 0.13 + i * 0.045, zG + 0.035));
  const bumperM = old ? chrome : paintM;
  const zbf = zB.f + 0.02, zbr = (k.rearZ ?? zB.r) - 0.02;
  put(g, T(rbox(k.W - 0.02, 0.2, 0.2, 0.08, 2), 0, by, zbf - 0.06), bumperM);
  put(g, T(rbox(k.W - 0.02, 0.2, 0.2, 0.08, 2), 0, by, zbr + 0.06), bumperM);
  if (!old) for (const z of [zbf - 0.06, zbr + 0.06]) put(g, T(rbox(k.W - 0.06, 0.035, 0.212, 0.012), 0, by + 0.01, z), trim);
  put(g, T(rbox(k.W - 0.3, 0.08, 0.12, 0.03), 0, k.sill + 0.0, zbf - 0.1), trim);
  put(g, T(rbox(k.W - 0.3, 0.08, 0.12, 0.03), 0, k.sill + 0.0, zbr + 0.1), trim);
  const plate = new THREE.MeshStandardMaterial({ map: plateTex(["7", "4", "K", "D"][seed % 4] + ["RX", "BW", "TN", "LM"][Math.floor(r() * 4)] + " " + (100 + Math.floor(r() * 899))), roughness: 0.4 });
  put(g, T(new THREE.PlaneGeometry(0.32, 0.16), 0, by, zbf + 0.042), plate);
  put(g, T(new THREE.PlaneGeometry(0.32, 0.16), 0, by, zbr - 0.042, 0, Math.PI, 0), plate);
  chromeG.push(T(cyl(0.03, 0.03, 0.16, 12), hw - 0.45, k.sill - 0.02, zbr + 0.1, Math.PI / 2, 0, 0));
  if (old) for (const s of [1, -1]) chromeG.push(T(rbox(0.012, 0.025, k.L - 1.2, 0.006), s * (hw + 0.002), k.sill + 0.28, 0));
  else put(g, mergeAll([1, -1].map((s) => T(rbox(0.016, 0.045, (k.bed ? 1.9 : k.L - 1.9), 0.007), s * (hw + 0.003), k.sill + 0.2, k.bed ? 0.4 : (k.wf + k.wr) / 2))), trim);
  put(g, mergeAll(chromeG), chrome);
  if (extra) extra(g, k, mats, r);
  const out = bake(g);
  // shape pass over all static geometry
  const def = deformer(k);
  for (const m of out.children) if (m.isMesh && !m.userData.keep) { def(m.geometry.attributes.position); m.geometry.computeBoundingSphere(); }
  // wheels
  const wg = wheelGeo(k.R, { hubcap: old, tw: k.tw ?? 0.21 });
  const wheelM = mat("vcolor", { roughness: 0.55, metalness: 0.35 });
  const wheels = [];
  for (const wz of [k.wf, k.wr]) for (const s of [1, -1]) {
    const w = new THREE.Mesh(wg, wheelM);
    const zn = Math.abs(wz) / hl, pinch = 1 - (k.pinch ?? 0.09) * Math.pow(sstep(0.5, 1.04, zn), 1.4);
    w.position.set(s * (hw * pinch * 0.96 - (k.tw ?? 0.21) / 2 - 0.0), k.R, wz);
    w.rotation.order = "YXZ"; w.rotation.y = s > 0 ? 0 : Math.PI;
    w.userData = { keep: true, dir: s, front: wz > 0, baseY: w.rotation.y };
    w.castShadow = w.receiveShadow = true; w.name = "wheel";
    out.add(w); wheels.push(w);
  }
  out.userData.wheels = wheels;
  out.userData.lights = { head, tail, brake };
  out.userData.roll = (dist) => { for (const w of wheels) w.rotation.x += (dist / k.R) * w.userData.dir; };
  out.userData.steer = (a) => { for (const w of wheels) if (w.userData.front) w.rotation.y = w.userData.baseY + a; };
  out.userData.setLights = ({ head: h = 0, brake: b = 0 } = {}) => { head.emissiveIntensity = h * 2.5; brake.emissiveIntensity = b * 2.5; tail.emissiveIntensity = 0.15 + h * 0.6; };
  out.userData.collider = { w: k.W + 0.1, d: k.L + 0.1 };
  return out;
}

// ------------------------------------------------------------------ cars

const PAINTS = ["carRed", "carBlue", "carSilver", "carGreen", "carCharcoal", "trimWhite", "carBeige", "coatTeal"];

/**
 * car({ kind: "sedan"|"hatch"|"van"|"taxi"|"pickup", seed, color })
 * userData.wheels (keep meshes; roll(dist), steer(a)), userData.lights { head, tail, brake }
 * (emissive materials; setLights({ head, brake })), collider { w, d } (length along Z).
 */
export function car({ kind = "sedan", seed = 1, color: col, old = false } = {}) {
  const k = { ...(KINDS[kind] || KINDS.sedan) };
  const r = rng(seed * 13 + kind.length);
  let paintCol = col ?? (kind === "taxi" ? P.taxiYellow : vary(P[PAINTS[Math.floor(r() * PAINTS.length)]], r, { h: 4, s: 0.05, l: 0.04 }));
  if (old) Object.assign(k, { body: k.body.map(([z, y, rr]) => [z, y, rr * 0.55]), pinch: 0.05, th: 0.1, crown: 0.025 });
  const extra = (g, kk, mats) => {
    if (kind === "taxi") {
      const signM = new THREE.MeshStandardMaterial({ map: signTexture("TAXI", { bg: P.taxiYellow, fg: P.trimCharcoal, w: 256, h: 96, font: "bold 70px Helvetica, Arial, sans-serif" }), emissiveMap: null, emissive: P.taxiYellow, emissiveIntensity: 0, roughness: 0.4 });
      signM.userData.base = 0.8;
      (g.userData.windows ||= []).push(signM);
      const ry = kk.gh.roof + 0.04;
      put(g, T(rbox(0.62, 0.2, 0.24, 0.05), 0, ry + 0.1, -0.25), mats.trim);
      put(g, T(new THREE.PlaneGeometry(0.54, 0.15), 0, ry + 0.11, -0.25 + 0.123), signM);
      put(g, T(new THREE.PlaneGeometry(0.54, 0.15), 0, ry + 0.11, -0.25 - 0.123, 0, Math.PI, 0), signM);
      for (const s of [1, -1]) put(g, T(new THREE.PlaneGeometry(2.7, 0.07), s * (kk.W / 2 + 0.003), kk.belt - 0.16, 0, 0, s * Math.PI / 2, 0), checkerMat());
    }
    if (kk.bed) {
      // pickup bed: walls with the rear arch, floor, tailgate, rails
      const ar = kk.R + 0.065, cy = kk.R + 0.03, a0 = Math.asin(clamp01((cy - kk.sill) / ar));
      const wall = [[-2.65, kk.sill + 0.02, 0.05], [-2.65, kk.belt, 0.03], [-0.66, kk.belt, 0.03], [-0.66, kk.sill + 0.02, 0], { arc: [kk.wr, cy, ar, -a0, Math.PI + a0, false] }];
      for (const s of [1, -1]) put(g, extrudeSide(wall, 0.07, { bevel: 0.02, bevelSeg: 2, curveSeg: 8 }).translate(s * (kk.W / 2 - 0.035), 0, 0), mats.paintM);
      put(g, T(rbox(kk.W - 0.1, 0.62, 0.07, 0.025), 0, kk.belt - 0.31, -2.62), mats.paintM);
      put(g, T(rbox(kk.W - 0.12, 0.05, 1.95, 0.01), 0, 0.82, -1.64), mats.trim);
      put(g, T(rbox(kk.W - 0.1, 0.36, 0.05, 0.01), 0, 0.98, -0.66), mats.trim);
      for (const s of [1, -1]) put(g, T(rbox(0.1, 0.03, 2.0, 0.012), s * (kk.W / 2 - 0.04), kk.belt + 0.01, -1.64), mats.trim);
      put(g, T(rbox(kk.W - 0.3, 0.1, 2.0, 0.02), 0, 0.5, -1.64), mats.dark);
      put(g, T(rbox(0.22, 0.04, 0.03, 0.01), 0, kk.belt - 0.12, -2.66), mats.chrome);
    }
  };
  const k2 = kind === "pickup" ? { ...k, noRearGlass: false } : k;
  const out = buildVehicle(k2, { seed, paintCol, old, extra: (kind === "taxi" || k.bed) ? extra : null });
  out.name = "car:" + kind;
  return out;
}

/** Dennis's older beige sedan: boxier, chrome bumpers and trim, hubcaps. */
export function dennisSedan({ seed = 11 } = {}) {
  const out = car({ kind: "sedan", seed, color: P.carBeige, old: true });
  out.name = "dennisSedan";
  return out;
}

/**
 * Officer Vega's City Animal Services van: high-roof cargo van, light bar
 * (userData.lightbar = { red, blue, setOn(bool) }), side decals, barred rear
 * windows, ladder rack carrying a catch-pole.
 */
export function animalVan({ seed = 21 } = {}) {
  const k = {
    L: 5.6, W: 2.02, wf: 1.88, wr: -1.72, R: 0.36, sill: 0.38, belt: 1.2, th: 0.03, crown: 0.02, pinch: 0.06, tw: 0.23,
    headY: 0.82, tailY: 1.0, Wg: 1.98, noRearGlass: true,
    body: [[-2.8, 0.42, 0.06], [-2.82, 1.22, 0.04], [2.05, 1.22, 0.1], [2.62, 1.0, 0.22], [2.82, 0.7, 0.12], [2.78, 0.42, 0.08]],
    gh: { bf: 2.05, tf: 1.45, tr: -2.78, br: -2.8, roof: 2.62 },
    ghNodes: [[-2.81, 1.14, 0], [2.15, 1.14, 0], [2.05, 1.24, 0.05], [1.45, 1.92, 0.14], [1.05, 2.6, 0.32], [-2.78, 2.62, 0.1], [-2.81, 1.24, 0.03]],
    splits: [], doors: [2.0, 1.15, -0.9],
  };
  const r = rng(seed);
  const lbRed = mat("color", { color: P.ramp("sirenRed", 7)[2], roughness: 0.15, emissive: P.sirenRed, emissiveIntensity: 0, uid: uid() });
  const lbBlue = mat("color", { color: P.ramp("sirenBlue", 7)[2], roughness: 0.15, emissive: P.sirenBlue, emissiveIntensity: 0, uid: uid() });
  const extra = (g, kk, mats) => {
    const roof = 2.62;
    // light bar
    put(g, T(rbox(1.36, 0.08, 0.3, 0.03), 0, roof + 0.06, 0.6), mats.trim);
    for (let i = 0; i < 4; i++) put(g, T(rbox(0.3, 0.09, 0.26, 0.035), -0.48 + i * 0.32, roof + 0.13, 0.6), i % 2 ? lbBlue : lbRed);
    // side decal + stripe (decal reads front-to-back on both sides)
    const dm = decalMat("CITY ANIMAL SERVICES", P.uniformBlue, "bold 80px Helvetica, Arial, sans-serif");
    const xs = kk.Wg / 2 + 0.005, livery = [];
    for (const s of [1, -1]) {
      put(g, T(new THREE.PlaneGeometry(3.0, 0.375), s * xs, 1.95, -0.85, 0, s * Math.PI / 2, 0), dm);
      livery.push(paint(T(new THREE.PlaneGeometry(4.3, 0.09), s * (kk.W / 2 + 0.002), 1.0, -0.3, 0, s * Math.PI / 2, 0), P.uniformBlue));
      livery.push(paint(T(new THREE.PlaneGeometry(4.3, 0.03), s * (kk.W / 2 + 0.002), 0.92, -0.3, 0, s * Math.PI / 2, 0), P.awningMustard));
    }
    // rear doors: seam, barred windows, handles, step
    const rz = -2.81 - 0.056;
    const back = [];
    back.push(T(new THREE.BoxGeometry(0.012, 2.0, 0.01), 0, 1.4, rz));
    const glassR = [];
    for (const s of [1, -1]) {
      glassR.push(T(new THREE.PlaneGeometry(0.62, 0.48), s * 0.42, 1.95, rz - 0.002, 0, Math.PI, 0));
      for (let i = 0; i < 4; i++) back.push(T(cyl(0.008, 0.008, 0.48, 6), s * (0.2 + i * 0.145), 1.95, rz - 0.012));
    }
    put(g, mergeAll(back), mats.dark);
    put(g, mergeAll(glassR), mats.glass);
    put(g, T(rbox(0.04, 0.16, 0.03, 0.01), 0.1, 1.35, rz - 0.01), mats.chrome);
    put(g, T(rbox(kk.W - 0.2, 0.06, 0.25, 0.02), 0, 0.42, -2.92), mats.trim);
    // ladder rack with a catch-pole
    const rack = [];
    for (const z of [0.15, -2.4]) {
      rack.push(tube([[-0.85, roof + 0.16, z], [0.85, roof + 0.16, z]], 0.022, { rad: 8, seg: 2 }));
      for (const s of [1, -1]) rack.push(T(rbox(0.05, 0.16, 0.08, 0.01), s * 0.8, roof + 0.07, z));
    }
    for (const s of [1, -1]) rack.push(tube([[s * 0.7, roof + 0.19, 0.2], [s * 0.7, roof + 0.19, -2.45]], 0.018, { rad: 8, seg: 2 }));
    put(g, mergeAll(rack), mats.chrome);
    const pole = [tube([[0.42, roof + 0.21, 0.55], [0.42, roof + 0.21, -2.3]], 0.016, { rad: 8, seg: 2 }),
      tube([[0.42, roof + 0.21, -2.3], [0.42, roof + 0.21, -2.62]], 0.024, { rad: 8, seg: 2 })];
    pole.forEach((x) => paint(x, P.steel));
    livery.push(...pole, paint(T(new THREE.TorusGeometry(0.09, 0.012, 6, 20), 0.42, roof + 0.21, 0.64, Math.PI / 2, 0, 0), P.coatRed));
    put(g, mergeAll(livery), mat("vcolor", { roughness: 0.4, metalness: 0.2 }));
    put(g, T(cyl(0.028, 0.028, 0.3, 10), 0.42, roof + 0.21, -2.45, Math.PI / 2, 0, 0), mats.trim);
  };
  // only front door windows on a cargo van
  const windowsFn = (kk) => {
    const y0 = kk.belt + 0.08, y1 = 1.82;
    const zf = (y) => 2.05 + (1.45 - 2.05) * (y - 1.24) / (1.92 - 1.24) - 0.11;
    return [[[1.2, y0, 0.035], [zf(y0), y0, 0.035], [zf(y1), y1, 0.06], [1.2, y1, 0.05]]];
  };
  const out = buildVehicle(k, { seed, paintCol: P.vanWhite, extra, windowsFn, windshield: [[2.05, 1.24], [1.45, 1.92]] });
  const lightbar = { red: lbRed, blue: lbBlue, on: false };
  lightbar.setOn = (on) => { lightbar.on = !!on; if (!on) lbRed.emissiveIntensity = lbBlue.emissiveIntensity = 0; };
  out.userData.lightbar = lightbar;
  out.userData.update = (dt, { t = 0 } = {}) => {
    if (!lightbar.on) return;
    const ph = Math.floor(t * 6) % 4;
    lbRed.emissiveIntensity = ph < 2 && ph % 2 === 0 ? 4 : 0.2;
    lbBlue.emissiveIntensity = ph >= 2 && ph % 2 === 0 ? 4 : 0.2;
  };
  out.name = "animalVan";
  return out;
}

export const galleryItems = {
  sedan: () => car({ kind: "sedan", seed: 1 }),
  sedan2: () => car({ kind: "sedan", seed: 5 }),
  hatch: () => car({ kind: "hatch", seed: 2 }),
  hatch2: () => car({ kind: "hatch", seed: 7 }),
  van: () => car({ kind: "van", seed: 3 }),
  taxi: () => car({ kind: "taxi", seed: 4 }),
  pickup: () => car({ kind: "pickup", seed: 6 }),
  dennisSedan: () => dennisSedan(),
  animalVan: () => animalVan(),
  animalVanLit: () => { const v = animalVan({ seed: 22 }); v.userData.lightbar.setOn(true); v.userData.setLights({ head: 1 }); return v; },
};

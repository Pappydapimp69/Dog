// dog.js — Biscuit and the park dogs.
//
// One sculpted, skinned body (trunk, neck, legs, paws, tail) in a single fur
// draw call, painted per vertex so each coat has its saddle, pale belly, tan
// points, socks, blaze or brindle; plus a rigid head (skull + muzzle with a
// real stop), a hinged jaw with a tongue, separate floppy ears, glossy eyes
// with lids and catch-lights, and a wet nose. Rest pose faces +Z with the
// origin on the ground between the paws; ~0.55 m at the withers.
//
// Animation is procedural (sculpt.js Poser): gaits are chosen from speed
// (four-beat walk, trot, rotary gallop with spine flex) and poses cross-fade
// at ~8/s, with spring-driven ears, a wag wave down the tail, blinking and
// breathing layered on top.

import * as THREE from "three";
import { P, rng, vary, mix } from "./palette.js";
import { mat, color } from "./materials.js";
import {
  ellipsoid, capsule, roundBox, sphere, union, smin, smax, sstep, clamp, lerp,
  wrap, wrapPath, tube, blob, flipGeometry, paint, skin, chainWeights, merge, lin, mixc, fbm3, noise3,
  Poser, Spring, fixWinding, consolidate,
} from "./sculpt.js";

const FUR_GAIN = 1.62;          // the shared fur map averages ~0.6 linear; lift vertex colours to read as the swatch
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ skeleton layout (world rest positions, metres)
const J = {
  body: [0, 0.45, -0.2], chest: [0, 0.44, 0.04], neck: [0, 0.47, 0.21], head: [0, 0.6, 0.335],
  tail: [0, 0.49, -0.335], tailSeg: 0.056, tailN: 6,
};
const LEG = {
  f: { top: [0.062, 0.45, 0.17], hip: [0.068, 0.425, 0.165], knee: [0.078, 0.285, 0.09], ankle: [0.072, 0.1, 0.1], end: [0.072, 0.038, 0.112], foot: [0.072, 0.024, 0.128] },
  b: { top: [0.06, 0.445, -0.255], hip: [0.07, 0.425, -0.25], knee: [0.082, 0.28, -0.18], ankle: [0.076, 0.135, -0.292], end: [0.076, 0.038, -0.282], foot: [0.076, 0.024, -0.268] },
};
// head-local layout (origin at the head joint)
const HD = {
  eye: [0.033, 0.05, 0.098], eyeR: 0.0125, gaze: [0.3, 0.04, 1],
  nose: [0, 0.02, 0.234], jaw: [0, -0.02, 0.075], earBase: [0.043, 0.082, 0.018], mouth: [0, -0.044, 0.2],
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const pitchOf = (a, b) => { const dy = b[1] - a[1], dz = b[2] - a[2]; return Math.atan2(-dz, -dy); };

// ------------------------------------------------------------------ coats
// Each coat maps painted features (0..1 masks computed per vertex) to a colour.
function makeCoat(name, rnd) {
  const L = (hex) => lin(hex);
  const R = (n, i) => lin(P.ramp(n, 7)[i]);
  const white = L(mix(P.furCream, P.flour, 0.65));
  const n3 = (f) => fbm3(f.p[0] * 9, f.p[1] * 9, f.p[2] * 9);
  switch (name) {
    case "black-white": {
      const blk = L(P.furBlack), blk2 = R("furBlack", 4), wh = white;
      return (f) => {
        let c = mixc(blk, blk2, f.dorsal * 0.0 + (1 - f.dorsal) * 0.35);
        const w = Math.max(f.chest * 1.2, f.under * 0.6, sstep(0.35, 0.7, f.leg), f.paw, f.muzzle * 0.95, f.chin, f.blaze, f.tailTip, f.collarRing);
        c = mixc(c, wh, clamp(w, 0, 1));
        c = mixc(c, R("furBlack", 2), f.ear * 0.5);
        return c.multiplyScalar(0.92 + 0.16 * n3(f));
      };
    }
    case "golden": {
      const gold = L(vary(mix(P.furTan, P.hairBlond, 0.4), rnd, { h: 4, s: 0.05, l: 0.04 }));
      const deep = L(mix(P.furTan, P.furBrown, 0.35)), pale = L(mix(P.furCream, P.hairBlond, 0.3));
      return (f) => {
        let c = mixc(gold, deep, f.dorsal * 0.45 + f.ear * 0.55);
        c = mixc(c, pale, Math.max(f.under * 0.8, f.chest * 0.6, f.tailFeather * 0.7, f.muzzle * 0.35, f.breech * 0.5));
        return c.multiplyScalar(0.93 + 0.14 * n3(f));
      };
    }
    case "gray-brindle": {
      const base = L(mix(P.furGray, P.furTan, 0.3)), dark = L(mix(P.furBlack, P.furBrown, 0.3)), pale = L(mix(P.furGray, P.furCream, 0.5));
      return (f) => {
        const q = f.p;
        const stripe = sstep(0.5, 0.75, 0.5 + 0.5 * Math.sin(q[2] * 150 + q[1] * 25 + fbm3(q[0] * 9, q[1] * 9, q[2] * 9) * 10)) * (0.5 + 0.5 * fbm3(q[0] * 4 + 5, q[1] * 4, q[2] * 4));
        let c = mixc(base, dark, stripe * 1.2 * (1 - f.under) * (1 - f.chest) + f.dorsal * 0.2);
        c = mixc(c, pale, Math.max(f.under * 0.55, f.chest * 0.8 * (1 - sstep(0.5, 1, Math.abs(q[0]) * 30))));
        c = mixc(c, dark, Math.max(f.muzzle * 0.85, f.ear * 0.7, f.eye * 0.4));
        c = mixc(c, pale, f.paw * 0.5);
        return c.multiplyScalar(0.92 + 0.16 * n3(f));
      };
    }
    case "cream": {
      const cr = L(vary(mix(P.furCream, P.furTan, 0.4), rnd, { h: 4, s: 0.04, l: 0.03 })), tan = L(mix(P.furCream, P.furTan, 0.7)), wh = L(P.furCream);
      return (f) => {
        let c = mixc(cr, tan, f.dorsal * 0.35 + f.ear * 0.8 + f.muzzle * 0.15);
        c = mixc(c, wh, Math.max(f.under, f.chest * 0.7, f.paw * 0.6));
        return c.multiplyScalar(0.94 + 0.12 * n3(f));
      };
    }
    case "spotted": {
      const wh = white, blk = L(P.furBlack), liver = R("furBrown", 1);
      const spotCol = rnd() < 0.5 ? blk : liver;
      const spots = [];
      for (let i = 0; i < 26; i++) spots.push([(rnd() - 0.5) * 0.26, 0.28 + rnd() * 0.32, -0.38 + rnd() * 0.75, 0.018 + rnd() * 0.03]);
      const eyePatch = rnd() < 0.6 ? (rnd() < 0.5 ? 1 : -1) : 0;
      return (f) => {
        const q = f.wp;
        let s = 0;
        for (const [x, y, z, r] of spots) {
          const d = Math.hypot(q[0] - x, (q[1] - y) * 0.9, q[2] - z) + (noise3(q[0] * 60, q[1] * 60, q[2] * 60) - 0.5) * 0.012;
          s = Math.max(s, 1 - sstep(r * 0.85, r, d));
        }
        s *= 1 - f.under * 0.8;
        let c = mixc(wh, spotCol, s);
        c = mixc(c, spotCol, Math.max(f.ear * 0.95, eyePatch && f.side === eyePatch ? f.eye * 1.0 : 0));
        return c.multiplyScalar(0.95 + 0.1 * n3(f));
      };
    }
    default: { // "biscuit": red-brown with tan points, going gray at the muzzle and round the eyes
      const back = R("furBrown", 2), mid = L(P.furBrown), tan = L(P.furTan);
      const tanLight = L(mix(P.furTan, P.furCream, 0.35)), gray = L(mix(P.furGray, P.furCream, 0.25)), earC = R("furBrown", 1);
      return (f) => {
        let c = mixc(mid, back, f.dorsal * 0.85);
        const tanAmt = Math.max(f.under * 0.95, sstep(0.15, 0.85, f.leg) * 0.9, f.chest * 0.85, f.cheek, f.brow, f.breech * 0.7, f.tailUnder * 0.6, f.muzzle * 0.8);
        c = mixc(c, tan, clamp(tanAmt, 0, 1));
        c = mixc(c, tanLight, Math.max(f.under * 0.5, f.paw * 0.4, f.chest * 0.35));
        c = mixc(c, gray, Math.max(f.muzzle * (0.25 + 0.3 * f.chin) + f.frost * 0.4, f.eye * 0.38, f.brow * 0.25, f.chin * 0.6));
        c = mixc(c, earC, f.ear * 0.6 * (1 - f.earIn * 0.5));
        return c.multiplyScalar(0.92 + 0.16 * n3(f));
      };
    }
  }
}

// shapes are the same for every coat: wrap once, clone per dog (the field marching is the slow part)
const _geo = new Map();
const memo = (key, make) => { if (!_geo.has(key)) _geo.set(key, make()); return _geo.get(key).clone(); };

// default feature mask (everything 0)
const F0 = () => ({ dorsal: 0, under: 0, chest: 0, leg: 0, paw: 0, muzzle: 0, chin: 0, cheek: 0, eye: 0, brow: 0, blaze: 0, ear: 0, earIn: 0, tailTip: 0, tailUnder: 0, tailFeather: 0, breech: 0, collarRing: 0, frost: 0, side: 0, p: [0, 0, 0], wp: [0, 0, 0] });

// per-coat build variations
const BUILD = {
  biscuit: { ear: "semi", earLen: 1.05, tail: 1, plume: 0.15, muzzle: 0.9, size: 1 },
  "black-white": { ear: "semi-prick", earLen: 0.9, tail: 1.05, plume: 0.5, muzzle: 0.95, size: 0.95 },
  golden: { ear: "drop", earLen: 1.2, tail: 1.1, plume: 1, muzzle: 0.98, size: 1.08 },
  "gray-brindle": { ear: "rose", earLen: 0.9, tail: 0.95, plume: 0, muzzle: 0.85, size: 1.02 },
  cream: { ear: "drop", earLen: 1.05, tail: 0.95, plume: 0.35, muzzle: 0.86, size: 0.86 },
  spotted: { ear: "drop", earLen: 0.95, tail: 1.05, plume: 0, muzzle: 0.94, size: 1.04 },
};

// ------------------------------------------------------------------ geometry
function trunkField() {
  const parts = [
    [ellipsoid([0, 0.43, 0.06], [0.1, 0.126, 0.2]), 0],
    [ellipsoid([0, 0.4, 0.17], [0.082, 0.1, 0.1]), 0.05],
    [ellipsoid([0, 0.462, -0.12], [0.076, 0.068, 0.16]), 0.07],
    [ellipsoid([0, 0.457, -0.25], [0.088, 0.078, 0.1]), 0.06],
    [ellipsoid([0, 0.465, -0.31], [0.058, 0.055, 0.05]), 0.04],
    [capsule([0.052, 0.435, -0.255], [0.07, 0.31, -0.205], 0.066, 0.044), 0.06],
    [capsule([-0.052, 0.435, -0.255], [-0.07, 0.31, -0.205], 0.066, 0.044), 0.06],
    [ellipsoid([0.05, 0.44, 0.15], [0.045, 0.1, 0.075]), 0.06],
    [ellipsoid([-0.05, 0.44, 0.15], [0.045, 0.1, 0.075]), 0.06],
    [ellipsoid([0.062, 0.34, 0.125], [0.038, 0.07, 0.055]), 0.04],
    [ellipsoid([-0.062, 0.34, 0.125], [0.038, 0.07, 0.055]), 0.04],
    [ellipsoid([0, 0.505, 0.12], [0.056, 0.05, 0.1]), 0.06],
  ];
  return union(parts);
}
function neckField() {
  return union([
    [capsule([0, 0.455, 0.19], [0, 0.61, 0.335], 0.078, 0.058), 0],
    [ellipsoid([0, 0.5, 0.27], [0.055, 0.06, 0.05]), 0.03], // throat / dewlap fullness
  ]);
}
function headField(b) {
  const m = b.muzzle;
  const muzzleBox = roundBox([0, 0.0, 0.16 * m + 0.005], [0.012, 0.01, 0.045 * m], 0.026);
  const muzzle = (x, y, z) => { const s = 1 - 0.24 * sstep(0.1, 0.235 * m, z); return muzzleBox(x / s, y + 0.008 * sstep(0.14, 0.24, z), z) * s; };
  const eyeL = sphere(HD.eye, HD.eyeR * 0.95), eyeR = sphere([-HD.eye[0], HD.eye[1], HD.eye[2]], HD.eyeR * 0.95);
  const base = union([
    [ellipsoid([0, 0.036, 0.042], [0.062, 0.06, 0.072]), 0],
    [ellipsoid([0, 0.02, -0.01], [0.05, 0.05, 0.05]), 0.03],
    [ellipsoid([0.034, 0.0, 0.085], [0.034, 0.036, 0.045]), 0.03],
    [ellipsoid([-0.034, 0.0, 0.085], [0.034, 0.036, 0.045]), 0.03],
    [muzzle, 0.035],
    [ellipsoid([0.02, -0.027, 0.17 * m], [0.021, 0.02, 0.052 * m]), 0.015],
    [ellipsoid([-0.02, -0.027, 0.17 * m], [0.021, 0.02, 0.052 * m]), 0.015],
    [ellipsoid([0.029, 0.067, 0.094], [0.021, 0.013, 0.02]), 0.02],
    [ellipsoid([-0.029, 0.067, 0.094], [0.021, 0.013, 0.02]), 0.02],
  ]);
  return (x, y, z) => smax(smax(base(x, y, z), -eyeL(x, y, z), 0.006), -eyeR(x, y, z), 0.006);
}
function jawField(b) {
  const m = b.muzzle;
  const box = roundBox([0, -0.02, 0.066 * m], [0.008, 0.004, 0.042 * m], 0.0145);
  return (x, y, z) => { const s = 1 - 0.25 * sstep(0.02, 0.13 * m, z); return box(x / s, y, z) * s; };
}

/** Ray-march to a field's surface from o along d. */
function surfaceAlong(sdf, o, d) {
  const n = Math.hypot(...d), dir = d.map((v) => v / n);
  let t = 0;
  for (let i = 0; i < 200; i++) { const p = o.map((v, k) => v + dir[k] * t); if (sdf(...p) >= 0) break; t += 0.0015; }
  return o.map((v, k) => v + dir[k] * t);
}

function earGeometry(b, left) {
  const len = 0.1 * b.earLen, wid = 0.076 * (0.9 + 0.1 * b.earLen);
  const g = new THREE.SphereGeometry(1, 18, 14);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const u = (1 - y) / 2; // 0 base .. 1 tip
    const w = wid * 0.5 * (0.78 + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.25)) - 0.2 * u);
    const thick = 0.0055 * (1 - 0.5 * u) + 0.0015;
    let X = x * thick, Y = -u * len, Z = z * w / Math.max(0.2, Math.sqrt(Math.max(0, 1 - y * y))) * Math.sqrt(Math.max(0, 1 - y * y));
    // cup (concave toward the head) and curl the tip back in toward the cheek
    X += 0.012 * Math.sin(Math.PI * u) - 0.012 * u * u + (Z * Z) * 1.6;
    Z += 0.008 * u; // tip drifts forward a touch
    p.setXYZ(i, left ? X : -X, Y, Z);
  }
  if (!left) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } }
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ build
export function createDog({ coat = "biscuit", seed = 1, collar = false } = {}) {
  const rnd = rng(seed * 7919 + 13);
  const b = { ...(BUILD[coat] || BUILD.biscuit) };
  if (coat !== "biscuit") b.size *= 0.92 + rnd() * 0.16;
  const coatRaw = makeCoat(coat, rnd);
  // lift for the fur map, with a soft knee so pale coats stay creamy instead of blowing out to gray-white
  const coatFn = (f) => {
    const c = coatRaw(f).multiplyScalar(FUR_GAIN);
    const m = Math.max(c.r, c.g, c.b);
    if (m > 0.8) c.multiplyScalar((0.8 + (m - 0.8) * 0.35) / m);
    return c;
  };

  const dog = new THREE.Group();
  dog.name = "dog:" + coat;
  const root = new THREE.Group(); root.scale.setScalar(b.size); dog.add(root);

  // materials: fur is cloned per dog so its wetness is its own
  const fur = mat("fur").clone();
  fur.userData = { ...fur.userData };
  const furDry = { rough: fur.roughness, bump: fur.bumpScale };
  const eyeMat = mat("vcolor", { roughness: 0.08 });
  const noseMat = color(P.noseBlack, 0.3);
  const mouthMat = color(P.ramp("tongue", 7)[1], 0.6);
  const tongueMat = color(P.tongue, 0.45);
  const glint = mat("glow", { color: P.flour });

  // ---- bones
  const bone = (name) => { const o = new THREE.Bone(); o.name = name; return o; };
  const bones = [];
  const add = (b0) => { bones.push(b0); return bones.length - 1; };
  const body = bone("body"), chest = bone("chest"), neck = bone("neck"), head = bone("head");
  body.position.set(...J.body); chest.position.set(...sub(J.chest, J.body)); neck.position.set(...sub(J.neck, J.chest)); head.position.set(...sub(J.head, J.neck));
  body.add(chest); chest.add(neck); neck.add(head);
  const iBody = add(body), iChest = add(chest), iNeck = add(neck), iHead = add(head);
  const tail = [];
  let prev = body, prevPos = J.body;
  for (let i = 0; i < J.tailN; i++) {
    const t = bone("tail" + i);
    const pos = i === 0 ? J.tail : [0, J.tail[1], J.tail[2] - J.tailSeg * i * b.tail];
    t.position.set(...sub(pos, prevPos)); prev.add(t); prev = t; prevPos = pos; tail.push(t);
  }
  const iTail = tail.map(add);
  const legs = {}, legIdx = {};
  for (const key of ["fl", "fr", "bl", "br"]) {
    const L = LEG[key[0]], sx = key[1] === "l" ? 1 : -1;
    const w = (q) => [q[0] * sx, q[1], q[2]];
    const parent = key[0] === "f" ? chest : body, parentPos = key[0] === "f" ? J.chest : J.body;
    const upper = bone(key + "Upper"), lower = bone(key + "Lower"), paw = bone(key + "Paw"), foot = bone(key + "Foot");
    upper.position.set(...sub(w(L.hip), parentPos)); lower.position.set(...sub(w(L.knee), w(L.hip)));
    paw.position.set(...sub(w(L.ankle), w(L.knee))); foot.position.set(...sub(w(L.end), w(L.ankle)));
    parent.add(upper); upper.add(lower); lower.add(paw); paw.add(foot);
    legs[key] = { upper, lower, paw, foot };
    legIdx[key] = [add(upper), add(lower), add(paw), add(foot)];
  }
  root.add(body);
  root.updateMatrixWorld(true);

  // ---- painting helpers
  const feat = (x, y, z, f) => { f.wp = [x, y, z]; f.p = [x + seed * 1.37, y, z]; f.side = Math.sign(x); return f; };

  // ---- trunk flowing into the neck: one surface wrapped along a bent spine
  const tField = trunkField(), nF = neckField();
  const neckAll = (x, y, z) => smin(nF(x, y, z), tField(x, y, z), 0.05);
  const nA = [0, 0.5, 0.235], nB = [0, 0.6, 0.325];
  const nAx = sub(nB, nA);
  const spine = [[0, 0.45, -0.31], [0, 0.445, -0.1], [0, 0.425, 0.06], [0, 0.45, 0.17], [0, 0.52, 0.26], [0, 0.6, 0.33]];
  const trunk = memo("trunk", () => wrapPath(neckAll, spine, { radial: 40, rings: 50, cap: 8, tile: 0.22, smoothT: 0.22 }));
  const tS0 = trunk.attributes.chainS;
  paint(trunk, (x, y, z, nx, ny, nz, i) => {
    const s = tS0.getX(i);
    const f = feat(x, y, z, F0());
    f.dorsal = sstep(0.2, 0.85, ny) * sstep(0.42, 0.5, y);
    f.under = sstep(0.05, -0.6, ny) * sstep(0.45, 0.36, y);
    f.chest = sstep(0.13, 0.24, z) * sstep(0.5, 0.36, y) * sstep(-0.2, 0.5, nz) * (1 - sstep(0.04, 0.085, Math.abs(x)) * 0.6);
    f.leg = sstep(0.36, 0.28, y) * sstep(0.03, 0.06, Math.abs(x));
    f.breech = sstep(-0.24, -0.3, z) * sstep(0.44, 0.34, y) * sstep(-0.1, -0.6, nz);
    const c1 = coatFn(f);
    const kN = sstep(2.7, 3.5, s);
    if (kN <= 0) return c1;
    const g = feat(x, y, z, F0());
    g.dorsal = sstep(0.1, 0.8, ny * 0.7 - nz * 0.7);
    g.chest = sstep(0.15, 0.75, ny * -0.55 + nz * 0.83) * (1 - sstep(0.03, 0.07, Math.abs(x)) * 0.5);
    const u = ((x - nA[0]) * nAx[0] + (y - nA[1]) * nAx[1] + (z - nA[2]) * nAx[2]) / (nAx[0] ** 2 + nAx[1] ** 2 + nAx[2] ** 2);
    g.collarRing = (1 - sstep(0.12, 0.3, Math.abs(u - 0.15))) * 0.95;
    return mixc(c1, coatFn(g), kN);
  });
  skin(trunk, (x, y, z, i) => {
    const s = tS0.getX(i);
    const wc = sstep(-0.14, 0.07, z), wn = sstep(2.75, 3.7, s), wh = sstep(4.3, 4.95, s) * 0.8;
    const out = [[iBody, (1 - wc) * (1 - wn)], [iChest, wc * (1 - wn)], [iNeck, wn * (1 - wh)], [iHead, wn * wh]];
    const sd = x >= 0 ? "l" : "r", ax = Math.abs(x);
    const dh = Math.hypot(ax - 0.07, y - 0.37, z + 0.23);
    const whp = (1 - sstep(0.04, 0.12, dh)) * sstep(0.025, 0.065, ax) * sstep(0.44, 0.36, y) * 0.85;
    if (whp > 0) { for (const e of out) e[1] *= 1 - whp; out.push([legIdx["b" + sd][0], whp]); }
    const df = Math.hypot(ax - 0.07, y - 0.32, z - 0.11);
    const wf = (1 - sstep(0.03, 0.1, df)) * sstep(0.03, 0.07, ax) * sstep(0.4, 0.33, y) * 0.8;
    if (wf > 0) { for (const e of out) e[1] *= 1 - wf; out.push([legIdx["f" + sd][0], wf]); }
    return out;
  });

  // ---- legs
  const legGeos = [];
  for (const key of ["fl", "fr", "bl", "br"]) {
    const L = LEG[key[0]], sx = key[1] === "l" ? 1 : -1, front = key[0] === "f";
    const w = (q) => [q[0] * sx, q[1], q[2]];
    const pts = [w(L.top), w(L.hip), w(L.knee), w(L.ankle), w(L.end)];
    const rad = front
      ? (s, a) => {
        const sa = Math.sin(a);
        let r = s < 1 ? 0.04 : s < 2 ? lerp(0.043, 0.035, sstep(1, 2, s)) : s < 3 ? lerp(0.034, 0.025, sstep(2.1, 3, s)) : lerp(0.025, 0.027, sstep(3, 4, s));
        if (s > 1 && s < 2.3) r *= 1 + 0.25 * Math.abs(sa) * (1 - sstep(1.6, 2.2, s));
        r += 0.011 * Math.exp(-((s - 2.05) ** 2) / 0.02) * Math.max(0, -sa) ** 2; // elbow point
        r += 0.004 * Math.exp(-((s - 3) ** 2) / 0.03) * Math.max(0, sa); // wrist
        return r;
      }
      : (s, a) => {
        const sa = Math.sin(a);
        let r = s < 1 ? 0.05 : s < 2 ? lerp(0.05, 0.041, sstep(1, 2.05, s)) : s < 3 ? lerp(0.04, 0.021, sstep(2.05, 3, s)) : lerp(0.021, 0.025, sstep(3, 4, s));
        if (s < 2.2) r *= 1 + 0.38 * Math.abs(sa) * (1 - sstep(1.4, 2.2, s)); // broad thigh seen from the side
        if (s > 2 && s < 3) r *= 1 + 0.2 * Math.abs(sa) * (1 - sstep(2.3, 2.9, s)); // gaskin
        r += 0.012 * Math.exp(-((s - 2.95) ** 2) / 0.012) * Math.max(0, -sa) ** 2; // point of hock
        return r;
      };
    const g = memo("leg" + key, () => tube(pts, rad, { radial: 16, perSeg: 7, side: [1, 0, 0], cap: 3, tile: 0.16, capStart: true, capEnd: false }));
    const cw = chainWeights([front ? iChest : iBody, ...legIdx[key].slice(0, 3)], 0.28);
    const sAt = g.attributes.chainS;
    skin(g, (x, y, z, i) => cw(sAt.getX(i)));
    paint(g, (x, y, z, nx, ny, nz, i) => {
      const s = sAt.getX(i);
      const f = feat(x, y, z, F0());
      f.leg = sstep(front ? 1.5 : 1.8, front ? 2.4 : 2.7, s);
      const inner = sstep(0.1, 0.8, -nx * sx);
      f.under = inner * 0.6 * sstep(0.8, 1.6, s);
      f.dorsal = sstep(0.3, 0.9, ny) * (1 - f.leg);
      f.breech = front ? 0 : sstep(1.2, 1.8, s) * sstep(0.0, -0.7, nz) * (1 - f.leg);
      f.paw = sstep(3.3, 3.9, s);
      return coatFn(f);
    });
    legGeos.push(g);
    // paw: a pad with four toes, flat underneath
    const fc = w(L.foot), sc = front ? 1.12 : 1.04;
    const toes = [-0.5, -0.17, 0.17, 0.5].map((a, k) => {
      const rr = (k === 0 || k === 3 ? 0.0115 : 0.0128) * sc;
      return [sphere([fc[0] + Math.sin(a) * 0.024 * sc, 0.014, fc[2] + Math.cos(a) * 0.027 * sc - 0.001 * Math.abs(a)], rr), 0.005];
    });
    const pf = union([[ellipsoid([fc[0], fc[1] + 0.002, fc[2] - 0.006], [0.027 * sc, 0.021, 0.033 * sc]), 0], ...toes,
      [capsule(w(L.end), [fc[0], fc[1] + 0.01, fc[2] - 0.01], 0.021, 0.022), 0.012]]);
    const pawF = (x, y, z) => smax(pf(x, y, z), 0.0015 - y, 0.008);
    const pg = memo("paw" + key, () => blob(pawF, [fc[0], fc[1] + 0.006, fc[2] - 0.004], { w: 22, h: 14, tile: 0.2 }));
    paint(pg, (x, y, z, nx, ny, nz) => { const f = feat(x, y, z, F0()); f.leg = 1; f.paw = 1; f.under = 0.3 * sstep(0, -0.8, ny); return coatFn(f); });
    skin(pg, () => [[legIdx[key][3], 1]]);
    legGeos.push(pg);
  }

  // ---- tail (bound straight back; its resting curve is a pose)
  const tPts = [[0, J.tail[1] - 0.004, J.tail[2] + 0.04]];
  for (let i = 0; i <= J.tailN; i++) tPts.push([0, J.tail[1], J.tail[2] - J.tailSeg * i * b.tail]);
  const tailR = (s, a) => {
    const u = clamp((s - 1) / J.tailN, 0, 1);
    let r = s < 1 ? 0.03 : 0.029 * (1 - u) ** 0.8 + 0.006 + 0.004 * Math.sin(Math.PI * u);
    r *= 1 + b.plume * 0.9 * Math.max(0, Math.sin(a)) * sstep(0.1, 0.4, u) * (1 - sstep(0.8, 1, u));
    return r;
  };
  const tailG = memo("tail" + b.tail + ":" + b.plume, () => tube(tPts, tailR, { radial: 14, perSeg: 5, side: [1, 0, 0], cap: 4, tile: 0.2, capStart: true, capEnd: true }));
  const tS = tailG.attributes.chainS, tcw = chainWeights([iBody, ...iTail], 0.4);
  skin(tailG, (x, y, z, i) => tcw(Math.min(tS.getX(i), J.tailN + 0.999)));
  paint(tailG, (x, y, z, nx, ny, nz, i) => {
    const s = tS.getX(i), f = feat(x, y, z, F0());
    f.dorsal = sstep(0.0, 0.8, ny);
    f.tailUnder = sstep(0.1, -0.7, ny);
    f.tailFeather = f.tailUnder * sstep(1.5, 2.5, s);
    f.tailTip = sstep(J.tailN - 0.3, J.tailN + 0.6, s);
    return coatFn(f);
  });

  // ---- one skinned body
  const bodyGeo = merge([trunk, ...legGeos, tailG]);
  const bodyMesh = new THREE.SkinnedMesh(bodyGeo, fur);
  bodyMesh.name = "dogBody";
  bodyMesh.castShadow = bodyMesh.receiveShadow = true;
  bodyMesh.frustumCulled = false;
  root.add(bodyMesh);
  dog.updateMatrixWorld(true);
  bodyMesh.bind(new THREE.Skeleton(bones), bodyMesh.matrixWorld);

  // ---- head (rigid, head-local; drawn a little large — a lovable head)
  const hg = new THREE.Group(); hg.scale.setScalar(1.1); head.add(hg);
  const hF = headField(b);
  const headG = memo("head" + b.muzzle, () => wrap(hF, [0, 0.03, -0.02], [0, 0.0, 0.2 * b.muzzle], { radial: 44, rings: 24, cap: 10, tile: 0.11 }));
  const eyeC = [HD.eye[0], HD.eye[1], HD.eye[2]];
  const headFeat = (x, y, z, nx, ny, nz, f) => {
    const ax = Math.abs(x);
    f.p = [x + seed * 1.37 + 3, y + 1, z]; f.wp = [x, y + 0.62, z + 0.33]; f.side = Math.sign(x);
    f.muzzle = sstep(0.105, 0.15, z) * (1 - sstep(0.05, 0.075, y) * 0.5);
    f.chin = sstep(0.12, 0.18, z) * sstep(-0.01, -0.035, y);
    f.frost = sstep(0.17, 0.215, z) * (0.6 + 0.4 * noise3(x * 300, y * 300, z * 300));
    f.cheek = sstep(0.055, 0.1, z) * sstep(0.005, -0.025, y) * sstep(0.015, 0.035, ax) * (1 - f.muzzle * 0.3);
    const de = Math.hypot(ax - eyeC[0], y - eyeC[1], z - eyeC[2]);
    f.eye = 1 - sstep(0.013, 0.03, de);
    const db = Math.hypot(ax - (eyeC[0] + 0.004), y - (eyeC[1] + 0.024), z - (eyeC[2] - 0.006));
    f.brow = 1 - sstep(0.006, 0.0125, db);
    f.blaze = (1 - sstep(0.006, 0.016, ax + Math.max(0, 0.07 - z) * 0.25)) * sstep(0.02, 0.05, y) * sstep(0.0, 0.05, z);
    f.dorsal = sstep(0.3, 0.9, ny) * (1 - sstep(0.06, 0.11, z)) * 0.6;
    return f;
  };
  paint(headG, (x, y, z, nx, ny, nz) => coatFn(headFeat(x, y, z, nx, ny, nz, F0())), FUR_GAIN);
  const headMesh = new THREE.Mesh(headG, fur); headMesh.castShadow = headMesh.receiveShadow = true;
  hg.add(headMesh);
  // mouth interior (shows when the jaw drops)
  const palate = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8).scale(0.022, 0.007, 0.055 * b.muzzle).translate(0, -0.03, 0.15 * b.muzzle), mouthMat);
  hg.add(palate);

  // jaw + tongue
  const jaw = new THREE.Object3D(); jaw.name = "jaw"; jaw.position.set(...HD.jaw); hg.add(jaw);
  const jF = jawField(b);
  const jawG = memo("jaw" + b.muzzle, () => wrap(jF, [0, -0.019, 0.03], [0, -0.019, 0.11 * b.muzzle], { radial: 22, rings: 10, cap: 5, tile: 0.18 }));
  paint(jawG, (x, y, z, nx, ny, nz) => {
    const f = headFeat(x, y + HD.jaw[1], z + HD.jaw[2], nx, ny, nz, F0());
    f.chin = 1; f.muzzle = Math.max(f.muzzle, 0.7); f.cheek = 0.6;
    return coatFn(f);
  });
  const jawMesh = new THREE.Mesh(jawG, fur); jawMesh.castShadow = true; jaw.add(jawMesh);
  const jawIn = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6).scale(0.017, 0.006, 0.05 * b.muzzle).translate(0, -0.012, 0.075 * b.muzzle), mouthMat);
  jaw.add(jawIn);
  const tongue = new THREE.Object3D(); tongue.name = "tongue"; tongue.position.set(0, -0.009, 0.03); jaw.add(tongue);
  const tg = new THREE.SphereGeometry(1, 12, 8);
  { const p = tg.attributes.position; for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setXYZ(i, p.getX(i) * 0.016 * (1 - 0.15 * z), p.getY(i) * 0.0045 - 0.012 * Math.max(0, z) ** 2, (z + 1) * 0.034); } tg.computeVertexNormals(); }
  tongue.add(new THREE.Mesh(tg, tongueMat));

  // nose: wet leather with nostrils
  const nc = [0, HD.nose[1], HD.nose[2] * b.muzzle + 0.003 * (b.muzzle - 1)];
  const noseF0 = union([[ellipsoid(nc, [0.0215, 0.0155, 0.0155]), 0], [ellipsoid([0, nc[1] - 0.012, nc[2] - 0.004], [0.008, 0.012, 0.009]), 0.008]]);
  const nostrils = [sphere([0.0085, nc[1] - 0.001, nc[2] + 0.0145], 0.0046), sphere([-0.0085, nc[1] - 0.001, nc[2] + 0.0145], 0.0046)];
  const noseF = (x, y, z) => smax(smax(noseF0(x, y, z), -nostrils[0](x, y, z), 0.003), -nostrils[1](x, y, z), 0.003);
  const noseG = memo("nose" + b.muzzle, () => blob(noseF, [0, nc[1], nc[2] - 0.004], { w: 20, h: 12 }));
  const noseMesh = new THREE.Mesh(noseG, noseMat); noseMesh.castShadow = true; hg.add(noseMesh);

  // eyes (iris + pupil painted, glossy), catch-lights, lids
  const eyes = [], lids = [], glints = [];
  const eyeGeo = new THREE.SphereGeometry(HD.eyeR, 16, 12).rotateX(Math.PI / 2); // pole -> +Z (gaze)
  const irisC = lin(mix(P.eyeDark, P.furBrown, coat === "biscuit" ? 0.55 : 0.4)), pupilC = lin(P.eyeDark).multiplyScalar(0.25), ringC = lin(P.eyeDark).multiplyScalar(0.6);
  paint(eyeGeo, (x, y, z) => { const a = z / HD.eyeR; return a > 0.86 ? pupilC.clone() : a > 0.55 ? mixc(irisC, ringC, sstep(0.75, 0.55, a)) : ringC.clone(); });
  const lidGeo = new THREE.SphereGeometry(HD.eyeR * 1.14, 16, 6, 0, TAU, 0, Math.PI / 2);
  const eyeParts = [];
  for (const sx of [1, -1]) {
    const piv = new THREE.Object3D();
    const ec = [HD.eye[0] * sx, HD.eye[1], HD.eye[2]];
    piv.position.set(...ec);
    const gz = new THREE.Vector3(HD.gaze[0] * sx, HD.gaze[1], HD.gaze[2]).normalize();
    piv.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), gz);
    hg.add(piv);
    // eyeball + glint ride the head directly (both eyes merge into one draw); the lid rides the pivot
    const e = new THREE.Mesh(eyeGeo, eyeMat); e.position.copy(piv.position); e.quaternion.copy(piv.quaternion); hg.add(e); eyes.push(e);
    const gl = new THREE.Mesh(new THREE.SphereGeometry(0.0024, 8, 6), glint);
    gl.position.set(0.003, 0.0045, HD.eyeR * 0.93).applyQuaternion(piv.quaternion).add(piv.position); hg.add(gl); glints.push(gl);
    const lidP = new THREE.Object3D(); piv.add(lidP);
    const lg = lidGeo.clone();
    paint(lg, (x, y, z, nx, ny, nz) => { const f = F0(); headFeat(ec[0] + x, ec[1] + y, ec[2] + z, nx, ny, nz, f); f.eye = 1; return coatFn(f); });
    const lm = new THREE.Mesh(lg, fur); lidP.add(lm); lids.push(lidP);
  }

  // ears
  const ears = [];
  const earRest = { semi: [0.3, 0, 0.45], "semi-prick": [0.1, 0, 0.45], drop: [0.1, 0, 0.3], rose: [0.35, 0.3, 1.0] }[b.ear] || [0.2, 0, 0.9];
  for (const sx of [1, -1]) {
    const ej = new THREE.Object3D(); ej.name = sx > 0 ? "earL" : "earR";
    ej.position.set(HD.earBase[0] * sx, HD.earBase[1], HD.earBase[2]);
    const g = earGeometry(b, sx > 0);
    paint(g, (x, y, z, nx, ny, nz) => {
      const f = F0(); f.p = [x + seed, y + 2, z]; f.wp = [x, y + 0.7, z + 0.35]; f.side = sx; f.ear = 1;
      f.earIn = sstep(0.1, 0.7, -nx * sx);
      return coatFn(f);
    });
    const em = new THREE.Mesh(g, fur); em.castShadow = true; ej.add(em);
    hg.add(ej); ears.push(ej);
  }

  // mouth socket for a carried ball
  const mouth = new THREE.Object3D(); mouth.name = "mouth"; mouth.position.set(HD.mouth[0], HD.mouth[1], HD.mouth[2] * b.muzzle); hg.add(mouth);

  // collar
  const collarG = new THREE.Group(); collarG.name = "collar";
  {
    const u = 0.2, cpt = [nA[0] + nAx[0] * u, nA[1] + nAx[1] * u, nA[2] + nAx[2] * u];
    const dir = new THREE.Vector3(...nAx).normalize();
    // measure the neck there
    let rsum = 0;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU, side = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      side.sub(dir.clone().multiplyScalar(side.dot(dir))).normalize();
      const s = surfaceAlong(neckAll, cpt, [side.x, side.y, side.z]);
      rsum += Math.hypot(s[0] - cpt[0], s[1] - cpt[1], s[2] - cpt[2]);
    }
    const R = rsum / 8 + 0.004;
    const leather = color(seed % 3 === 0 ? P.coatRed : seed % 3 === 1 ? P.ramp("brickBrown", 7)[2] : P.coatTeal, 0.55);
    const band = new THREE.Mesh(new THREE.TorusGeometry(R, 0.0075, 8, 36).scale(1, 1, 1.6), leather);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    band.quaternion.copy(q); collarG.add(band);
    const brass = mat("metal", { color: P.awningMustard, roughness: 0.3 });
    const down = new THREE.Vector3(0, -1, 0); down.sub(dir.clone().multiplyScalar(down.dot(dir))).normalize();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.006, 0.0014, 6, 14), brass);
    ring.position.copy(down.clone().multiplyScalar(R + 0.006)); ring.quaternion.copy(q); collarG.add(ring);
    const tag = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.0025, 18).rotateX(Math.PI / 2), brass);
    tag.position.copy(down.clone().multiplyScalar(R + 0.02)).add(new THREE.Vector3(0, 0, 0.004)); collarG.add(tag);
    collarG.position.set(...sub(cpt, J.neck));
    collarG.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  }
  neck.add(collarG);
  consolidate(collarG);
  collarG.visible = !!collar;

  // ------------------------------------------------------------------ animation
  const joints = { body, chest, neck, head, jaw, tongue, earL: ears[0], earR: ears[1], lidL: lids[0], lidR: lids[1] };
  tail.forEach((t, i) => (joints["t" + i] = t));
  for (const k of ["fl", "fr", "bl", "br"]) { joints[k + "u"] = legs[k].upper; joints[k + "l"] = legs[k].lower; joints[k + "p"] = legs[k].paw; joints[k + "f"] = legs[k].foot; }
  const poser = new Poser(joints, 8);

  // rest pitches of each leg segment (world, radians; 0 = straight down, + = toward the tail)
  const REST = {};
  for (const fb of ["f", "b"]) { const L = LEG[fb]; REST[fb] = [pitchOf(L.hip, L.knee), pitchOf(L.knee, L.ankle), pitchOf(L.ankle, L.end)]; }
  /** Leg channels from desired world pitches of its three segments (+ foot pitch, 0 = flat). */
  const legW = (k, parentPitch, a1, a2, a3, foot = 0, splay = 0) => {
    const R0 = REST[k[0]];
    const u = a1 - R0[0] - parentPitch, l = a2 - R0[1] - (parentPitch + u), p = a3 - R0[2] - (parentPitch + u + l);
    const f = foot - (parentPitch + u + l + p);
    const o = { [k + "u.x"]: u, [k + "l.x"]: l, [k + "p.x"]: p, [k + "f.x"]: f };
    if (splay) o[k + "u.z"] = splay * (k[1] === "l" ? 1 : -1);
    return o;
  };
  const standLeg = (k, pp = 0) => { const R0 = REST[k[0]]; return legW(k, pp, R0[0], R0[1], R0[2]); };

  // tail resting curve, ear carriage, lids
  const restTail = (lift = 0, curl = 0) => {
    const o = { "t0.x": 0.72 + lift };
    for (let i = 1; i < J.tailN; i++) o["t" + i + ".x"] = -0.27 + curl * 0.6 - lift * 0.08;
    return o;
  };
  const restEars = (perk = 0, back = 0) => ({
    "earL.x": earRest[0] - back * 0.6 - perk * 0.2, "earL.y": earRest[1] + back * 0.5, "earL.z": earRest[2] - perk * 0.45 + back * 0.2,
    "earR.x": earRest[0] - back * 0.6 - perk * 0.2, "earR.y": -earRest[1] - back * 0.5, "earR.z": -earRest[2] + perk * 0.45 - back * 0.2,
  });
  const S = { t: 0, ph: 0, wag: 0.3, speed: 0, jt: 0, blink: 0, nextBlink: 2 + rnd() * 3, wagPh: 0, look: rnd() * 100 };
  // cat sums layers (pose + breathing + idle glances); over lets later layers replace channels
  const cat = (...os) => { const o = {}; for (const x of os) for (const k in x) o[k] = (o[k] || 0) + x[k]; return o; };
  const over = (...os) => Object.assign({}, ...os);
  const lid = (v) => ({ "lidL.x": v, "lidR.x": v });
  const LID_OPEN = -1.2, LID_SOFT = coat === "biscuit" ? -0.55 : -0.85, LID_SHUT = 1.45;

  const idleHead = () => {
    const t = S.t;
    return {
      "head.y": (noise3(t * 0.25, S.look, 0) - 0.5) * 0.7, "head.x": (noise3(t * 0.2, S.look + 4, 1) - 0.5) * 0.25,
      "head.z": (noise3(t * 0.17, S.look + 9, 2) - 0.5) * 0.25, "neck.x": Math.sin(t * 1.7) * 0.012,
    };
  };
  const breathe = (rate = 1.6, amt = 0.012) => ({ "chest.x": Math.sin(S.t * rate) * amt, "body.py": Math.sin(S.t * rate) * amt * 0.25 });

  const stand = () => cat(standLeg("fl"), standLeg("fr"), standLeg("bl"), standLeg("br"), restTail(), restEars(), lid(LID_SOFT), breathe(), idleHead());

  // gait leg: phase p (0..1), duty, amplitude A (radians of reach)
  function gaitLeg(k, p, duty, A, pp, lift) {
    p = ((p % 1) + 1) % 1;
    let sw, lf;
    if (p < duty) { sw = lerp(-A, A, p / duty); lf = 0; }
    else { const s = (p - duty) / (1 - duty); sw = lerp(A, -A, (1 - Math.cos(Math.PI * s)) / 2); lf = Math.sin(Math.PI * s) * lift; }
    const R0 = REST[k[0]];
    if (k[0] === "f") return legW(k, pp, R0[0] + sw * 0.9 + lf * 0.2, R0[1] + sw * 1.05 + lf * 1.0, R0[2] + sw + lf * 2.0, lf * 1.0);
    return legW(k, pp, R0[0] + sw * 0.95 - lf * 0.15, R0[1] + sw + lf * 0.75, R0[2] + sw * 0.9 - lf * 0.5, sw * 0.3 - lf * 0.6);
  }
  const gait = (offs, duty, A, lift, bob, extra) => () => {
    const ph = S.ph, pp = extra.pitch ? extra.pitch(ph) : 0;
    const o = cat(
      gaitLeg("fl", ph + offs.fl, duty, A, pp + (extra.chest ? extra.chest(ph) : 0), lift), gaitLeg("fr", ph + offs.fr, duty, A, pp + (extra.chest ? extra.chest(ph) : 0), lift),
      gaitLeg("bl", ph + offs.bl, duty, A, pp, lift), gaitLeg("br", ph + offs.br, duty, A, pp, lift),
      restEars(extra.perk || 0, extra.back || 0), lid(LID_SOFT * 0.8 + LID_OPEN * 0.2));
    Object.assign(o, restTail(extra.tailLift || 0, extra.tailCurl || 0));
    o["body.py"] = bob(ph);
    o["body.x"] = pp; o["chest.x"] = extra.chest ? extra.chest(ph) : 0;
    o["body.z"] = extra.roll ? extra.roll(ph) : 0;
    o["neck.x"] = (extra.neck ? extra.neck(ph) : 0) - pp - o["chest.x"] * 0.5;
    o["head.x"] = extra.headX || 0;
    o["head.y"] = Math.sin(ph * TAU) * 0.04;
    return o;
  };
  const walk = gait({ bl: 0, fl: 0.25, br: 0.5, fr: 0.75 }, 0.64, 0.3, 0.55, (p) => -0.008 + 0.008 * Math.cos(p * TAU * 2),
    { roll: (p) => Math.sin(p * TAU) * 0.025, neck: (p) => 0.06 + Math.cos(p * TAU * 2 + 0.6) * 0.04, headX: 0.05 });
  const trot = gait({ fl: 0, br: 0, fr: 0.5, bl: 0.5 }, 0.45, 0.42, 0.8, (p) => -0.004 + 0.014 * Math.cos(p * TAU * 2 - 0.7),
    { roll: (p) => Math.sin(p * TAU) * 0.02, neck: (p) => 0.1 + Math.cos(p * TAU * 2 + 0.9) * 0.05, perk: 0.2, tailLift: 0.1, tailCurl: 0.15, headX: 0.08 });
  const gallop = gait({ bl: 0, br: 0.1, fl: 0.52, fr: 0.62 }, 0.34, 0.62, 1.1, (p) => 0.012 + 0.03 * Math.sin(p * TAU + 0.4),
    { pitch: (p) => Math.sin(p * TAU + 1.2) * 0.07, chest: (p) => Math.sin(p * TAU + 2.2) * 0.12, neck: (p) => 0.2 + Math.sin(p * TAU + 2.8) * 0.12,
      back: 0.6, tailLift: -0.35, tailCurl: 0.32, headX: 0.12 });

  // poses
  const SIT_P = -0.78;
  const sit = () => cat(
    { "body.x": SIT_P, "body.py": -0.245, "body.pz": 0.035, "neck.x": 0.42, "head.x": 0.36, "chest.x": 0.04 },
    legW("fl", SIT_P, 0.42, -0.08, -0.2), legW("fr", SIT_P, 0.42, -0.08, -0.2),
    legW("bl", SIT_P, -1.32, 1.52, -1.52, 0, 0.12), legW("br", SIT_P, -1.32, 1.52, -1.52, 0, 0.12),
    restTail(-0.55, 0.12), restEars(0.1), lid(LID_SOFT), breathe(), idleHead());
  const lie = () => cat(
    { "body.x": 0.02, "body.py": -0.278, "body.pz": -0.02, "neck.x": -0.12, "head.x": 0.1 },
    legW("fl", 0.02, 0.95, -1.5, -1.55, 0, 0.05), legW("fr", 0.02, 0.95, -1.5, -1.55, 0, 0.05),
    legW("bl", 0.02, -1.38, 1.62, -1.55, 0, 0.32), legW("br", 0.02, -1.38, 1.62, -1.55, 0, 0.32),
    restTail(-0.7, 0.2), restEars(0, 0.1), lid(LID_SOFT), breathe(1.3, 0.014), idleHead());
  const sleep = () => {
    const br = Math.sin(S.t * 1.1);
    // on its side, curled nose-to-tail (ventral flexion of the whole spine)
    const o = cat({ "body.z": 1.45, "body.py": -0.34, "body.px": 0.05, "body.pz": 0.04, "chest.x": 0.32 + br * 0.016, "neck.x": 0.75, "head.x": 0.55, "head.z": -0.25, "head.y": 0.15 },
      { "flu.x": -0.9, "fll.x": 0.5, "flp.x": 0.4, "fru.x": -0.6, "frl.x": 0.7, "frp.x": 0.6, "blu.x": -1.3, "bll.x": 1.5, "blp.x": -1.2, "bru.x": -1.1, "brl.x": 1.4, "brp.x": -1.3,
        "flu.z": 0.15, "blu.z": 0.25 },
      { "t0.x": -0.6 }, lid(LID_SHUT), restEars(0, 0.3));
    for (let i = 1; i < J.tailN; i++) { o["t" + i + ".x"] = -0.42; o["t" + i + ".y"] = 0.05; }
    o["body.py"] += br * 0.003;
    return o;
  };
  const sniff = () => {
    const t = S.t, burst = 0.5 + 0.5 * Math.sin(t * 1.3);
    const legsPose = S.speed > 0.2 ? walk() : cat(legW("fl", 0.05, REST.f[0] - 0.12, REST.f[1] - 0.12, REST.f[2] - 0.1), legW("fr", 0.05, REST.f[0] - 0.12, REST.f[1] - 0.12, REST.f[2] - 0.1), standLeg("bl", 0.05), standLeg("br", 0.05));
    return cat(legsPose, { "body.x": 0.05, "body.py": -0.012, "neck.x": 0.85, "head.x": 0.32 + Math.sin(t * 24) * 0.025 * burst, "head.y": Math.sin(t * 0.9) * 0.28, "jaw.x": 0.02 + Math.sin(t * 24) * 0.012 * burst },
      restTail(0.15, 0.05), restEars(0.25), lid(LID_SOFT * 0.7 + LID_OPEN * 0.3));
  };
  const bark = () => {
    const t = S.t, cyc = (t % 0.62) / 0.62, pulse = Math.exp(-cyc * 9) * sstep(0, 0.04, cyc);
    return over(stand(), legW("fl", 0, REST.f[0] - 0.15, REST.f[1] - 0.15, REST.f[2] - 0.12), legW("fr", 0, REST.f[0] - 0.15, REST.f[1] - 0.15, REST.f[2] - 0.12),
      { "jaw.x": 0.04 + 0.55 * pulse, "head.x": -0.12 - 0.28 * pulse, "neck.x": -0.12 - 0.1 * pulse, "body.pz": -0.01 * pulse, "head.y": 0, "head.z": 0, "body.x": -0.03 },
      restTail(0.45, 0.1), restEars(0.5 - pulse * 0.4, pulse * 0.3), lid(LID_OPEN));
  };
  const shake = () => {
    const t = S.t, bob = Math.sin(t * 3.2) * 0.06;
    const s = sit();
    Object.assign(s, legW("fr", SIT_P, -0.95 + bob, -1.25 + bob, -0.85 + bob, -0.8));
    s["head.z"] = -0.2; s["head.y"] = 0.05; s["head.x"] = 0.3;
    Object.assign(s, restEars(0.35), restTail(-0.3, 0.1), lid(LID_SOFT * 0.6 + LID_OPEN * 0.4));
    s["body.z"] = 0.05;
    return s;
  };
  const BOW_P = 0.55;
  const bow = () => cat(
    { "body.x": BOW_P, "body.py": -0.04, "body.pz": 0.03, "neck.x": -0.62, "head.x": -0.25, "chest.x": 0.05, "jaw.x": 0.12 },
    legW("fl", BOW_P + 0.05, 0.82, -1.52, -1.56, 0, 0.08), legW("fr", BOW_P + 0.05, 0.82, -1.52, -1.56, 0, 0.08),
    legW("bl", BOW_P, REST.b[0] + 0.08, REST.b[1] - 0.02, REST.b[2]), legW("br", BOW_P, REST.b[0] + 0.08, REST.b[1] - 0.02, REST.b[2]),
    restTail(0.55, 0.12), restEars(0.45), lid(LID_OPEN * 0.7 + LID_SOFT * 0.3), { "tongue.pz": 0.012, "tongue.x": 0.3 });
  const jump = () => {
    const s = (S.jt % 0.9) / 0.9; // crouch .0-.18, launch .18-.3, air .3-.75, land .75-1
    const crouch = sstep(0, 0.15, s) * (1 - sstep(0.15, 0.28, s)) + sstep(0.8, 0.9, s) * (1 - sstep(0.9, 1, s)) * 0.7;
    const air = sstep(0.22, 0.34, s) * (1 - sstep(0.7, 0.82, s));
    const lift = s > 0.22 && s < 0.82 ? Math.sin(Math.PI * (s - 0.22) / 0.6) * 0.3 : 0;
    const pitch = lerp(-0.25, 0.22, sstep(0.3, 0.75, s)) * air;
    const o = over(stand(), { "body.py": lift - crouch * 0.08, "body.x": pitch, "neck.x": 0.1 - pitch, "head.x": 0.1 });
    const R0f = REST.f, R0b = REST.b;
    const fa = legW("fl", pitch, lerp(R0f[0] + crouch * 0.5, -0.5, air), lerp(R0f[1] - crouch * 0.4, 1.4, air), lerp(R0f[2], 2.0, air), air * 1.2);
    const fb = legW("bl", pitch, lerp(R0b[0] - crouch * 0.6, 0.65, air), lerp(R0b[1] + crouch * 0.6, 1.1, air), lerp(R0b[2] - crouch * 0.5, 1.4, air), air * 1.3);
    Object.assign(o, fa, legW("fr", pitch, lerp(R0f[0] + crouch * 0.5, -0.45, air), lerp(R0f[1] - crouch * 0.4, 1.35, air), lerp(R0f[2], 1.9, air), air * 1.2),
      fb, legW("br", pitch, lerp(R0b[0] - crouch * 0.6, 0.6, air), lerp(R0b[1] + crouch * 0.6, 1.05, air), lerp(R0b[2] - crouch * 0.5, 1.35, air), air * 1.3));
    Object.assign(o, restTail(0.1 * air - 0.2, 0.3 * air), restEars(0.2, air * 0.8), lid(LID_OPEN));
    return o;
  };
  const shiver = () => {
    const t = S.t, tr = (Math.sin(t * 57) * 0.6 + Math.sin(t * 43 + 1) * 0.4) * (0.75 + 0.25 * Math.sin(t * 2.3));
    const o = cat(standLeg("fl", 0.04), standLeg("fr", 0.04), legW("bl", 0.04, REST.b[0] - 0.12, REST.b[1] + 0.1, REST.b[2]), legW("br", 0.04, REST.b[0] - 0.12, REST.b[1] + 0.1, REST.b[2]),
      { "body.x": 0.04, "body.py": -0.022, "chest.x": 0.06, "neck.x": 0.3, "head.x": 0.12, "head.y": (noise3(t * 0.3, 2, 2) - 0.5) * 0.3 },
      { "body.z": tr * 0.022, "chest.z": tr * 0.02, "head.z": -tr * 0.03, "neck.y": tr * 0.012, "jaw.x": 0.02 + Math.abs(Math.sin(t * 31)) * 0.02 },
      { "t0.x": -0.95 }, restEars(0, 0.9), lid(LID_SOFT * 0.7 + LID_SHUT * 0.12));
    for (let i = 1; i < J.tailN; i++) { o["t" + i + ".x"] = -0.3; }
    return o;
  };
  const eat = () => {
    const t = S.t, chew = 0.5 + 0.5 * Math.sin(t * 9);
    return cat(legW("fl", 0.06, REST.f[0] - 0.16, REST.f[1] - 0.1, REST.f[2] - 0.15), legW("fr", 0.06, REST.f[0] - 0.16, REST.f[1] - 0.1, REST.f[2] - 0.15), standLeg("bl", 0.06), standLeg("br", 0.06),
      { "body.x": 0.06, "body.py": -0.015, "neck.x": 1.0, "head.x": 0.38 + chew * 0.05, "head.y": Math.sin(t * 1.3) * 0.05, "jaw.x": 0.03 + chew * 0.16 },
      restTail(0.1, 0.05), restEars(0, 0.2), lid(LID_SOFT));
  };
  const scratch = () => {
    const t = S.t, c = 0.5 + 0.5 * Math.sin(t * 7.5);
    return over(stand(), { "body.x": -0.2, "body.pz": -0.03, "body.py": 0.0, "neck.x": -0.05, "head.x": 0.05, "head.y": 0, "head.z": 0 },
      legW("fl", -0.2, REST.f[0] + 0.05, REST.f[1] + 0.05, REST.f[2]),
      legW("fr", -0.2, lerp(-1.6, -0.55, c), lerp(-1.1, 0.1, c), lerp(-0.3, 0.7, c), lerp(-0.3, 0.7, c)),
      legW("bl", -0.2, REST.b[0] - 0.14, REST.b[1] + 0.16, REST.b[2] - 0.04), legW("br", -0.2, REST.b[0] - 0.14, REST.b[1] + 0.16, REST.b[2] - 0.04),
      restTail(0.25, 0.05), restEars(0.3), lid(LID_OPEN));
  };
  // groom: sitting, head swung back to lick the flank
  const groom = () => {
    const t = S.t, lick = 0.5 + 0.5 * Math.sin(t * 8), bout = sstep(-0.2, 0.4, Math.sin(t * 0.9));
    const s = sit();
    Object.assign(s, { "neck.y": 0.55 + 0.1 * Math.sin(t * 0.9), "head.y": 0.95, "neck.x": 0.6, "head.x": 0.55 + lick * 0.08 * bout, "head.z": 0.25, "body.z": -0.06,
      "jaw.x": 0.06 + lick * 0.14 * bout, "tongue.pz": lick * 0.025 * bout, "tongue.x": 0.4 * bout });
    Object.assign(s, restEars(0, 0.25), lid(LID_SOFT * 0.5 + LID_SHUT * 0.3));
    return s;
  };
  // rear: up on the hind legs, forepaws high (to knock a can over)
  const REAR_P = -1.0;
  const rear = () => {
    const t = S.t, paw = Math.sin(t * 6) * 0.12;
    return cat(
      { "body.x": REAR_P, "body.py": -0.2, "body.pz": 0.06, "neck.x": 0.55, "head.x": 0.35, "chest.x": -0.05 },
      legW("fl", REAR_P, -1.1 + paw, -1.2, -0.7, -0.6), legW("fr", REAR_P, -1.0 - paw, -1.25, -0.75, -0.6),
      legW("bl", REAR_P, -1.2, 1.3, -1.3, 0, 0.08), legW("br", REAR_P, -1.2, 1.3, -1.3, 0, 0.08),
      restTail(0.35, 0.1), restEars(0.5), lid(LID_OPEN));
  };
  const POSES = { stand, walk, trot, gallop, sit, lie, sleep, sniff, bark, shake, bow, jump, shiver, eat, scratch, groom, rear };

  // secondary motion
  const earS = [new Spring(140, 7), new Spring(140, 7)], earSx = [new Spring(110, 8), new Spring(110, 8)];
  const tipS = new Spring(60, 6);
  const headW = new THREE.Vector3(), lastHead = new THREE.Vector3(); let headV = 0, lastHV = 0, headInit = false;
  let time = 0, wet = 0, wetApplied = -1;
  const wetCol = lin(mix(P.ramp("furBrown", 7)[1], P.furGray, 0.2));
  const mudCol = lin(0x8f8470);   // dusty, greyed: reads against his brown coat

  function update(dt, state = {}) {
    dt = Math.min(dt || 0, 0.1);
    time += dt;
    S.t = state.t != null ? state.t : time;
    let anim = state.anim || null;
    let speed = state.speed;
    if (speed == null) speed = anim === "walk" ? 1.3 : anim === "run" ? 5.6 : anim === "trot" ? 3.2 : 0;
    S.speed = speed;
    S.wag = state.wag != null ? state.wag : (anim === "bow" || anim === "shake" ? 0.85 : anim === "shiver" || anim === "sleep" ? 0.05 : 0.3);
    if (anim === "jump") S.jt += dt; else S.jt = 0;

    // gait phase: cadence tracks speed, so feet and ground roughly agree
    const wWalk = 1 - sstep(1.8, 2.6, speed), wGal = sstep(4.2, 5.2, speed);
    const cadence = lerp(lerp(1.5 + speed * 0.4, 1.7 + speed * 0.24, 1 - wWalk), 1.9 + speed * 0.16, wGal);
    S.ph += dt * (speed > 0.05 ? cadence : 0);

    // what to blend
    const targets = {};
    const loco = !anim || anim === "idle" || anim === "walk" || anim === "run" || anim === "trot";
    if (loco) {
      const moving = sstep(0.05, 0.4, speed);
      targets.stand = 1 - moving;
      targets.walk = moving * wWalk;
      targets.trot = moving * (1 - wWalk) * (1 - wGal);
      targets.gallop = moving * wGal;
    } else targets[POSES[anim] ? anim : "stand"] = 1;
    if (state.snap) poser.started = false;
    poser.blend(dt, targets);
    const ch = poser.evaluate(POSES);

    // tail wag wave
    S.wagPh += dt * (4 + 9 * S.wag);
    const amp = (0.08 + 0.5 * S.wag) * (anim === "sleep" ? 0.15 : 1);
    for (let i = 0; i < J.tailN; i++) ch["t" + i + ".y"] = (ch["t" + i + ".y"] || 0) + Math.sin(S.wagPh - i * 0.55) * amp * (0.35 + 0.65 * i / J.tailN) * (i === 0 ? 1.3 : 0.55);
    ch["t0.x"] = (ch["t0.x"] || 0) + (S.wag - 0.3) * 0.45 * (anim === "sleep" ? 0 : 1);
    ch["body.y"] = (ch["body.y"] || 0) - Math.sin(S.wagPh) * amp * 0.03; // the whole rear swings a little with a big wag

    // blink
    S.nextBlink -= dt;
    if (S.nextBlink < 0) { S.blink = 0.14; S.nextBlink = 2.5 + rnd() * 4; }
    if (S.blink > 0) { S.blink -= dt; const k = Math.sin(Math.PI * clamp(1 - S.blink / 0.14, 0, 1)); ch["lidL.x"] = lerp(ch["lidL.x"], LID_SHUT, k); ch["lidR.x"] = lerp(ch["lidR.x"], LID_SHUT, k); }

    // mouth: carry a ball, pant when running
    const carrying = mouth.children.length > 0 || state.carry;
    const pant = state.pant != null ? state.pant : sstep(3, 5, speed) * 0.8 + (anim === "bow" ? 0.6 : 0);
    if (carrying) ch["jaw.x"] = Math.max(ch["jaw.x"] || 0, 0.3);
    else if (pant > 0) {
      ch["jaw.x"] = Math.max(ch["jaw.x"] || 0, pant * (0.28 + Math.sin(S.t * 14) * 0.04));
      ch["tongue.pz"] = (ch["tongue.pz"] || 0) + pant * 0.02; ch["tongue.x"] = (ch["tongue.x"] || 0) + pant * 0.35;
    }

    poser.apply(ch);

    // ear flop: springs driven by the head's vertical acceleration and the wind of speed
    root.updateMatrixWorld(true);
    head.getWorldPosition(headW);
    if (!headInit) { lastHead.copy(headW); headInit = true; }
    const vy = dt > 0 ? (headW.y - lastHead.y) / dt : 0;
    const ay = dt > 0 ? (vy - lastHV) / dt : 0;
    lastHV = vy; lastHead.copy(headW);
    const kick = clamp(-ay, -40, 40) * 0.9, wind = sstep(2, 6, speed) * 0.5;
    for (let s = 0; s < 2; s++) {
      const e = ears[s], sx = s === 0 ? 1 : -1;
      e.rotation.z += sx * earS[s].step(dt, 0, kick * sx * 0.6 * sx);
      e.rotation.x += earSx[s].step(dt, -wind, kick * 0.25);
    }
    // tail tip lag
    const tip = tipS.step(dt, 0, -Math.cos(S.wagPh) * amp * 20);
    tail[J.tailN - 1].rotation.y += tip * 0.05;

    // wet fur: darker, a touch richer, slicker
    // and dirt: a muddy grey-brown cast that grooming slowly takes away
    const wv = clamp(dog.userData.wet || 0, 0, 1), dv = clamp(dog.userData.dirt || 0, 0, 1);
    const key = Math.round(wv * 100) * 1000 + Math.round(dv * 100);
    if (key !== wetApplied) {
      wetApplied = key;
      fur.color.setRGB(1, 1, 1).lerp(wetCol.clone().multiplyScalar(1.15), wv * 0.6).lerp(mudCol, dv * 0.7);
      fur.roughness = lerp(lerp(furDry.rough, 1, dv * 0.6), 0.42, wv);
      fur.bumpScale = lerp(furDry.bump, 0.25, wv);
    }
  }

  consolidate(hg);
  // ------------------------------------------------------------------ public
  dog.userData.rig = {
    body, chest, neck, head, jaw, earL: ears[0], earR: ears[1], tail,
    legs: { fl: legs.fl, fr: legs.fr, bl: legs.bl, br: legs.br }, tongue, lids, eyes,
  };
  dog.userData.mouth = mouth;
  dog.userData.coat = coat;
  dog.userData.wet = 0;
  dog.userData.collar = collarG;
  dog.userData.setCollar = (v) => { collarG.visible = !!v; };
  dog.userData.update = update;
  dog.userData.materials = { fur };
  update(0, { anim: "idle" });
  return dog;
}

// ------------------------------------------------------------------ gallery
const qs = () => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); } };
const item = (opts, wet0 = 0) => () => {
  const d = createDog(opts);
  const q = qs();
  d.userData.wet = q.get("wet") != null ? +q.get("wet") : wet0;
  d.userData.dirt = q.get("dirt") != null ? +q.get("dirt") : 0;
  d.userData.update(0.016, { anim: q.get("anim") || "idle", t: 0, snap: true });
  const fj = q.get("focus") && d.userData.rig[q.get("focus")];
  if (fj && fj.isObject3D) { // debug framing: centre the gallery camera on a joint
    const hp = new THREE.Vector3(); fj.getWorldPosition(hp);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01)); m.visible = false;
    const m2 = m.clone(); m.position.set(hp.x - 3, hp.y - 3, hp.z - 3); m2.position.set(hp.x + 3, hp.y + 3, hp.z + 3); d.add(m, m2);
  }
  return d;
};
export const galleryItems = {
  biscuit: item({ coat: "biscuit" }),
  "biscuit-collar": item({ coat: "biscuit", collar: true }),
  "biscuit-wet": item({ coat: "biscuit" }, 1),
  golden: item({ coat: "golden", seed: 2, collar: true }),
  "black-white": item({ coat: "black-white", seed: 3, collar: true }),
  "gray-brindle": item({ coat: "gray-brindle", seed: 4 }),
  cream: item({ coat: "cream", seed: 5, collar: true }),
  spotted: item({ coat: "spotted", seed: 6 }),
  "biscuit-ball": () => { // the mouth socket carrying a tennis ball (the jaw opens to hold it)
    const d = item({ coat: "biscuit", collar: true })();
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.033, 20, 14), color(mix(P.leafLime, P.flowerYellow, 0.45), 0.9));
    ball.castShadow = true; d.userData.mouth.add(ball);
    d.userData.update(0.016, { anim: "idle", t: 0, snap: true });
    return d;
  },
};

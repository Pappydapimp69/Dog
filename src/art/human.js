// human.js — Maya, Lupe, Officer Vega, Dennis, Errol and the city's pedestrians.
//
// Built like the dog (sculpt.js): the clothed body is one skinned, vertex-
// painted surface (torso wrapped onto a field of pelvis, waist, ribs, chest
// and shoulders; sleeves and trouser legs swept along the arm and leg chains),
// so hems, cuffs, pockets, aprons, patches and flour dust are painted, not
// boxed. Skin (neck, bare legs, forearms) is a second skinned surface; the
// head, hands and shoes are rigid sculpted parts on their joints; hair is a
// shell wrapped on the skull and cut to a hairline. Origin at the feet, facing +Z.

import * as THREE from "three";
import { P, rng, vary, mix } from "./palette.js";
import { mat, color } from "./materials.js";
import {
  ellipsoid, capsule, roundBox, sphere, union, smin, smax, sstep, clamp, lerp,
  wrap, wrapPath, tube, blob, shell, cull, paint, skin, chainWeights, merge, lin, mixc, fbm3, noise3,
  Poser, Spring, flipGeometry, consolidate,
} from "./sculpt.js";

const TAU = Math.PI * 2;
const NOMINAL = 1.72; // everything is laid out for a 1.72 m adult, then scaled

// ------------------------------------------------------------------ shared materials (one per look, all people)
let M = null;
function mats() {
  if (M) return M;
  const cloth = mat("cloth").clone();
  cloth.vertexColors = true; cloth.side = THREE.DoubleSide; cloth.color.set(0xffffff);
  cloth.name = "cloth:vertex";
  M = {
    cloth,
    skin: mat("vcolor", { roughness: 0.58 }),
    hair: mat("vcolor", { roughness: 0.62 }),
    eye: mat("vcolor", { roughness: 0.12 }),
    shoe: mat("vcolor", { roughness: 0.5 }),
    metal: mat("metal", { color: P.steel, roughness: 0.35 }),
    brass: mat("metal", { color: P.awningMustard, roughness: 0.3 }),
    dark: color(P.trimCharcoal, 0.6),
    glint: mat("glow", { color: P.flour }),
    lens: mat("glow", { color: P.sunWarm }),
  };
  return M;
}
const CLOTH_GAIN = 1.6; // the weave map averages ~0.65 linear
const soft = (c, g = 1) => { c.multiplyScalar(g); const m = Math.max(c.r, c.g, c.b); if (m > 0.82) c.multiplyScalar((0.82 + (m - 0.82) * 0.35) / m); return c; };
const L = (hex) => lin(hex);

// ------------------------------------------------------------------ looks
const SKINS = ["skin1", "skin2", "skin3", "skin4", "skin5"];
const HAIRC = ["hairBlack", "hairBrown", "hairAuburn", "hairBlond", "hairGray", "hairBlack", "hairBrown"];
const COATS = ["coatOlive", "coatNavy", "coatRust", "coatPlum", "coatTeal", "coatMustard", "coatRed", "coatGray", "denim", "khaki"];
const STYLES = ["short", "bob", "bun", "ponytail", "curly", "bald", "cap", "beanie"];

function look(who, seed, opts) {
  const r = rng(seed * 104729 + 7);
  const base = {
    H: 1.72, bw: 1, hw: 1, ww: 1, belly: 0, bust: 0, coat: 0.012, limb: 1, stoop: 0,
    skin: P.skin2, eye: P.hairBrown, hair: { style: "short", color: P.hairBrown },
    top: { kind: "jacket", color: P.coatNavy, hem: 0.86, sleeve: 3 },
    bottom: { kind: "trousers", color: P.coatGray },
    shoes: { upper: P.trimCharcoal, sole: P.trimCharcoal, boot: false },
    skirt: null, apron: null, coatTail: null, acc: {}, gait: 1, flour: 0,
  };
  switch (who) {
    case "maya": return {
      ...base, H: 1.62, bw: 0.9, hw: 1.0, ww: 0.88, bust: 0.5, coat: 0.022, limb: 0.92, skin: P.skin3, eye: P.hairBrown,
      hair: { style: "ponytail", color: P.hairBlack }, flour: 1,
      top: { kind: "hoodie", color: mix(P.coatPlum, P.flowerViolet, 0.12), color2: P.coatTeal, hem: 0.88, sleeve: 3 },
      bottom: { kind: "jeans", color: P.denim },
      shoes: { upper: P.coatTeal, sole: P.trimWhite, boot: false, sneaker: true },
      apron: { top: 0.96, hem: 0.6, span: 1.0, color: P.apronWhite, bib: false },
      acc: { hood: true, tote: true },
    };
    case "lupe": return {
      ...base, H: 1.6, bw: 1.02, hw: 1.2, ww: 1.18, belly: 0.7, bust: 0.8, coat: 0.01, limb: 1.08, skin: P.skin2, eye: P.hairBrown,
      hair: { style: "bun", color: P.hairGray }, gait: 0.85, flour: 0.6,
      top: { kind: "dress", color: P.coatMustard, hem: 0.95, sleeve: 2.55 },
      bottom: { kind: "dress", color: P.coatMustard, legs: mix(P.skin2, P.khaki, 0.3) },
      skirt: { top: 1.0, hem: 0.44, r0: 0.17, r1: 0.25, color: P.coatMustard },
      apron: { top: 1.32, hem: 0.5, span: 1.05, color: P.apronWhite, bib: true },
      shoes: { upper: P.ramp("brickBrown", 7)[1], sole: P.trimCharcoal },
      acc: { glasses: true },
    };
    case "vega": return {
      ...base, H: 1.78, bw: 1.08, hw: 1.0, ww: 0.98, coat: 0.016, limb: 1.05, skin: P.skin4, eye: P.eyeDark,
      hair: { style: "cap", color: P.hairBlack },
      top: { kind: "uniform", color: P.uniformBlue, color2: P.coatNavy, hem: 0.9, sleeve: 3 },
      bottom: { kind: "cargo", color: mix(P.coatNavy, P.trimCharcoal, 0.4) },
      shoes: { upper: P.trimCharcoal, sole: P.furBlack, boot: true },
      acc: { cap: P.coatNavy, belt: true, patch: true },
    };
    case "dennis": return {
      ...base, H: 1.8, bw: 1.02, hw: 1.05, ww: 1.1, belly: 0.6, coat: 0.026, skin: P.skin1, eye: P.denim,
      hair: { style: "bald", color: P.hairBrown },
      top: { kind: "raincoat", color: mix(P.khaki, P.furTan, 0.35), hem: 0.86, sleeve: 3 },
      bottom: { kind: "trousers", color: P.coatGray },
      coatTail: { top: 1.02, hem: 0.52, r0: 0.18, r1: 0.25, gap: 0.22, color: mix(P.khaki, P.furTan, 0.35) },
      shoes: { upper: P.ramp("brickBrown", 7)[2], sole: P.furBlack }, acc: { stubble: true },
    };
    case "errol": return {
      ...base, H: 1.7, bw: 0.96, hw: 0.98, ww: 1.02, belly: 0.3, coat: 0.016, limb: 0.92, skin: P.skin1, eye: P.denim, stoop: 1,
      hair: { style: "short", color: P.hairGray }, gait: 0.75,
      top: { kind: "cardigan", color: mix(P.coatOlive, P.khaki, 0.35), color2: mix(P.trimWhite, P.khaki, 0.3), hem: 0.88, sleeve: 3 },
      bottom: { kind: "trousers", color: mix(P.coatGray, P.khaki, 0.35) },
      shoes: { upper: P.ramp("brickBrown", 7)[1], sole: P.furBlack }, acc: { flatcap: mix(P.coatGray, P.khaki, 0.5) },
    };
    default: {
      const style = opts.hair || STYLES[Math.floor(r() * STYLES.length)];
      const fem = r() < 0.5 && style !== "bald";
      const coatHex = vary(P[COATS[Math.floor(r() * COATS.length)]], r, { h: 6, s: 0.06, l: 0.05 });
      const kinds = ["jacket", "coat", "hoodie", "shirt", "cardigan"];
      const kind = kinds[Math.floor(r() * kinds.length)];
      const dress = fem && r() < 0.25;
      const hairCol = style === "bald" ? P.hairBrown : vary(P[HAIRC[Math.floor(r() * HAIRC.length)]], r, { h: 4, s: 0.05, l: 0.04 });
      const skinHex = P[SKINS[Math.floor(r() * SKINS.length)]];
      const lk = {
        ...base, H: 1.6 + r() * 0.25, bw: (fem ? 0.9 : 1.02) + r() * 0.12, hw: (fem ? 1.05 : 0.95) + r() * 0.15, ww: 0.88 + r() * 0.3,
        belly: r() < 0.3 ? r() * 0.8 : 0, bust: fem ? 0.3 + r() * 0.5 : 0, coat: 0.01 + r() * 0.02, limb: 0.92 + r() * 0.16,
        skin: skinHex, eye: [P.hairBrown, P.eyeDark, P.denim, P.leafOlive][Math.floor(r() * 4)],
        hair: { style, color: hairCol },
        top: { kind, color: coatHex, color2: vary(P[COATS[Math.floor(r() * COATS.length)]], r), hem: kind === "coat" ? 0.8 : 0.88, sleeve: 3 },
        bottom: dress ? { kind: "dress", color: coatHex, legs: mix(skinHex, P.trimCharcoal, 0.45) } : { kind: r() < 0.4 ? "jeans" : "trousers", color: r() < 0.4 ? P.denim : vary(P[["coatGray", "khaki", "coatNavy", "furBlack"][Math.floor(r() * 4)]], r) },
        skirt: dress ? { top: 1.0, hem: 0.5 + r() * 0.1, r0: 0.17, r1: 0.24, color: vary(coatHex, r) } : null,
        coatTail: kind === "coat" && !dress ? { top: 1.02, hem: 0.62 + r() * 0.12, r0: 0.18, r1: 0.23, gap: 0.2, color: coatHex } : null,
        shoes: { upper: [P.trimCharcoal, P.ramp("brickBrown", 7)[2], P.trimWhite, P.coatNavy][Math.floor(r() * 4)], sole: r() < 0.4 ? P.trimWhite : P.furBlack, sneaker: r() < 0.4 },
        acc: { cap: style === "cap" ? coatHex : 0, beanie: style === "beanie" ? vary(P[COATS[Math.floor(r() * COATS.length)]], r) : 0, bag: opts.bag ?? r() < 0.35, glasses: r() < 0.2, stubble: !fem && r() < 0.3 },
        gait: 0.9 + r() * 0.2,
      };
      if (opts.umbrella ?? r() < 0.15) lk.acc.umbrella = vary(P[["coatRed", "coatNavy", "coatTeal", "coatMustard", "trimCharcoal"][Math.floor(r() * 5)]], r);
      return lk;
    }
  }
}

// ------------------------------------------------------------------ skeleton layout (nominal metres)
function layout(lk) {
  const bw = lk.bw, hw = lk.hw;
  return {
    hips: [0, 0.95, 0], spine: [0, 1.08, 0], chest: [0, 1.25, 0], neck: [0, 1.43, 0.0], head: [0, 1.522, 0.014],
    clav: [0.03 * bw, 1.41, 0], shoulder: [0.18 * bw, 1.395, -0.012], elbow: [0.2 * bw + 0.012, 1.115, -0.035], wrist: [0.21 * bw + 0.016, 0.87, -0.005],
    hip: [0.088 * hw, 0.9, 0], knee: [0.092 * hw, 0.49, 0.014], ankle: [0.094 * hw, 0.085, -0.012],
  };
}

// ------------------------------------------------------------------ fields
function torsoField(lk) {
  const { bw, hw, ww, belly, bust, coat } = lk;
  const parts = [
    [ellipsoid([0, 0.95, -0.005], [0.158 * hw, 0.12, 0.108]), 0],
    [ellipsoid([0.06 * hw, 0.915, -0.055], [0.08 * hw, 0.085, 0.07]), 0.04],
    [ellipsoid([-0.06 * hw, 0.915, -0.055], [0.08 * hw, 0.085, 0.07]), 0.04],
    [ellipsoid([0, 1.07, 0.006 + belly * 0.022], [0.132 * ww + belly * 0.012, 0.12, 0.092 + belly * 0.035]), 0.07],
    [ellipsoid([0, 1.245, -0.004], [0.152 * bw, 0.16, 0.103]), 0.07],
    [ellipsoid([0.055, 1.27, 0.045], [0.068, 0.06 + bust * 0.01, 0.055 + bust * 0.022]), 0.04],
    [ellipsoid([-0.055, 1.27, 0.045], [0.068, 0.06 + bust * 0.01, 0.055 + bust * 0.022]), 0.04],
    [capsule([-0.15 * bw, 1.395, -0.012], [0.15 * bw, 1.395, -0.012], 0.058), 0.07],
    [sphere([0.175 * bw, 1.38, -0.012], 0.05), 0.05],
    [sphere([-0.175 * bw, 1.38, -0.012], 0.05), 0.05],
    [capsule([0, 1.39, -0.01], [0, 1.48, 0.0], 0.064), 0.06],
  ];
  const f = union(parts);
  return (x, y, z) => f(x, y, z) - coat;
}

function headField(lk, fem) {
  const jw = fem ? 0.94 : 1.03;
  const base = union([
    [ellipsoid([0, 0.09, -0.006], [0.079, 0.096, 0.1]), 0],
    [ellipsoid([0, 0.04, 0.035], [0.066 * jw, 0.064, 0.074]), 0.045],
    [ellipsoid([0, -0.0, 0.07], [0.034 * jw, 0.026, 0.03]), 0.035],
    [ellipsoid([0.043, 0.066, 0.06], [0.029, 0.024, 0.035]), 0.025],
    [ellipsoid([-0.043, 0.066, 0.06], [0.029, 0.024, 0.035]), 0.025],
    [ellipsoid([0, 0.108, 0.083], [0.058, 0.016, 0.026]), 0.025],
    [capsule([0, 0.09, 0.097], [0, 0.05, 0.119], 0.009, 0.013), 0.018],
    [ellipsoid([0, 0.046, 0.107], [0.019, 0.011, 0.013]), 0.01],
    [ellipsoid([0, 0.026, 0.098], [0.022, 0.0075, 0.011]), 0.012],
    [ellipsoid([0, 0.012, 0.094], [0.019, 0.0075, 0.01]), 0.01],
    [ellipsoid([0.078, 0.073, -0.004], [0.011, 0.029, 0.019]), 0.012],
    [ellipsoid([-0.078, 0.073, -0.004], [0.011, 0.029, 0.019]), 0.012],
  ]);
  const sL = sphere([0.032, 0.083, 0.086], 0.0165), sR = sphere([-0.032, 0.083, 0.086], 0.0165);
  const mouth = ellipsoid([0, 0.019, 0.104], [0.019, 0.0018, 0.006]);
  return (x, y, z) => smax(smax(smax(base(x, y, z), -sL(x, y, z), 0.008), -sR(x, y, z), 0.008), -mouth(x, y, z), 0.002);
}

// ------------------------------------------------------------------ build
export function createPerson({ who = "generic", seed = 1, umbrella, bag, hair } = {}) {
  const lk = look(who, seed, { umbrella, bag, hair });
  const MT = mats();
  const rnd = rng(seed * 31 + 5);
  const fem = who === "maya" || who === "lupe" || (who === "generic" ? lk.bust > 0 : false);
  const J = layout(lk);
  const person = new THREE.Group(); person.name = "person:" + who;
  const root = new THREE.Group(); root.scale.setScalar(lk.H / NOMINAL); person.add(root);

  // ---- bones
  const bones = [];
  const B = (name, pos, parent, parentPos) => { const b = new THREE.Bone(); b.name = name; b.position.set(pos[0] - parentPos[0], pos[1] - parentPos[1], pos[2] - parentPos[2]); parent.add(b); bones.push(b); return [b, bones.length - 1]; };
  const hips = new THREE.Bone(); hips.name = "hips"; hips.position.set(...J.hips); bones.push(hips); root.add(hips);
  const [spine, iSpine] = B("spine", J.spine, hips, J.hips);
  const [chest, iChest] = B("chest", J.chest, spine, J.spine);
  const [neck, iNeck] = B("neck", J.neck, chest, J.chest);
  const [head, iHead] = B("head", J.head, neck, J.neck);
  const iHips = 0;
  const arms = {}, legs = {}, ai = {}, li = {};
  for (const s of ["l", "r"]) {
    const m = s === "l" ? 1 : -1, w = (q) => [q[0] * m, q[1], q[2]];
    const [clav, a0] = B("shoulder" + s.toUpperCase(), w(J.clav), chest, J.chest);
    const [upper, a1] = B("upperArm" + s.toUpperCase(), w(J.shoulder), clav, w(J.clav));
    const [lower, a2] = B("lowerArm" + s.toUpperCase(), w(J.elbow), upper, w(J.shoulder));
    const [hand, a3] = B("hand" + s.toUpperCase(), w(J.wrist), lower, w(J.elbow));
    arms[s] = { shoulder: clav, upper, lower, hand }; ai[s] = [a0, a1, a2, a3];
    const [ul, l1] = B("upperLeg" + s.toUpperCase(), w(J.hip), hips, J.hips);
    const [ll, l2] = B("lowerLeg" + s.toUpperCase(), w(J.knee), ul, w(J.hip));
    const [ft, l3] = B("foot" + s.toUpperCase(), w(J.ankle), ll, w(J.knee));
    legs[s] = { upper: ul, lower: ll, foot: ft }; li[s] = [l1, l2, l3];
  }
  root.updateMatrixWorld(true);

  // ---- clothing colours
  const top = lk.top, bot = lk.bottom;
  const cTop = L(top.color), cTop2 = L(top.color2 ?? mix(top.color, P.trimCharcoal, 0.35)), cTopDark = L(mix(top.color, P.trimCharcoal, 0.35));
  const cBot = L(bot.color), cBotDark = L(mix(bot.color, P.trimCharcoal, 0.3)), cFlour = L(P.flour);
  // skin reads warmer and deep tones are lifted so faces keep their features under night light and ACES
  const skinLum = (() => { const c = L(lk.skin); return 0.3 * c.r + 0.6 * c.g + 0.1 * c.b; })();
  const liftSkin = (hex) => L(hex).multiply(new THREE.Color(1.08, 0.98, 0.9)).multiplyScalar(1.08 + 0.55 * clamp(1 - skinLum / 0.5, 0, 1));
  const cSkin = liftSkin(lk.skin);
  const shade = (c, ny, k = 0.12) => c.clone().multiplyScalar(1 - k * 0.5 + ny * k * 0.5);
  const dust = (x, y, z, amt) => amt > 0 ? sstep(0.55, 0.8, fbm3(x * 28, y * 28, z * 28)) * amt : 0;

  // torso paint
  const torsoCol = (x, y, z, nx, ny, nz) => {
    let c;
    const ax = Math.abs(x);
    if (y > top.hem || top.kind === "dress") {
      c = cTop.clone();
      if (top.kind === "hoodie") {
        if (y < top.hem + 0.05) c = mixc(c, cTopDark, 0.7); // ribbed hem
        const pocket = sstep(0.12, 0.105, ax) * sstep(top.hem + 0.045, top.hem + 0.055, y) * sstep(top.hem + 0.2, top.hem + 0.185, y) * sstep(0.02, 0.06, z);
        const edge = pocket * (1 - sstep(0.1, 0.095, ax) * sstep(top.hem + 0.19, top.hem + 0.18, y));
        c = mixc(c, cTopDark, edge * 0.8);
        const cord = (1 - sstep(0.003, 0.006, Math.abs(ax - 0.035))) * sstep(1.31, 1.34, y) * sstep(0.04, 0.08, z);
        c = mixc(c, L(P.trimWhite), cord * 0.85);
      }
      if (top.kind === "jacket" || top.kind === "raincoat" || top.kind === "coat") {
        const zip = (1 - sstep(0.003, 0.007, ax)) * sstep(0.03, 0.06, z);
        c = mixc(c, cTopDark, zip * 0.9);
        if (top.kind === "raincoat") { const belt = sstep(1.0, 1.01, y) * sstep(1.06, 1.05, y); c = mixc(c, cTopDark, belt * 0.7); }
      }
      if (top.kind === "cardigan") {
        const vneck = sstep(0.01, 0.0, ax - (y - 1.18) * 0.35) * sstep(1.18, 1.22, y) * sstep(0.03, 0.06, z);
        c = mixc(c, cTop2, vneck);
        const placket = (1 - sstep(0.008, 0.014, ax)) * sstep(0.03, 0.06, z) * sstep(1.22, 1.18, y);
        c = mixc(c, cTopDark, placket * 0.5);
        c.multiplyScalar(0.94 + 0.12 * noise3(x * 200, y * 60, z * 200)); // knit
      }
      if (top.kind === "uniform") {
        const placket = (1 - sstep(0.006, 0.01, ax)) * sstep(0.03, 0.06, z);
        c = mixc(c, cTop2, placket * 0.6);
        const pocketL = sstep(0.025, 0.02, Math.abs(x - 0.07)) + 0, pk = sstep(0.04, 0.035, Math.abs(ax - 0.075)) * sstep(1.23, 1.235, y) * sstep(1.33, 1.325, y) * sstep(0.04, 0.07, z);
        c = mixc(c, cTop2, pk * 0.55 + pocketL * 0);
        const flap = sstep(0.04, 0.035, Math.abs(ax - 0.075)) * sstep(1.315, 1.32, y) * sstep(1.34, 1.335, y) * sstep(0.04, 0.07, z);
        c = mixc(c, cTopDark, flap);
      }
      if (top.kind === "dress") {
        if (y < 1.03 && y > 0.99) c = mixc(c, cTopDark, 0.4); // waist seam
      }
      // collar band at the neckline
      if (y > 1.44) c = mixc(c, top.kind === "uniform" ? cTop2 : cTopDark, sstep(1.44, 1.46, y) * 0.6);
    } else {
      c = cBot.clone();
      if (y > top.hem - 0.05 && y < top.hem - 0.015 && bot.kind !== "dress" && ny > -0.45) c = mixc(c, L(P.trimCharcoal), 0.75); // belt
      if (bot.kind === "jeans") { const seam = (1 - sstep(0.002, 0.005, ax)) * sstep(0.85, 0.83, y); c = mixc(c, L(P.awningMustard), seam * 0.5); }
    }
    // bib apron
    if (lk.apron && lk.apron.bib) {
      const bib = sstep(0.1, 0.09, ax) * sstep(1.0, 1.01, y) * sstep(lk.apron.top, lk.apron.top - 0.01, y) * sstep(0.0, 0.04, z);
      const tie = sstep(1.0, 1.005, y) * sstep(1.035, 1.03, y);
      const strap = (1 - sstep(0.01, 0.016, Math.abs(ax - 0.085))) * sstep(1.3, 1.32, y);
      c = mixc(c, L(lk.apron.color), Math.max(bib, tie, strap));
      c = mixc(c, cFlour, dust(x, y, z, 0.6 * lk.flour) * bib);
    }
    c = mixc(c, cFlour, dust(x, y, z, 0.35 * lk.flour) * sstep(0.0, 0.05, z) * sstep(top.hem + 0.25, top.hem + 0.05, y));
    return soft(shade(c, ny), CLOTH_GAIN);
  };

  // ---- torso (cloth)
  const tF = torsoField(lk);
  const torso = wrapPath(tF, [[0, 0.83, -0.01], [0, 0.98, -0.005], [0, 1.18, -0.005], [0, 1.42, -0.008]],
    { radial: 40, rings: 30, cap: 6, tile: 0.25, side: [1, 0, 0], seam: Math.PI / 2, capEnd: false });
  paint(torso, torsoCol);
  skin(torso, (x, y, z) => {
    const ws = sstep(0.99, 1.1, y), wc = sstep(1.15, 1.3, y);
    const out = [[iHips, 1 - ws], [iSpine, ws * (1 - wc)], [iChest, wc]];
    const ax = Math.abs(x), s = x >= 0 ? "l" : "r";
    const wa = sstep(0.12 * lk.bw, 0.19 * lk.bw, ax) * sstep(1.28, 1.36, y) * 0.75;
    if (wa > 0) { for (const e of out) e[1] *= 1 - wa; out.push([ai[s][1], wa]); }
    const wl = sstep(0.93, 0.84, y) * sstep(0.02, 0.07, ax) * 0.7;
    if (wl > 0) { for (const e of out) e[1] *= 1 - wl; out.push([li[s][0], wl]); }
    const wn = sstep(1.42, 1.48, y) * 0.5;
    if (wn > 0) { for (const e of out) e[1] *= 1 - wn; out.push([iNeck, wn]); }
    return out;
  });

  const clothGeos = [torso], skinGeos = [];

  // ---- sleeves (+ bare forearm when the sleeve stops short)
  for (const s of ["l", "r"]) {
    const m = s === "l" ? 1 : -1, w = (q) => [q[0] * m, q[1], q[2]];
    const pts = [w([0.1 * lk.bw, 1.4, -0.01]), w(J.shoulder), w(J.elbow), w(J.wrist)];
    const k = lk.limb, cth = lk.coat;
    const sEnd = top.sleeve;
    const rad = (sv, a) => {
      let r = sv < 1 ? 0.05 : sv < 2 ? lerp(0.052, 0.046, sstep(1, 2, sv)) : lerp(0.045, 0.037, sstep(2, 3, sv));
      r *= k; r += cth * 0.9;
      if (sv > sEnd - 0.12) r += 0.004 * sstep(sEnd - 0.12, sEnd - 0.05, sv); // cuff
      r *= 1 + 0.12 * Math.abs(Math.cos(a)) * (1 - sstep(1.2, 2, sv)); // deltoid/biceps oval
      return r;
    };
    // trim the chain to the sleeve end
    const cut = sEnd >= 3 ? pts : (() => { const f = sEnd - 2; return [...pts.slice(0, 3), [lerp(pts[2][0], pts[3][0], f), lerp(pts[2][1], pts[3][1], f), lerp(pts[2][2], pts[3][2], f)]]; })();
    const g = tube(cut, rad, { radial: 18, perSeg: 9, side: [0, 0, 1], cap: 3, tile: 0.2, capStart: true, capEnd: false });
    const sA = g.attributes.chainS, cw = chainWeights([iChest, ai[s][1], ai[s][2]], 0.25);
    skin(g, (x, y, z, i) => { const sv = sA.getX(i); const o = cw(sv); if (sv < 1.1) { const t = sstep(0.4, 1.1, sv); return [[ai[s][0], 1 - t], ...o.map(([b0, w0]) => [b0, w0 * t])]; } return o; });
    paint(g, (x, y, z, nx, ny, nz, i) => {
      const sv = sA.getX(i);
      let c = cTop.clone();
      if (top.kind === "hoodie" && sv > sEnd - 0.12) c = mixc(c, cTopDark, 0.7);
      if (top.kind === "cardigan") c.multiplyScalar(0.94 + 0.12 * noise3(x * 200, y * 60, z * 200));
      if (lk.acc.patch && sv > 1.12 && sv < 1.32) { const out = nx * m; c = mixc(c, L(P.awningMustard), sstep(0.5, 0.75, out) * 0.95); c = mixc(c, L(P.uniformBlue), sstep(0.82, 0.95, out) * 0.8); }
      c = mixc(c, cFlour, dust(x, y, z, 0.8 * lk.flour) * sstep(1.8, 2.6, sv));
      return soft(shade(c, ny), CLOTH_GAIN);
    });
    clothGeos.push(g);
    if (sEnd < 3) {
      const f = sEnd - 2.15, a = [lerp(pts[2][0], pts[3][0], f), lerp(pts[2][1], pts[3][1], f), lerp(pts[2][2], pts[3][2], f)];
      const sg = tube([a, pts[3], [pts[3][0], pts[3][1] - 0.03, pts[3][2]]], (sv) => lerp(0.034, 0.026, sstep(0, 1.2, sv)) * k, { radial: 14, perSeg: 6, side: [0, 0, 1], cap: 2, tile: 0.2 });
      skin(sg, () => [[ai[s][2], 1]]);
      paint(sg, (x, y, z, nx, ny, nz) => soft(shade(cSkin.clone(), ny, 0.1)));
      skinGeos.push(sg);
    }
  }

  // ---- legs: trousers, or bare/stockinged legs under a skirt
  const dressLegs = bot.kind === "dress";
  for (const s of ["l", "r"]) {
    const m = s === "l" ? 1 : -1, w = (q) => [q[0] * m, q[1], q[2]];
    const pts = [w([0.07 * lk.hw, 0.97, -0.01]), w(J.hip), w(J.knee), w(J.ankle)];
    const k = lk.limb;
    const rad = dressLegs
      ? (sv, a) => {
        let r = sv < 1 ? 0.075 : sv < 2 ? lerp(0.075, 0.047, sstep(1, 2, sv)) : 0.034 + 0.016 * Math.exp(-((sv - 2.3) ** 2) / 0.06) * (1 - sstep(2.3, 2.9, sv));
        return r * k * (1 + 0.1 * Math.max(0, -Math.sin(a)) * sstep(2.05, 2.3, sv));
      }
      : (sv, a) => {
        const wide = bot.kind === "cargo" ? 1.08 : 1;
        let r = sv < 1 ? 0.096 : sv < 2 ? lerp(0.096, 0.063, sstep(1, 2, sv)) : lerp(0.061, 0.054, sstep(2, 3, sv));
        r *= k * wide; r += lk.coat * 0.3;
        if (bot.kind === "cargo" && sv > 1.35 && sv < 1.75) r += 0.012 * Math.max(0, Math.cos(a) * m) ** 2; // thigh pocket
        return r;
      };
    const g = tube(pts, rad, { radial: 18, perSeg: 10, side: [1, 0, 0], cap: 3, tile: 0.2, capStart: true, capEnd: !dressLegs ? false : false });
    const sA = g.attributes.chainS, cw = chainWeights([iHips, li[s][0], li[s][1]], 0.22);
    skin(g, (x, y, z, i) => cw(sA.getX(i)));
    if (dressLegs) {
      const cl = L(bot.legs);
      paint(g, (x, y, z, nx, ny, nz) => soft(shade(cl.clone(), ny, 0.1)));
      skinGeos.push(g);
    } else {
      paint(g, (x, y, z, nx, ny, nz, i) => {
        const sv = sA.getX(i);
        let c = cBot.clone();
        if (bot.kind === "jeans") { const out = Math.abs(nx) > 0.92 ? 1 : 0; c = mixc(c, L(P.awningMustard), out * 0.25); c.multiplyScalar(0.92 + 0.12 * (1 - sstep(1.9, 2.1, sv) * 0.4) * (0.6 + 0.4 * noise3(x * 90, y * 30, z * 90))); }
        if (bot.kind === "cargo" && sv > 1.35 && sv < 1.75) c = mixc(c, cBotDark, sstep(0.3, 0.6, nx * m) * 0.6);
        if (bot.kind === "cargo") { const stripe = (1 - sstep(0.004, 0.008, Math.abs(z - pts[1][2]) * 0.5)) * sstep(0.85, 0.95, Math.abs(nx)); c = mixc(c, L(P.uniformBlue), stripe * 0.3); }
        if (sv > 2.85) c = mixc(c, cBotDark, 0.35); // hem
        c = mixc(c, cFlour, dust(x, y, z, 0.25 * lk.flour) * sstep(0.2, 0.5, nz));
        return soft(shade(c, ny), CLOTH_GAIN);
      });
      clothGeos.push(g);
    }
  }

  // ---- skirts, coat tails and aprons hang from the hips and follow the thighs
  const hangSkin = (g, topY) => {
    const an = g.attributes.ang;
    skin(g, (x, y, z, i) => {
      const a = an.getX(i), front = 0.5 + 0.5 * Math.cos(a); // the back of a skirt stays with the hips (sitting), the front follows the thighs
      const wl = sstep(topY - 0.05, topY - 0.45, y) * (0.25 + 0.6 * front), sideL = sstep(-0.6, 0.6, Math.sin(a));
      return [[iHips, 1 - wl], [li.l[0], wl * sideL], [li.r[0], wl * (1 - sideL)]];
    });
  };
  if (lk.skirt) {
    const sk = lk.skirt;
    const g = shell((v) => [lerp(sk.top, sk.hem, v), lerp(sk.r0 * lk.hw, sk.r1 * lk.hw, v ** 0.8) + lk.belly * 0.02 * (1 - v)], { cols: 44, rows: 14, tile: 0.22,
      bend: (x, y, z, a, v) => [x, y - 0.006 * Math.cos(a * 8) * v, z + 0.01 * v * Math.cos(a)] });
    hangSkin(g, sk.top);
    const vv = g.attributes.vv;
    paint(g, (x, y, z, nx, ny, nz, i) => { let c = L(sk.color); const v = vv.getX(i); c = mixc(c, cTopDark, sstep(0.9, 0.95, v) * 0.5); c.multiplyScalar(0.95 + 0.1 * Math.cos(Math.atan2(x, z) * 8)); return soft(shade(c, ny), CLOTH_GAIN); });
    clothGeos.push(g);
  }
  if (lk.coatTail) {
    const ct = lk.coatTail, gap = ct.gap;
    const g = shell((v) => [lerp(ct.top, ct.hem, v), lerp(ct.r0 * lk.hw + lk.belly * 0.015, ct.r1 * lk.hw, v ** 0.9)], { a0: gap, a1: TAU - gap, cols: 40, rows: 12, tile: 0.22 });
    hangSkin(g, ct.top);
    const vv = g.attributes.vv, an = g.attributes.ang;
    paint(g, (x, y, z, nx, ny, nz, i) => {
      let c = L(ct.color);
      const v = vv.getX(i), a = an.getX(i);
      c = mixc(c, cTopDark, Math.max(sstep(0.92, 0.97, v), sstep(gap + 0.06, gap, a), sstep(TAU - gap - 0.06, TAU - gap, a)) * 0.6);
      if (top.kind === "raincoat") { const btn = 0; c = mixc(c, cTopDark, btn); }
      return soft(shade(c, ny), CLOTH_GAIN);
    });
    clothGeos.push(g);
  }
  if (lk.apron) {
    const ap = lk.apron, top0 = lk.skirt ? lk.skirt.top : ap.top, r0 = (lk.skirt ? lk.skirt.r0 + 0.012 : 0.17) * lk.hw + lk.belly * 0.02;
    const r1 = lk.skirt ? lk.skirt.r1 * lk.hw * 0.92 : 0.2 * lk.hw;
    const g = shell((v) => [lerp(lk.skirt ? lk.skirt.top : ap.top, ap.hem, v), lerp(r0, r1, v) + 0.008], { a0: -ap.span, a1: ap.span, cols: 22, rows: 10, tile: 0.22 });
    hangSkin(g, top0);
    const vv = g.attributes.vv, an = g.attributes.ang;
    paint(g, (x, y, z, nx, ny, nz, i) => {
      const v = vv.getX(i), a = an.getX(i);
      let c = L(ap.color);
      c = mixc(c, L(mix(ap.color, P.khaki, 0.5)), Math.max(sstep(0.93, 0.98, v), sstep(ap.span - 0.05, ap.span, Math.abs(a))) * 0.6);
      c = mixc(c, cFlour, dust(x, y, z, 1) * 0.9);
      c = mixc(c, L(mix(P.flour, P.khaki, 0.4)), sstep(0.7, 1, v) * 0.35 * lk.flour); // dusty edge
      return soft(shade(c, ny), CLOTH_GAIN);
    });
    clothGeos.push(g);
  }

  // ---- coat collar: a turned-up band round the neck that hides the neckline seam
  if (["raincoat", "coat", "jacket", "uniform"].includes(top.kind)) {
    const tall = top.kind === "raincoat" ? 0.06 : top.kind === "coat" ? 0.055 : 0.045;
    const gap = top.kind === "uniform" ? 0.35 : 0.5;
    const g = shell((v) => [lerp(1.43, 1.43 + tall, v), lerp(0.082, 0.072 + (top.kind === "raincoat" ? 0.02 : 0.008), v) + lk.coat * 0.6], { a0: gap, a1: TAU - gap, cols: 30, rows: 4, tile: 0.2,
      bend: (x, y, z, a, v) => [x, y - 0.025 * Math.max(0, Math.cos(a)) * (1 - v * 0.3), z - 0.012] });
    const vv = g.attributes.vv;
    skin(g, (x, y) => [[iChest, 1 - sstep(1.45, 1.52, y) * 0.5], [iNeck, sstep(1.45, 1.52, y) * 0.5]]);
    paint(g, (x, y, z, nx, ny, nz, i) => soft(shade((top.kind === "uniform" ? cTop : cTop).clone().multiplyScalar(0.92 - 0.12 * vv.getX(i)), ny), CLOTH_GAIN));
    clothGeos.push(g);
  }

  // ---- neck (skin)
  const neckG = tube([[0, 1.37, -0.012], [0, 1.45, 0.0], [0, 1.55, 0.016]], (sv) => (0.061 - sstep(0.6, 1.6, sv) * 0.005) * (lk.limb * 0.5 + 0.5), { radial: 18, perSeg: 6, side: [1, 0, 0], cap: 3, tile: 0.2 });
  { const sA = neckG.attributes.chainS; skin(neckG, (x, y, z, i) => { const sv = sA.getX(i); return [[iChest, 1 - sstep(0.3, 0.9, sv)], [iNeck, sstep(0.3, 0.9, sv) * (1 - sstep(1.4, 2, sv) * 0.6)], [iHead, sstep(1.4, 2, sv) * 0.6]]; }); }
  paint(neckG, (x, y, z, nx, ny, nz) => soft(shade(cSkin.clone(), ny, 0.1).multiplyScalar(0.92)));
  skinGeos.push(neckG);

  // ---- skinned meshes
  const skeleton = new THREE.Skeleton(bones);
  const mk = (geos, material, name) => {
    const g = merge(geos);
    const sm = new THREE.SkinnedMesh(g, material); sm.name = name;
    sm.castShadow = sm.receiveShadow = true; sm.frustumCulled = false;
    root.add(sm);
    return sm;
  };
  const clothMesh = mk(clothGeos, MT.cloth, "clothes");
  const skinMesh = mk(skinGeos, MT.skin, "skin");
  person.updateMatrixWorld(true);
  clothMesh.bind(skeleton, clothMesh.matrixWorld);
  skinMesh.bind(skeleton, skinMesh.matrixWorld);

  // ---- head (rigid)
  const hg = new THREE.Group(); hg.scale.setScalar(1.1); head.add(hg);
  const hF = headField(lk, fem);
  const headGeo = wrap(hF, [0, 0.03, -0.03], [0, 0.11, 0.03], { radial: 40, rings: 12, cap: 12, tile: 0.2 });
  const cLip = liftSkin(mix(lk.skin, P.tongue, 0.38)), cBlush = liftSkin(mix(lk.skin, P.tongue, 0.16)), cSock = liftSkin(mix(lk.skin, P.coatPlum, 0.12));
  const cStub = liftSkin(mix(lk.skin, lk.hair.color, 0.28));
  paint(headGeo, (x, y, z, nx, ny, nz) => {
    const ax = Math.abs(x);
    let c = cSkin.clone();
    const lip = sstep(0.026, 0.018, ax) * sstep(0.003, 0.008, y) * sstep(0.034, 0.028, y) * sstep(0.085, 0.092, z);
    c = mixc(c, cLip, lip * (fem ? 0.9 : 0.6));
    const cheek = 1 - sstep(0.012, 0.03, Math.hypot(ax - 0.045, y - 0.055, z - 0.07));
    c = mixc(c, cBlush, cheek * (fem ? 0.6 : 0.3));
    const sock = 1 - sstep(0.012, 0.026, Math.hypot(ax - 0.032, y - 0.088, z - 0.08));
    c = mixc(c, cSock, sock * 0.5);
    const nose = 1 - sstep(0.006, 0.016, Math.hypot(x, y - 0.05, z - 0.118));
    c = mixc(c, cBlush, nose * 0.4);
    if (lk.acc.stubble) c = mixc(c, cStub, sstep(0.06, 0.035, y) * sstep(0.02, 0.06, z) * (1 - lip) * 0.7);
    if (who === "errol" || who === "lupe") c.multiplyScalar(0.97 + 0.05 * noise3(x * 150, y * 150, z * 150));
    c.multiplyScalar(0.94 + 0.08 * Math.max(0, ny));
    return soft(c);
  });
  const headMesh = new THREE.Mesh(headGeo, MT.skin); headMesh.castShadow = headMesh.receiveShadow = true; hg.add(headMesh);

  // eyes: white, iris, pupil, glint; lids blink
  const eyeGeo = new THREE.SphereGeometry(0.0132, 14, 10).rotateX(Math.PI / 2);
  const iris = L(lk.eye), white = L(mix(P.trimWhite, P.flour, 0.5)).multiplyScalar(0.85), pupil = L(P.eyeDark).multiplyScalar(0.3);
  paint(eyeGeo, (x, y, z) => { const a = z / 0.0132; return a > 0.93 ? pupil.clone() : a > 0.72 ? mixc(iris, pupil, sstep(0.78, 0.72, a) * 0.6) : white.clone(); });
  const lidGeo = new THREE.SphereGeometry(0.0142, 16, 6, 0, TAU, 0, Math.PI / 2);
  paint(lidGeo, () => soft(cSock.clone().lerp(cSkin, 0.5)));
  const lids = [];
  for (const sx of [1, -1]) {
    const piv = new THREE.Object3D(); piv.position.set(0.032 * sx, 0.083, 0.077);
    piv.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0.08 * sx, 0, 1).normalize());
    hg.add(piv);
    // eyeball and glint sit directly on the head (so both eyes merge into one draw); only the lid rides the pivot
    const em = new THREE.Mesh(eyeGeo, MT.eye); em.position.copy(piv.position); em.quaternion.copy(piv.quaternion); hg.add(em);
    const gl = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 6, 4), MT.glint); gl.position.set(0.003, 0.004, 0.0125).applyQuaternion(piv.quaternion).add(piv.position); hg.add(gl);
    const lp = new THREE.Object3D(); piv.add(lp); lp.add(new THREE.Mesh(lidGeo, MT.skin)); lids.push(lp);
  }

  // hair (+ brows) — a shell on the skull, cut to a hairline
  const hairC = L(lk.hair.color), hairHi = L(mix(lk.hair.color, P.flour, 0.18)), hairLo = L(mix(lk.hair.color, P.trimCharcoal, 0.3));
  const hairParts = [];
  const style = lk.hair.style;
  const hidden = lk.acc.hood ? "hood" : (style === "cap" || style === "beanie" || lk.acc.flatcap) ? "hat" : "";
  {
    const thick = style === "curly" ? 0.024 : style === "bob" ? 0.016 : 0.011;
    const skull = ellipsoid([0, 0.092, -0.008], [0.08, 0.097, 0.101]);
    const vol = style === "bob" ? ellipsoid([0, 0.06, -0.012], [0.095, 0.11, 0.108]) : null;
    const hf = (x, y, z) => {
      let d = skull(x, y, z) - thick;
      if (vol) d = smin(d, vol(x, y, z), 0.03);
      if (style === "curly") d -= 0.006 * (noise3(x * 45, y * 45, z * 45) - 0.5) * 2;
      return d;
    };
    const hairline = (x, y, z) => {
      const a = Math.abs(Math.atan2(x, z));
      let h = lerp(0.158, 0.1, sstep(0.45, 1.25, a));
      h = lerp(h, style === "bob" ? -0.005 : style === "short" || style === "cap" || style === "beanie" ? 0.03 : 0.015, sstep(1.5, 2.5, a));
      if (style === "bob") h = Math.min(h, lerp(0.14, 0.0, sstep(0.55, 1.0, a)));
      if (hidden === "hat" && a < 1.4) h = Math.max(h, 0.12);
      return h;
    };
    const g = wrap(hf, [0, 0.05, -0.02], [0, 0.13, 0.0], { radial: 40, rings: 8, cap: 12, tile: 0.1 });
    const pos = g.attributes.position;
    const keep = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const h = hairline(x, y, z);
      let k = sstep(h - 0.012, h + 0.006, y);
      if (style === "bald") k *= 1 - sstep(0.085, 0.11, y) * sstep(0.7, 1.2, Math.abs(Math.atan2(x, z))) * 0 - sstep(0.1, 0.12, y);
      if (style === "bald") k = sstep(-0.0, 0.03, y) * (1 - sstep(0.1, 0.125, y)) * sstep(0.9, 1.3, Math.abs(Math.atan2(x, z)));
      keep[i] = k > 0.02 ? 1 : 0;
      // tuck the edge under the scalp so it ends in a soft taper instead of a cliff
      const cx = x, cy = y - 0.09, cz = z + 0.008, cl = Math.hypot(cx, cy, cz) || 1;
      const sink = (1 - k) * (thick + 0.004);
      pos.setXYZ(i, x - cx / cl * sink, y - cy / cl * sink, z - cz / cl * sink);
    }
    cull(g, (i) => keep[i], "some");
    paint(g, (x, y, z, nx, ny, nz) => {
      const strand = noise3(x * 30, y * 260, z * 30);
      let c = mixc(hairLo, hairC, 0.55 + 0.45 * Math.max(0, ny));
      c = mixc(c, hairHi, sstep(0.6, 0.95, ny) * 0.4 * strand);
      return soft(c.multiplyScalar(0.85 + 0.25 * strand));
    });
    if (hidden !== "hood") hairParts.push(g);
    if (style === "bun" && !hidden) {
      const bg = blob(union([[sphere([0, 0.155, -0.085], 0.042), 0], [ellipsoid([0, 0.13, -0.07], [0.03, 0.03, 0.03]), 0.02]]), [0, 0.15, -0.08], { w: 20, h: 14, tile: 0.08 });
      paint(bg, (x, y, z, nx, ny) => soft(mixc(hairC, hairHi, Math.max(0, ny) * 0.4).multiplyScalar(0.85 + 0.25 * noise3(x * 200, y * 40, z * 200))));
      hairParts.push(bg);
    }
    // brows
    for (const sx of [1, -1]) {
      const bgeo = tube([[0.014 * sx, 0.104, 0.1], [0.033 * sx, 0.109, 0.1], [0.05 * sx, 0.104, 0.09]], (sv) => (fem ? 0.0034 : 0.0046) * (1 - 0.35 * sstep(0.6, 2, sv)), { radial: 6, perSeg: 4, side: [0, 0, 1], cap: 2 });
      bgeo.deleteAttribute("chainS");
      paint(bgeo, () => soft(hairLo.clone().lerp(hairC, who === "errol" || who === "lupe" ? 0.8 : 0.3)));
      hairParts.push(bgeo);
    }
  }
  const hairMesh = new THREE.Mesh(merge(hairParts, ["position", "normal", "uv", "color"]), MT.hair);
  hairMesh.castShadow = true; hg.add(hairMesh);

  // ponytail on its own joint so it swings
  let pony = null; const ponyS = [new Spring(60, 5), new Spring(60, 5)];
  if (style === "ponytail") {
    pony = new THREE.Object3D(); pony.name = "ponytail"; pony.position.set(0, 0.105, -0.098); hg.add(pony);
    const pg = tube([[0, 0.0, 0.0], [0, -0.04, -0.03], [0, -0.11, -0.035], [0, -0.17, -0.02]], (sv) => 0.017 * (1 - 0.55 * sstep(0.5, 3, sv)) + 0.004 * Math.sin(Math.PI * sv / 3), { radial: 10, perSeg: 6, side: [1, 0, 0], cap: 3, tile: 0.08 });
    pg.deleteAttribute("chainS");
    paint(pg, (x, y, z, nx, ny, nz) => soft(mixc(hairLo, hairC, 0.6 + 0.4 * Math.max(0, -nz)).multiplyScalar(0.85 + 0.25 * noise3(x * 300, y * 30, z * 300))));
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.004, 6, 14).rotateX(Math.PI / 2 - 0.5), color(P.coatTeal, 0.5)); pony.add(tie);
    const pm = new THREE.Mesh(pg, MT.hair); pm.castShadow = true; pony.add(pm);
  }

  // hood (Maya): a cloth shell round the skull falling to the shoulders, open at the face
  if (lk.acc.hood) {
    const hf = union([[ellipsoid([0, 0.085, -0.012], [0.1, 0.122, 0.122]), 0], [capsule([0, 0.02, -0.035], [0, -0.09, -0.045], 0.088, 0.1), 0.05]]);
    const g = wrap(hf, [0, -0.08, -0.04], [0, 0.12, -0.01], { radial: 34, rings: 12, cap: 10, tile: 0.2 });
    const pos = g.attributes.position;
    const open = (x, y, z) => z > -0.005 && ((x / 0.082) ** 2 + ((y - 0.065) / 0.115) ** 2) < 1;
    const low = (x, y, z) => y < -0.1;
    cull(g, (i) => !open(pos.getX(i), pos.getY(i), pos.getZ(i)) && !low(pos.getX(i), pos.getY(i), pos.getZ(i)), "any");
    paint(g, (x, y, z, nx, ny, nz) => {
      let c = cTop.clone();
      const rim = z > -0.03 && ((x / 0.092) ** 2 + ((y - 0.065) / 0.125) ** 2) < 1.08 ? 1 : 0;
      c = mixc(c, cTopDark, rim * 0.6);
      const seam = (1 - sstep(0.003, 0.007, Math.abs(x))) * sstep(0.1, 0.13, y);
      c = mixc(c, cTopDark, seam * 0.6);
      return soft(shade(c, ny), CLOTH_GAIN);
    });
    const hm = new THREE.Mesh(g, MT.cloth); hm.castShadow = true; hg.add(hm);
  }
  // hats
  const hatOf = (hex) => L(hex);
  if (style === "cap" || lk.acc.cap) {
    const ch = hatOf(lk.acc.cap || P.coatNavy);
    const capE = ellipsoid([0, 0.112, -0.004], [0.088, 0.088, 0.106]);
    const crown = wrap((x, y, z) => smax(capE(x, y, z), 0.122 - y, 0.01), [0, 0.13, -0.004], [0, 0.17, -0.004], { radial: 36, rings: 4, cap: 10, tile: 0.15 });
    const brim = blob(roundBox([0, 0.13, 0.115], [0.055, 0.0015, 0.035], 0.004), [0, 0.13, 0.11], { w: 24, h: 8 });
    paint(crown, (x, y, z, nx, ny) => { let c = ch.clone(); const seam = (1 - sstep(0.002, 0.005, Math.abs(x))) * sstep(0.15, 0.17, y); c = mixc(c, L(P.trimCharcoal), seam * 0.4); if (who === "vega" && z > 0.06 && y > 0.14 && y < 0.18 && Math.abs(x) < 0.03) c = mixc(c, L(P.awningMustard), 0.8); return soft(shade(c, ny), CLOTH_GAIN); });
    paint(brim, (x, y, z, nx, ny) => soft(shade(ch.clone().multiplyScalar(0.8), ny), CLOTH_GAIN));
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), MT.cloth);
    const cm = new THREE.Mesh(merge([crown, brim], ["position", "normal", "uv", "color"]), MT.cloth); cm.castShadow = true; hg.add(cm);
    paint(btn.geometry, () => soft(ch.clone(), CLOTH_GAIN)); btn.position.set(0, 0.205, -0.004); hg.add(btn);
  }
  if (style === "beanie" || lk.acc.beanie) {
    const ch = hatOf(lk.acc.beanie || P.coatRust);
    const g = wrap((x, y, z) => smax(ellipsoid([0, 0.1, -0.008], [0.09, 0.11, 0.11])(x, y, z), 0.075 - y, 0.01), [0, 0.1, -0.008], [0, 0.15, -0.008], { radial: 36, rings: 4, cap: 12, tile: 0.1 });
    paint(g, (x, y, z, nx, ny) => { let c = ch.clone(); const cuff = sstep(0.115, 0.105, y); c = mixc(c, L(mix(lk.acc.beanie || P.coatRust, P.trimCharcoal, 0.25)), cuff * 0.6); c.multiplyScalar(0.9 + 0.2 * (0.5 + 0.5 * Math.sin(Math.atan2(x, z) * 40))); return soft(shade(c, ny), CLOTH_GAIN); });
    const pom = blob(sphere([0, 0.222, -0.01], 0.022), [0, 0.222, -0.01], { w: 12, h: 8 });
    paint(pom, (x, y, z) => soft(ch.clone().multiplyScalar(0.8 + 0.3 * noise3(x * 300, y * 300, z * 300)), CLOTH_GAIN));
    const bm = new THREE.Mesh(merge([g, pom], ["position", "normal", "uv", "color"]), MT.cloth); bm.castShadow = true; hg.add(bm);
  }
  if (lk.acc.flatcap) {
    const ch = hatOf(lk.acc.flatcap);
    const f = (x, y, z) => smax(ellipsoid([0, 0.118, 0.004], [0.092, 0.07, 0.112])(x, y, z), 0.128 - y - 0.012 * sstep(0.0, 0.1, z), 0.01);
    const g = wrap(union([[f, 0], [ellipsoid([0, 0.13, 0.1], [0.07, 0.014, 0.05]), 0.03]]), [0, 0.14, -0.02], [0, 0.14, 0.06], { radial: 36, rings: 6, cap: 10, tile: 0.12 });
    paint(g, (x, y, z, nx, ny) => { const tw = 0.88 + 0.24 * noise3(x * 220, y * 220, z * 220) + 0.06 * Math.sin((x + z) * 300); return soft(shade(ch.clone().multiplyScalar(tw), ny), CLOTH_GAIN); });
    const fm = new THREE.Mesh(g, MT.cloth); fm.castShadow = true; hg.add(fm);
  }
  if (lk.acc.glasses) {
    const gm = new THREE.Group();
    for (const sx of [1, -1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0016, 6, 20), MT.metal); rim.scale.set(1.15, 0.85, 1);
      rim.position.set(0.033 * sx, 0.081, 0.103); gm.add(rim);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 0.1, 5).rotateX(Math.PI / 2), MT.metal);
      arm.position.set(0.074 * sx, 0.085, 0.055); arm.rotation.y = -0.1 * sx; gm.add(arm);
    }
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.025, 5).rotateZ(Math.PI / 2), MT.metal); br.position.set(0, 0.085, 0.107); gm.add(br);
    gm.position.y = -0.006; gm.position.z = 0.002;
    hg.add(gm);
  }

  // ---- hands (rigid): palm, curled fingers, thumb
  const handField = (sx) => {
    const palm = roundBox([0, -0.045, 0], [0.004, 0.028, 0.026], 0.011);
    const fing = roundBox([0, -0.105, 0.0], [0.002, 0.026, 0.024], 0.009);
    const fingers = (x, y, z) => fing(x * sx + (y + 0.08) * 0.35 * (y < -0.08 ? 1 : 0) * 1, y, z); // curl toward the palm
    const thumb = capsule([-0.008 * sx, -0.032, 0.03], [-0.02 * sx, -0.072, 0.045], 0.011, 0.0085);
    return union([[(x, y, z) => palm(x, y, z), 0], [(x, y, z) => fingers(x, y, z), 0.012], [thumb, 0.012], [capsule([0, 0.015, 0], [0, -0.03, 0], 0.024, 0.02), 0.015]]);
  };
  const hands = {};
  for (const s of ["l", "r"]) {
    const sx = s === "l" ? 1 : -1;
    const g = blob(handField(sx), [0, -0.055, 0.004], { w: 20, h: 12, tile: 0.1 });
    paint(g, (x, y, z, nx, ny, nz) => { let c = cSkin.clone(); c = mixc(c, cBlush, sstep(-0.09, -0.13, y) * 0.35); return soft(c.multiplyScalar(0.93 + 0.07 * Math.max(0, ny))); });
    const hm = new THREE.Mesh(g, MT.skin); hm.castShadow = true;
    const hs = new THREE.Group(); hs.scale.setScalar(0.95 * lk.limb ** 0.5); hs.add(hm);
    arms[s].hand.add(hs);
    const grip = new THREE.Object3D(); grip.name = "grip" + s.toUpperCase(); grip.position.set(-0.004 * sx, -0.085, 0.01); arms[s].hand.add(grip);
    hands[s] = grip;
  }

  // ---- shoes (rigid)
  const sh = lk.shoes;
  for (const s of ["l", "r"]) {
    const sx = s === "l" ? 1 : -1;
    const sole = -0.085 + 0.0;
    const parts = [
      [roundBox([0, sole + 0.03, 0.045], [0.028, 0.012, 0.085], 0.024), 0],
      [ellipsoid([0, sole + 0.028, 0.135], [0.044, 0.03, 0.05]), 0.03],
      [ellipsoid([0, sole + 0.06, -0.015], [0.045, 0.05, 0.055]), 0.04],
    ];
    if (sh.boot) parts.push([capsule([0, sole + 0.06, -0.015], [0, 0.07, -0.01], 0.052, 0.05), 0.03]);
    const f0 = union(parts);
    const f = (x, y, z) => smax(f0(x * (1 + 0.08 * sx * Math.sign(x)), y, z), sole - y, 0.004);
    const g = blob(f, [0, sole + 0.04, 0.03], { w: 22, h: 12, tile: 0.1 });
    const cu = L(sh.upper), cs = L(sh.sole);
    paint(g, (x, y, z, nx, ny, nz) => {
      let c = y < sole + (sh.sneaker ? 0.022 : 0.014) ? cs.clone() : cu.clone();
      if (sh.sneaker) { c = mixc(c, L(P.trimWhite), sstep(0.13, 0.15, z) * sstep(sole + 0.05, sole + 0.03, y) * 0.8); const stripe = (1 - sstep(0.004, 0.008, Math.abs(z - 0.03 - (y - sole) * 0.6))) * sstep(0.03, 0.04, Math.abs(x)); c = mixc(c, L(P.trimWhite), stripe * 0.9); }
      if (sh.boot) c = mixc(c, L(P.trimCharcoal), sstep(0.01, 0.0, Math.abs(y - (sole + 0.065))) * 0.5);
      return soft(c.multiplyScalar(0.85 + 0.25 * Math.max(0, ny)));
    });
    const m = new THREE.Mesh(g, MT.shoe); m.castShadow = m.receiveShadow = true;
    legs[s].foot.add(m);
  }

  // ---- buttons, belt, badge
  const chestBits = [];
  if (top.kind === "cardigan" || top.kind === "uniform" || top.kind === "raincoat") {
    const n = top.kind === "uniform" ? 5 : 4;
    for (let i = 0; i < n; i++) {
      const y = 1.0 + i * (top.kind === "uniform" ? 0.08 : 0.06) + (top.kind === "raincoat" ? 0.12 : 0);
      const zf = surfaceZ(tF, 0, y);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 8, 6).scale(1, 1, 0.5), top.kind === "uniform" ? MT.brass : MT.dark);
      b.position.set(top.kind === "raincoat" ? 0.04 : 0, y, zf + 0.002);
      chestBits.push([b, y]);
    }
  }
  for (const [b, y] of chestBits) { const parent = y < 1.1 ? spine : chest; b.position.sub(parent === spine ? new THREE.Vector3(...J.spine) : new THREE.Vector3(...J.chest)); parent.add(b); }
  if (lk.acc.patch) {
    const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.004, 6).rotateX(Math.PI / 2), MT.brass);
    badge.position.set(0.075, 1.32 - J.chest[1], surfaceZ(tF, 0.075, 1.32) + 0.002); chest.add(badge);
  }
  if (lk.acc.belt) {
    const beltY = top.hem - 0.035;
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.155 * lk.hw + 0.02, 0.018, 6, 40).rotateX(Math.PI / 2).scale(1, 1.4, 0.82), color(P.furBlack, 0.5));
    belt.position.set(0, beltY - J.hips[1], -0.008); hips.add(belt);
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.034, 0.008), MT.metal); buckle.position.set(0, beltY - J.hips[1], 0.12 * lk.hw * 0.82 + 0.03); hips.add(buckle);
    for (const [x, z, w0] of [[0.13, 0.05, 0.05], [-0.13, 0.05, 0.04], [0.15, -0.06, 0.045], [-0.15, -0.06, 0.045]]) {
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.055, w0), color(P.furBlack, 0.55));
      pouch.position.set(x * lk.hw, beltY - J.hips[1] - 0.012, z); pouch.rotation.y = Math.atan2(x, z); hips.add(pouch);
    }
  }

  // ---- carried things
  const props = {};
  // treat (kneel-offer): a bone-shaped dog biscuit
  {
    const tf = union([[capsule([-0.018, 0, 0], [0.018, 0, 0], 0.007), 0], [sphere([-0.024, 0, 0.007], 0.008), 0.004], [sphere([-0.024, 0, -0.007], 0.008), 0.004], [sphere([0.024, 0, 0.007], 0.008), 0.004], [sphere([0.024, 0, -0.007], 0.008), 0.004]]);
    const sc = (x, y, z) => tf(x, y / 0.7, z);
    const g = blob(sc, [0, 0, 0], { w: 16, h: 10 });
    const treat = new THREE.Mesh(g, color(P.brickOchre, 0.85)); treat.position.set(0.0, 0.0, 0.03); treat.rotation.set(0, 0.4, 0);
    treat.visible = false; hands.r.add(treat); props.treat = treat;
  }
  if (lk.acc.tote) {
    const t = new THREE.Group();
    const bagG = blob(roundBox([0, -0.2, 0], [0.13, 0.13, 0.025], 0.02), [0, -0.2, 0], { w: 24, h: 12, tile: 0.2 });
    paint(bagG, (x, y, z, nx, ny, nz) => { let c = L(P.apronWhite).lerp(L(P.khaki), 0.25); const st = sstep(0.02, 0.0, Math.abs(y + 0.18)) * 0; c = mixc(c, L(P.coatTeal), sstep(0.012, 0.006, Math.abs(y + 0.24)) * 0.9 + st); c = mixc(c, cFlour, dust(x, y, z, 0.4)); return soft(shade(c, ny), CLOTH_GAIN); });
    const bm = new THREE.Mesh(bagG, MT.cloth); bm.castShadow = true; t.add(bm);
    for (const sx of [1, -1]) {
      const hdl = tube([[0.07 * sx, -0.075, 0.0], [0.05 * sx, 0.01, 0.0], [0, 0.03, 0.0], [-0.0, 0.03, 0.0]], () => 0.006, { radial: 6, perSeg: 6, side: [0, 0, 1], cap: 1, tile: 0.1 });
      hdl.deleteAttribute("chainS"); paint(hdl, () => soft(L(P.khaki), CLOTH_GAIN));
      t.add(new THREE.Mesh(hdl, MT.cloth));
    }
    t.rotation.y = Math.PI / 2; t.position.set(0, 0.0, 0.0);
    hands.l.add(t); props.tote = t;
  }
  if (lk.acc.bag && !lk.acc.umbrella) {
    const t = new THREE.Group();
    const hex = vary([P.ramp("brickBrown", 7)[2], P.furBlack, P.coatRust, P.khaki][Math.floor(rnd() * 4)], rnd);
    const g = blob(roundBox([0, -0.11, 0], [0.09, 0.06, 0.03], 0.02), [0, -0.11, 0], { w: 20, h: 10 });
    paint(g, (x, y, z, nx, ny) => soft(shade(L(hex), ny, 0.2)));
    t.add(new THREE.Mesh(g, MT.shoe));
    const hdl = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.005, 6, 16, Math.PI), color(hex, 0.5)); hdl.position.y = -0.03; t.add(hdl);
    t.rotation.y = Math.PI / 2; hands.l.add(t); props.bag = t;
  }
  if (lk.acc.umbrella) {
    const u = new THREE.Group(); u.name = "umbrella";
    const prof = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; prof.push(new THREE.Vector2(Math.max(0.004, Math.sin(t * Math.PI / 2) * 0.52), 0.6 + Math.cos(t * Math.PI / 2) * 0.19)); }
    const can = new THREE.LatheGeometry(prof, 32);
    const p = can.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), r = Math.hypot(x, z), a = Math.atan2(x, z); p.setY(i, p.getY(i) - 0.035 * (1 - Math.abs(Math.cos(a * 4))) * (r / 0.52) ** 2); }
    can.computeVertexNormals();
    const cm = new THREE.Mesh(can, color(lk.acc.umbrella, 0.55, { side: THREE.DoubleSide })); cm.castShadow = true; u.add(cm);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.82, 6).translate(0, 0.41, 0), MT.metal); u.add(shaft);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 6, 12, Math.PI).rotateZ(Math.PI), MT.dark); handle.position.set(0.03, 0.0, 0); u.add(handle);
    u.position.set(0, 0.0, 0.0); u.rotation.set(1.95, 0, -0.12); // the carry pose tips the hand back; this stands the shaft up
    hands.l.add(u); props.umbrella = u;
  }
  if (who === "vega") {
    // catch-pole: aluminium shaft, grip, cable loop
    const pole = new THREE.Group(); pole.name = "catchPole";
    const shaftG = new THREE.CylinderGeometry(0.014, 0.012, 1.6, 10).rotateX(Math.PI / 2).translate(0, 0, 0.62);
    pole.add(new THREE.Mesh(shaftG, MT.metal));
    const gripG = new THREE.CylinderGeometry(0.018, 0.018, 0.3, 10).rotateX(Math.PI / 2).translate(0, 0, -0.05);
    pole.add(new THREE.Mesh(gripG, MT.dark));
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.006, 6, 24), color(P.trimCharcoal, 0.4)); loop.position.set(0, -0.08, 1.48); loop.rotation.x = 0.3; pole.add(loop);
    pole.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    pole.rotation.x = 1.45; // hand is turned up by the carry pose; this leaves the tip low and forward
    pole.visible = false; hands.r.add(pole); props.pole = pole;
    const fl = new THREE.Group(); fl.name = "flashlight";
    fl.add(new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.014, 0.2, 10).rotateX(Math.PI / 2).translate(0, 0, 0.05), MT.dark));
    const lensMat = MT.lens;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.016, 14).translate(0, 0, 0.151), lensMat); fl.add(lens);
    const spot = new THREE.SpotLight(P.sunWarm, 6, 18, 0.32, 0.5, 1.6); spot.position.set(0, 0, 0.16); spot.target.position.set(0, -0.6, 4); fl.add(spot, spot.target);
    fl.visible = false; hands.l.add(fl); props.flashlight = fl;
  }

  // ------------------------------------------------------------------ animation
  const joints = { hips, spine, chest, neck, head };
  for (const s of ["l", "r"]) {
    joints["sh" + s] = arms[s].shoulder; joints["ua" + s] = arms[s].upper; joints["la" + s] = arms[s].lower; joints["ha" + s] = arms[s].hand;
    joints["ul" + s] = legs[s].upper; joints["ll" + s] = legs[s].lower; joints["ft" + s] = legs[s].foot;
  }
  joints.lidl = lids[0]; joints.lidr = lids[1];
  const poser = new Poser(joints, 8);
  const S = { t: 0, ph: 0, look: rnd() * 50, blink: 0, nextBlink: 1 + rnd() * 3, speed: 0 };
  const cat = (...os) => { const o = {}; for (const x of os) for (const k in x) o[k] = (o[k] || 0) + x[k]; return o; };
  const LID_OPEN = -1.15, LID_SHUT = 1.45, LID_REST = who === "errol" || who === "dennis" ? -0.5 : -0.72;
  const stoop = lk.stoop;
  const posture = () => ({ "spine.x": 0.04 + stoop * 0.12, "chest.x": 0.02 + stoop * 0.1, "neck.x": -0.04 - stoop * 0.08, "head.x": -0.02 - stoop * 0.1, "lidl.x": LID_REST, "lidr.x": LID_REST,
    "ual.z": 0.1, "uar.z": -0.1, "lal.x": -0.15, "lar.x": -0.15, "hal.y": -0.25, "har.y": 0.25, "hal.z": -0.05, "har.z": 0.05 });
  const glance = (amt = 1) => {
    const t = S.t;
    return { "head.y": (noise3(t * 0.2, S.look, 0) - 0.5) * 0.9 * amt, "head.x": (noise3(t * 0.17, S.look + 3, 1) - 0.5) * 0.25 * amt, "neck.y": (noise3(t * 0.2, S.look, 0) - 0.5) * 0.25 * amt };
  };
  const breathe = () => ({ "chest.x": Math.sin(S.t * 1.5) * 0.012, "shl.z": Math.sin(S.t * 1.5) * 0.008, "shr.z": -Math.sin(S.t * 1.5) * 0.008 });

  const idle = () => {
    const t = S.t, sway = Math.sin(t * 0.45);
    return cat(posture(), breathe(), glance(), {
      "hips.px": sway * 0.018, "hips.z": sway * 0.025, "spine.z": -sway * 0.02, "chest.z": -sway * 0.01,
      "ull.z": -sway * 0.025, "ulr.z": -sway * 0.025, "lll.x": Math.max(0, -sway) * 0.08, "llr.x": Math.max(0, sway) * 0.08,
      "ftl.z": sway * 0.02, "ftr.z": sway * 0.02,
    });
  };
  const legCycle = (p, run) => {
    const s = Math.sin(TAU * p);
    const A = run ? 0.62 : 0.4;
    const thigh = -A * s - (run ? 0.25 : 0.04);
    const sw = Math.max(0, Math.cos(TAU * (p - (run ? 0.92 : 0.95)))) ** (run ? 2 : 3);
    const knee = (run ? 0.25 : 0.06) + (run ? 1.5 : 0.7) * sw + 0.12 * Math.max(0, Math.cos(TAU * (p - 0.32))) ** 8;
    const foot = -0.18 * sw + 0.32 * Math.max(0, Math.cos(TAU * (p - 0.68))) ** 6 - (run ? 0.1 : 0);
    return [thigh, knee, foot];
  };
  const loco = (run) => () => {
    const ph = S.ph, s = Math.sin(TAU * ph), c2 = Math.cos(2 * TAU * ph);
    const [tl, kl, fl] = legCycle(ph, run), [tr, kr, fr] = legCycle(ph + 0.5, run);
    const g = lk.gait;
    const o = cat(posture(), {
      "ull.x": tl, "lll.x": kl, "ftl.x": fl, "ulr.x": tr, "llr.x": kr, "ftr.x": fr,
      "hips.py": (run ? 0.03 : 0.016) * c2 - (run ? 0.04 : 0.008), "hips.y": 0.09 * s * g, "hips.z": 0.035 * s * (fem ? 1.4 : 0.9), "hips.px": 0.012 * s,
      "spine.y": -0.05 * s, "chest.y": -0.08 * s * g, "chest.z": -0.02 * s, "neck.y": 0.06 * s, "head.y": 0.03 * s,
      "spine.x": run ? 0.12 : 0.03, "head.x": run ? -0.08 : -0.02,
      "ual.x": (run ? 0.75 : 0.36) * s * g, "uar.x": -(run ? 0.75 : 0.36) * s * g, "ual.z": 0.04, "uar.z": -0.04,
      "lal.x": run ? -1.35 : -0.18 - 0.22 * Math.max(0, -s), "lar.x": run ? -1.35 : -0.18 - 0.22 * Math.max(0, s),
      "ull.z": 0.0, "ulr.z": 0.0,
    });
    return o;
  };
  const walk = loco(false), run = loco(true);
  const crouch = () => cat({ "lidl.x": LID_REST, "lidr.x": LID_REST }, {
    "hips.py": -0.43, "hips.pz": -0.12, "hips.x": 0.0, "spine.x": 0.38, "chest.x": 0.2, "neck.x": -0.25, "head.x": -0.15,
    "ull.x": -1.75, "lll.x": 2.2, "ftl.x": -0.42, "ulr.x": -1.5, "llr.x": 2.15, "ftr.x": -0.62, "ull.z": 0.22, "ulr.z": -0.22,
    "ual.x": -0.55, "lal.x": -0.9, "ual.z": 0.25, "uar.x": -0.9, "lar.x": -0.3, "uar.z": -0.1, "har.x": 0.3,
  }, glance(0.3));
  const pet = () => {
    const c = Math.sin(S.t * 4.5);
    return cat(crouch(), { "uar.x": -0.75 + c * 0.1, "lar.x": -0.15 - c * 0.15, "har.x": 0.35 + c * 0.2, "uar.z": 0.05, "head.x": 0.15, "neck.x": 0.1, "head.z": 0.12 });
  };
  const wave = () => { const c = Math.sin(S.t * 7); return cat(idle(), { "uar.z": -2.45, "uar.x": -0.2, "lar.x": -0.3 - 0.0, "lar.z": c * 0.0, "lar.y": 0, "har.z": c * 0.35, "har.x": -0.1, "shr.z": -0.12, "head.z": 0.06 }); };
  const sit = () => cat(posture(), breathe(), glance(0.7), {
    "hips.py": -0.42, "hips.pz": -0.07, "spine.x": -0.06, "chest.x": 0.04,
    "ull.x": -1.5, "lll.x": 1.45, "ftl.x": 0.05, "ulr.x": -1.45, "llr.x": 1.4, "ftr.x": 0.05, "ull.z": 0.06, "ulr.z": -0.08,
    "ual.x": -0.22, "lal.x": -0.78, "uar.x": -0.2, "lar.x": -0.78, "hal.x": 0.3, "har.x": 0.3, "ual.z": -0.04, "uar.z": 0.04,
  });
  const talk = () => {
    const t = S.t, g1 = Math.sin(t * 2.3), g2 = Math.sin(t * 1.1 + 1);
    return cat(idle(), { "head.x": Math.sin(t * 3.1) * 0.05, "head.y": g2 * 0.15, "uar.x": -0.35 + g1 * 0.12, "lar.x": -1.1 + g1 * 0.2, "har.y": 0.4 + g2 * 0.3, "uar.z": -0.12, "ual.x": -0.15 + g2 * 0.06, "lal.x": -0.5 + g2 * 0.15 });
  };
  const point = () => cat(posture(), breathe(), { "uar.x": -1.45, "uar.z": 0.12, "lar.x": -0.05, "har.x": 0.05, "chest.y": -0.15, "neck.y": 0.05, "head.y": -0.1, "spine.y": -0.05, "ual.x": 0.05 });
  const kneel = () => cat({ "lidl.x": LID_REST, "lidr.x": LID_REST }, breathe(), {
    "hips.py": -0.43, "hips.pz": -0.06, "spine.x": 0.25, "chest.x": 0.12, "neck.x": -0.15, "head.x": 0.05, "head.z": 0.08,
    "ull.x": 0.05, "lll.x": 1.55, "ftl.x": 0.75, "ulr.x": -1.45, "llr.x": 1.45, "ftr.x": 0.0, "ulr.z": -0.06,
    "uar.x": -0.95, "lar.x": -0.25, "har.y": 1.3, "har.x": 0.15, "uar.z": 0.12, "ual.x": -0.4, "lal.x": -0.9, "ual.z": 0.08,
  });
  const lookAround = () => {
    const t = S.t, y = Math.sin(t * 0.7) * 0.75;
    return cat(idle(), { "head.y": y * 0.6, "neck.y": y * 0.35, "chest.y": y * 0.25, "head.x": -0.06 + Math.sin(t * 1.3) * 0.04, "ual.x": -0.2, "lal.x": -0.5, "hal.x": 0.1 });
  };
  const shoo = () => {
    const c = Math.sin(S.t * 6.5);
    return cat(posture(), { "spine.x": -0.06, "chest.x": 0.08, "head.x": 0.1, "uar.x": -0.85, "uar.z": -0.25 - 0.35 * c, "lar.x": -0.5 + 0.25 * c, "har.z": -0.4 * c, "ual.x": -0.6, "ual.z": 0.2 + 0.2 * c, "lal.x": -0.6, "hal.z": 0.3 * c, "ulr.x": -0.15, "llr.x": 0.1, "ull.x": 0.08 });
  };
  const POSES = { idle, walk, run, crouch, pet, wave, sit, talk, point, "kneel-offer": kneel, "look-around": lookAround, shoo };

  let time = 0, poleOn = false, flashOn = false;
  function update(dt, state = {}) {
    dt = Math.min(dt || 0, 0.1); time += dt;
    S.t = state.t != null ? state.t : time;
    let anim = state.anim || null;
    let speed = state.speed;
    if (speed == null) speed = anim === "walk" ? 1.35 : anim === "run" ? 3.6 : 0;
    S.speed = speed;
    const wRun = sstep(2.2, 2.9, speed);
    const cad = lerp(0.62 + speed * 0.22, 1.05 + speed * 0.08, wRun) / Math.max(0.8, lk.H / 1.72);
    S.ph += dt * (speed > 0.05 ? cad : 0);
    const targets = {};
    if (!anim || anim === "idle" || anim === "walk" || anim === "run") {
      const mv = sstep(0.05, 0.35, speed);
      targets.idle = 1 - mv; targets.walk = mv * (1 - wRun); targets.run = mv * wRun;
    } else targets[POSES[anim] ? anim : "idle"] = 1;
    if (state.snap) poser.started = false;
    poser.blend(dt, targets);
    const ch = poser.evaluate(POSES);
    if (props.tote || props.bag) ch["lal.x"] = Math.max(ch["lal.x"] || 0, -0.35); // a loaded hand hangs
    // umbrella holder: left forearm up, shaft vertical
    if (props.umbrella) { Object.assign(ch, { "ual.x": -0.18, "ual.z": 0.1, "lal.x": -1.62, "hal.x": 0.15, "hal.z": 0, "hal.y": -0.2 }); }
    if (props.pole && poleOn && !["kneel-offer", "pet", "wave", "point"].includes(anim)) { ch["uar.x"] = (ch["uar.x"] || 0) * 0.3 - 0.35; ch["lar.x"] = -0.7; ch["har.y"] = 0.0; }
    if (props.flashlight && flashOn && !props.umbrella) { ch["ual.x"] = (ch["ual.x"] || 0) * 0.3 - 0.75; ch["lal.x"] = -0.55; }
    // blink
    S.nextBlink -= dt;
    if (S.nextBlink < 0) { S.blink = 0.13; S.nextBlink = 2 + rnd() * 4; }
    if (S.blink > 0) { S.blink -= dt; const k = Math.sin(Math.PI * clamp(1 - S.blink / 0.13, 0, 1)); ch["lidl.x"] = lerp(ch["lidl.x"] || 0, LID_SHUT, k); ch["lidr.x"] = lerp(ch["lidr.x"] || 0, LID_SHUT, k); }
    poser.apply(ch);
    // treat shows while offering
    props.treat.visible = (poser.w.get("kneel-offer") || 0) > 0.5;
    // ponytail sway
    if (pony) {
      const bob = Math.cos(2 * TAU * S.ph) * sstep(0.1, 1, speed);
      pony.rotation.x = 0.15 + ponyS[0].step(dt, -0.1 * sstep(1, 4, speed), bob * 8);
      pony.rotation.z = ponyS[1].step(dt, 0, Math.sin(TAU * S.ph) * 4 * sstep(0.1, 1, speed));
    }
  }

  for (const o of [hips, spine, chest, hg]) consolidate(o);
  person.userData.rig = {
    hips, spine, chest, neck, head,
    shoulderL: arms.l.shoulder, shoulderR: arms.r.shoulder, upperArmL: arms.l.upper, upperArmR: arms.r.upper,
    lowerArmL: arms.l.lower, lowerArmR: arms.r.lower, handL: arms.l.hand, handR: arms.r.hand,
    upperLegL: legs.l.upper, upperLegR: legs.r.upper, lowerLegL: legs.l.lower, lowerLegR: legs.r.lower, footL: legs.l.foot, footR: legs.r.foot,
    arms, legs, gripL: hands.l, gripR: hands.r,
  };
  person.userData.who = who;
  person.userData.height = lk.H;
  person.userData.props = props;
  person.userData.setPole = (v) => { poleOn = !!v; if (props.pole) props.pole.visible = poleOn; };
  person.userData.setFlashlight = (v) => { flashOn = !!v; if (props.flashlight) props.flashlight.visible = flashOn; };
  person.userData.update = update;
  update(0, { anim: "idle" });
  return person;
}

/** z of the front surface of a field at (x, y), marching in from the front. */
function surfaceZ(f, x, y) {
  for (let z = 0.4; z > -0.2; z -= 0.002) if (f(x, y, z) < 0) return z;
  return 0;
}

// ------------------------------------------------------------------ gallery
const qs = () => { try { return new URLSearchParams(location.search); } catch { return new URLSearchParams(); } };
const item = (opts, extra) => () => {
  const p = createPerson(opts);
  const q = qs();
  if (extra) extra(p);
  if (q.get("pole")) p.userData.setPole(true);
  if (q.get("flash")) p.userData.setFlashlight(true);
  p.userData.update(0.016, { anim: q.get("anim") || "idle", t: 0, snap: true });
  const fj = q.get("focus") && p.userData.rig[q.get("focus")];
  if (fj && fj.isObject3D) {
    const hp = new THREE.Vector3(); p.updateMatrixWorld(true); fj.getWorldPosition(hp);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01)); m.visible = false;
    const m2 = m.clone(); m.position.set(hp.x - 3, hp.y - 3, hp.z - 3); m2.position.set(hp.x + 3, hp.y + 3, hp.z + 3); p.add(m, m2);
  }
  return p;
};
export const galleryItems = {
  maya: item({ who: "maya" }),
  lupe: item({ who: "lupe" }),
  vega: item({ who: "vega" }, (p) => { p.userData.setPole(true); }),
  dennis: item({ who: "dennis" }),
  errol: item({ who: "errol" }),
  ped1: item({ who: "generic", seed: 1 }),
  ped2: item({ who: "generic", seed: 2, umbrella: true }),
  ped3: item({ who: "generic", seed: 3, hair: "curly" }),
  ped4: item({ who: "generic", seed: 4, hair: "beanie", bag: true }),
  ped5: item({ who: "generic", seed: 5, hair: "bob" }),
  ped6: item({ who: "generic", seed: 6, hair: "bald" }),
};

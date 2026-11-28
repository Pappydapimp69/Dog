// palette.js — the game's colour system.
//
// Every colour in the game comes from here. Shading is never "the base colour
// made darker": each swatch is a designed ramp whose shadows drift toward
// cool violet-blue and whose highlights drift toward warm yellow (hue shifting,
// the painter's rule and the GPTBS "never generate raw RGB" lesson). Ramps are
// generated in HSL so one base colour yields a whole family that sits together.
//
// Pure data + math, no THREE: hex numbers out, Node-testable.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function hexToHsl(hex) {
  const r = ((hex >> 16) & 255) / 255, g = ((hex >> 8) & 255) / 255, b = (hex & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h * 360, s, l];
}

export function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
  const f = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  let r, g, b;
  if (s === 0) r = g = b = l;
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    r = f(p, q, h + 1 / 3); g = f(p, q, h); b = f(p, q, h - 1 / 3);
  }
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
}

/** Shift hue toward a target hue by `amt` (0..1) along the short way round. */
function towardHue(h, target, amt) {
  let d = ((target - h + 540) % 360) - 180;
  return h + d * amt;
}

/**
 * A hue-shifted ramp of `n` colours from deep shadow (index 0) to highlight
 * (index n-1), with the base near the middle. Shadows lean toward violet
 * (250°) and gain a little saturation; highlights lean toward warm yellow (55°)
 * and lose a little.
 */
export function ramp(base, n = 7, { spread = 0.55, shift = 0.22 } = {}) {
  const [h, s, l] = hexToHsl(base);
  const out = [];
  const mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    const t = (i - mid) / mid;                       // -1 .. 1
    const hh = t < 0 ? towardHue(h, 250, -t * shift) : towardHue(h, 55, t * shift * 0.8);
    const ss = s * (t < 0 ? 1 + -t * 0.18 : 1 - t * 0.22);
    const ll = t < 0 ? l * (1 + t * spread) : l + (1 - l) * t * spread * 0.7;
    out.push(hslToHex(hh, ss, ll));
  }
  return out;
}

/** Linear blend of two hex colours. */
export function mix(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}

/** Deterministic jitter of a colour (for variety among instances). */
export function vary(hex, rnd, { h = 8, s = 0.08, l = 0.07 } = {}) {
  const [hh, ss, ll] = hexToHsl(hex);
  return hslToHex(hh + (rnd() - 0.5) * 2 * h, ss + (rnd() - 0.5) * 2 * s, ll + (rnd() - 0.5) * 2 * l);
}

/** Small seeded PRNG (mulberry32) so every generated asset is reproducible. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- named swatches
// Base colours, grouped by what they paint. A ramp is built on demand: P.ramp("brickRed").

export const BASE = {
  // city
  asphalt: 0x3a3b42, asphaltWet: 0x2a2c35, laneYellow: 0xe8c24a, laneWhite: 0xe9e6dc,
  sidewalk: 0xa9a39a, curb: 0x8f8b86, concrete: 0x9a968f, concreteDark: 0x6b6a6e,
  brickRed: 0x9c4a36, brickBrown: 0x7a4b3a, brickOchre: 0xb98250, brickPlum: 0x6f4150,
  brickCream: 0xd8c3a0, stuccoSage: 0x93a385, stuccoTeal: 0x4f8a8b, stuccoRose: 0xc98f86,
  clapboardBlue: 0x7d9bb5, clapboardCream: 0xe4d6b5, clapboardGreen: 0x7f9a74,
  trimWhite: 0xefe9dd, trimCharcoal: 0x2f3036, roofSlate: 0x4a4e5a, roofTar: 0x34343a,
  roofShingle: 0x6a4d45, glassDay: 0x6f8ea6, glassNight: 0x1c2533, windowWarm: 0xffc46b,
  awningRed: 0xb8453a, awningGreen: 0x3f7656, awningBlue: 0x355e8c, awningMustard: 0xd1a03b,
  steel: 0x8d9299, steelDark: 0x4b5058, rust: 0x8a4b2a, chainLink: 0xa4aab0,
  blockPale: 0xc4c2ba, // painted concrete block (City Animal Services)
  // nature
  grass: 0x5f8f3e, grassDry: 0x93a050, grassDeep: 0x3f6b2e, dirt: 0x7b5a3e, cedarChips: 0x9a6a44,
  barkBrown: 0x5b4334, barkGray: 0x6e675f, leafGreen: 0x4f8a3a, leafLime: 0x86a840,
  leafOlive: 0x6b7f3a, leafAutumn: 0xc8752f, leafRed: 0xa6402e, leafGold: 0xd8a83a,
  flowerPink: 0xe27ca0, flowerYellow: 0xf2cf45, flowerViolet: 0x8a6cc9, water: 0x3f6f86,
  // characters
  furBrown: 0x8a5a36, furTan: 0xc49462, furCream: 0xe8d3b0, furGray: 0xa7a19a,
  furBlack: 0x2b2624, noseBlack: 0x1b1718, eyeDark: 0x24160f, tongue: 0xd8667a,
  skin1: 0xf2d0b5, skin2: 0xd9a57f, skin3: 0xb77b55, skin4: 0x8d5a3b, skin5: 0x5e3b28,
  hairBlack: 0x221c1a, hairBrown: 0x5a3a26, hairAuburn: 0x8b3f26, hairBlond: 0xd6b26a, hairGray: 0xb9b5ae,
  coatOlive: 0x5e6a3a, coatNavy: 0x2e3e5e, coatRust: 0xa4532d, coatPlum: 0x6a3d5e, coatTeal: 0x2f7a78,
  coatMustard: 0xc79b34, coatRed: 0xb03a35, coatGray: 0x6a6d73, denim: 0x45608a, khaki: 0xb2a07a,
  apronWhite: 0xf1ece2, uniformBlue: 0x3d5a80, flour: 0xf6f1e6,
  // light + sky
  sunWarm: 0xffe2b0, sunDawn: 0xffb36b, moonCool: 0x9fb6ff, sodium: 0xffa449, neonPink: 0xff5fa2,
  neonCyan: 0x5fe8ff, amberScent: 0xffb23e, errolScent: 0x8fb8ff, parkScent: 0x7fe08a,
  questGold: 0xffcf4a, questTeal: 0x4fe3c4,
  // street furniture + props (props.js)
  hydrantRed: 0xb3352c, hydrantYellow: 0xdcae37, mailBlue: 0x2c4c86, ironBlack: 0x2a2b30, ironGreen: 0x2f4a3e,
  brass: 0xb38b45, chrome: 0xc4c8ce, rubber: 0x232326, plasticGreen: 0x2f5b3e, plasticBlack: 0x2b2c30,
  dumpsterGreen: 0x3a5f4c, galvanized: 0x9ea4a8, signalYellow: 0xc99d2c, lensRed: 0xff3a2a, lensAmber: 0xffaa2a,
  lensGreen: 0x40f0a0, cardboard: 0xae8656, paperWhite: 0xe8e3d4, bone: 0xe5dac0, appleFlesh: 0xe2cf92,
  appleRed: 0xa8352c, breadCrust: 0xb4723a, breadCrumb: 0xe9d3a3, kibble: 0x7a4a2a, tennisFelt: 0xcfe048,
  terracotta: 0xb0613f, woodPale: 0xc9a57a, woodGray: 0x8f877c, soil: 0x4a3626, porcelain: 0xe8e6df,
  // vehicles (vehicles.js)
  carRed: 0x9c2f2c, carBlue: 0x33557f, carSilver: 0xa9aeb4, carGreen: 0x46664f, carBeige: 0xc8b28a,
  carCharcoal: 0x3b3e45, taxiYellow: 0xe6b12c, vanWhite: 0xe6e6e1, headWhite: 0xfff2d6, tailRed: 0xff2a20,
  sirenRed: 0xff2a3a, sirenBlue: 0x2a6bff, plateWhite: 0xeceae2,
};

const _rampCache = new Map();
export const P = {
  ...BASE,
  /** ramp("brickRed", 7)[i] */
  ramp(name, n = 7, opts) {
    const key = name + ":" + n + ":" + JSON.stringify(opts || {});
    if (!_rampCache.has(key)) _rampCache.set(key, ramp(typeof name === "number" ? name : BASE[name], n, opts));
    return _rampCache.get(key);
  },
};

/** The CSS form of a hex number. */
export const css = (hex) => "#" + hex.toString(16).padStart(6, "0");

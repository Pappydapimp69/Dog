// textures.js — procedural surface textures painted on canvases at load.
//
// Every surface gets a colour map (sRGB) and a matching grayscale bump map so
// lighting picks out mortar lines, board edges and cracks. Colours come from
// palette ramps, never from darkening by hand. Textures are cached by key and
// generated once; all are seeded so they look the same every load.

import * as THREE from "three";
import { P, css, rng, mix, vary } from "./palette.js";

const cache = new Map();
let maxAniso = 8;
export function setMaxAnisotropy(n) { maxAniso = n; }

function canvas(w, h = w) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")];
}

function toTex(c, { srgb = true, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// value noise on a lattice, tileable at `period`
function noise2(seed, period) {
  const r = rng(seed);
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x, y) => g[((y % period + period) % period) * period + ((x % period + period) % period)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
function fbm(seed, size, octaves = 4, base = 8) {
  const ns = []; for (let o = 0; o < octaves; o++) ns.push(noise2(seed + o * 101, base << o));
  return (px, py) => {
    let v = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < octaves; o++) {
      const f = (base << o) / size;
      v += ns[o](px * f, py * f) * amp; tot += amp; amp *= 0.5;
    }
    return v / tot;
  };
}

/** Paint a noise field pixel-by-pixel through a colour function. */
function paint(ctx, w, h, fn) {
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = fn(x, y);
    const i = (y * w + x) * 4;
    d[i] = (c >> 16) & 255; d[i + 1] = (c >> 8) & 255; d[i + 2] = c & 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
const grayHex = (v) => { const g = Math.max(0, Math.min(255, Math.round(v * 255))); return (g << 16) | (g << 8) | g; };
/** Pick from a ramp by a 0..1 value. */
const pick = (r, v) => r[Math.max(0, Math.min(r.length - 1, Math.round(v * (r.length - 1))))];

function pair(key, size, colourFn, bumpFn, repeat) {
  if (cache.has(key)) return cache.get(key);
  const [c1, x1] = canvas(size); paint(x1, size, size, colourFn);
  const [c2, x2] = canvas(size); paint(x2, size, size, bumpFn);
  const out = { map: toTex(c1, { repeat }), bump: toTex(c2, { srgb: false, repeat }) };
  cache.set(key, out);
  return out;
}

// ------------------------------------------------------------------ surfaces

export function asphalt(wet = false) {
  const S = 512, n = fbm(11, S, 5, 8), fine = noise2(12, 256);
  const r = P.ramp(wet ? "asphaltWet" : "asphalt", 9, { spread: 0.35 });
  return pair("asphalt" + wet, S,
    (x, y) => {
      const v = n(x, y) * 0.7 + fine(x * 0.9, y * 0.9) * 0.3;
      let c = pick(r, 0.25 + v * 0.5);
      const s = fine(x * 3.1, y * 3.1);
      if (s > 0.86) c = pick(r, 0.85);          // pale aggregate
      else if (s < 0.1) c = pick(r, 0.08);      // dark tar flecks
      return c;
    },
    (x, y) => grayHex(0.4 + fine(x * 3.1, y * 3.1) * 0.4 + n(x, y) * 0.2));
}

export function sidewalk() {
  const S = 512, n = fbm(21, S, 4, 4), fine = noise2(22, 256), slab = 128;
  const r = P.ramp("sidewalk", 9, { spread: 0.3 });
  const rs = rng(23); const tint = []; for (let i = 0; i < 16; i++) tint.push(rs() * 0.18 - 0.09);
  return pair("sidewalk", S,
    (x, y) => {
      const gx = x % slab, gy = y % slab;
      if (gx < 3 || gy < 3) return pick(r, 0.22);  // joints
      const k = (Math.floor(x / slab) + Math.floor(y / slab) * 4) % 16;
      const v = 0.5 + tint[k] + (n(x, y) - 0.5) * 0.35 + (fine(x * 2, y * 2) - 0.5) * 0.12;
      return pick(r, v);
    },
    (x, y) => {
      const gx = x % slab, gy = y % slab;
      if (gx < 3 || gy < 3) return grayHex(0.15);
      return grayHex(0.6 + (fine(x * 2, y * 2) - 0.5) * 0.25);
    });
}

export function brick(base = "brickRed") {
  const S = 512, bw = 64, bh = 24, m = 3;
  const r = P.ramp(base, 9), mortar = P.ramp("concrete", 5);
  const n = fbm(31, S, 3, 16), rs = rng(base.length * 7 + 3);
  const tones = []; for (let i = 0; i < 512; i++) tones.push(0.3 + rs() * 0.45);
  return pair("brick:" + base, S,
    (x, y) => {
      const row = Math.floor(y / bh), off = (row % 2) * (bw / 2);
      const bx = (x + off) % bw, by = y % bh;
      if (bx < m || by < m) return pick(mortar, 0.45 + n(x, y) * 0.3);
      const id = (Math.floor((x + off) / bw) + row * 9) % tones.length;
      const edge = Math.min(bx - m, bw - bx, by - m, bh - by) < 3 ? -0.08 : 0;
      return pick(r, tones[id] + (n(x * 2, y * 2) - 0.5) * 0.25 + edge);
    },
    (x, y) => {
      const row = Math.floor(y / bh), off = (row % 2) * (bw / 2);
      const bx = (x + off) % bw, by = y % bh;
      if (bx < m || by < m) return grayHex(0.1);
      return grayHex(0.65 + (n(x * 3, y * 3) - 0.5) * 0.3);
    });
}

export function clapboard(base = "clapboardBlue") {
  const S = 256, bh = 32;
  const r = P.ramp(base, 9, { spread: 0.4 }), n = fbm(41, S, 3, 8), grain = noise2(42, 64);
  return pair("clap:" + base, S,
    (x, y) => {
      const by = y % bh;
      const shade = by < 4 ? 0.12 : by < 8 ? 0.35 : 0.55 + (by / bh) * 0.12;
      return pick(r, shade + (grain(x * 0.05, y * 0.6) - 0.5) * 0.12 + (n(x, y) - 0.5) * 0.15);
    },
    (x, y) => { const by = y % bh; return grayHex(by < 4 ? 0.05 : 0.3 + (by / bh) * 0.6); });
}

export function stucco(base = "stuccoSage") {
  const S = 256, n = fbm(51, S, 5, 8), fine = noise2(52, 128);
  const r = P.ramp(base, 9, { spread: 0.3 });
  return pair("stucco:" + base, S,
    (x, y) => pick(r, 0.42 + (n(x, y) - 0.5) * 0.35 + (fine(x * 2, y * 2) - 0.5) * 0.1),
    (x, y) => grayHex(0.5 + (fine(x * 2, y * 2) - 0.5) * 0.5));
}

export function concrete() {
  const S = 256, n = fbm(61, S, 5, 4), fine = noise2(62, 128);
  const r = P.ramp("concrete", 9, { spread: 0.35 });
  return pair("concrete", S,
    (x, y) => pick(r, 0.45 + (n(x, y) - 0.5) * 0.5 + (fine(x * 3, y * 3) - 0.5) * 0.08),
    (x, y) => grayHex(0.5 + (fine(x * 3, y * 3) - 0.5) * 0.4));
}

export function grass() {
  const S = 512, n = fbm(71, S, 5, 4), blade = noise2(72, 256), clump = fbm(73, S, 3, 8);
  const r = P.ramp("grass", 11, { spread: 0.5 }), dry = P.ramp("grassDry", 7);
  return pair("grass", S,
    (x, y) => {
      const v = n(x, y), b = blade(x * 1.7, y * 0.6);
      let c = pick(r, 0.25 + v * 0.45 + (b - 0.5) * 0.35);
      if (clump(x, y) > 0.68) c = mix(c, pick(dry, 0.5 + (b - 0.5) * 0.4), 0.45);
      return c;
    },
    (x, y) => grayHex(0.3 + blade(x * 1.7, y * 0.6) * 0.6));
}

export function cedarChips() {
  const S = 256, n = fbm(81, S, 3, 8), chip = noise2(82, 64), chip2 = noise2(83, 96);
  const r = P.ramp("cedarChips", 9);
  return pair("chips", S,
    (x, y) => {
      const a = chip(x * 0.35 + chip2(x * 0.2, y * 0.2) * 3, y * 0.9);
      return pick(r, 0.15 + a * 0.75 + (n(x, y) - 0.5) * 0.2);
    },
    (x, y) => grayHex(chip(x * 0.35 + chip2(x * 0.2, y * 0.2) * 3, y * 0.9)));
}

export function dirt() {
  const S = 256, n = fbm(91, S, 5, 4), fine = noise2(92, 128);
  const r = P.ramp("dirt", 9);
  return pair("dirt", S,
    (x, y) => { let v = 0.4 + (n(x, y) - 0.5) * 0.5; const f = fine(x * 4, y * 4); if (f > 0.85) v += 0.3; return pick(r, v); },
    (x, y) => grayHex(0.4 + fine(x * 4, y * 4) * 0.5));
}

export function wood(base = "barkBrown", plank = 64) {
  const S = 256, grain = noise2(101, 64), n = fbm(102, S, 3, 4);
  const r = P.ramp(base, 9, { spread: 0.45 });
  return pair("wood:" + base + plank, S,
    (x, y) => {
      const py = y % plank;
      if (py < 2) return pick(r, 0.05);
      const g = grain(x * 0.04 + n(x, y) * 2, y * 0.5);
      return pick(r, 0.35 + (g - 0.5) * 0.45 + (Math.floor(y / plank) % 3) * 0.05);
    },
    (x, y) => { const py = y % plank; return grayHex(py < 2 ? 0 : 0.4 + grain(x * 0.04, y * 0.5) * 0.4); });
}

export function shingles(base = "roofShingle") {
  const S = 256, sw = 32, sh = 20;
  const r = P.ramp(base, 9), n = fbm(111, S, 3, 8), rs = rng(112);
  const tones = []; for (let i = 0; i < 200; i++) tones.push(0.25 + rs() * 0.4);
  return pair("shingle:" + base, S,
    (x, y) => {
      const row = Math.floor(y / sh), off = (row % 2) * sw / 2, sx = (x + off) % sw, sy = y % sh;
      if (sx < 2) return pick(r, 0.05);
      const t = tones[(Math.floor((x + off) / sw) + row * 13) % tones.length];
      return pick(r, t + (sy / sh) * 0.2 - (sy > sh - 3 ? 0.2 : 0) + (n(x, y) - 0.5) * 0.15);
    },
    (x, y) => { const sy = y % sh; return grayHex(0.2 + (sy / sh) * 0.7); });
}

export function bark(base = "barkBrown") {
  const S = 256, n = fbm(121, S, 4, 4), ridge = noise2(122, 64);
  const r = P.ramp(base, 9, { spread: 0.5 });
  return pair("bark:" + base, S,
    (x, y) => { const v = ridge(x * 0.18, y * 0.03 + n(x, y) * 3); return pick(r, 0.15 + v * 0.7); },
    (x, y) => grayHex(ridge(x * 0.18, y * 0.03 + n(x, y) * 3)));
}

/** Fur: soft directional strands; tinted per-vertex so one map serves every coat. */
export function fur() {
  const S = 256, strand = noise2(131, 128), n = fbm(132, S, 3, 8);
  return pair("fur", S,
    (x, y) => grayHex(0.78 + (strand(x * 0.9, y * 0.12) - 0.5) * 0.35 + (n(x, y) - 0.5) * 0.12),
    (x, y) => grayHex(0.3 + strand(x * 0.9, y * 0.12) * 0.6));
}

/** Cloth weave, grayscale, tinted by material colour. */
export function cloth() {
  const S = 128, n = noise2(141, 64);
  return pair("cloth", S,
    (x, y) => grayHex(0.82 + ((x % 4 < 2) !== (y % 4 < 2) ? 0.06 : -0.04) + (n(x * 0.5, y * 0.5) - 0.5) * 0.12),
    (x, y) => grayHex(((x % 4 < 2) !== (y % 4 < 2)) ? 0.7 : 0.3));
}

/** A painted sign: text on a coloured board, returned as a single sRGB texture. */
export function signTexture(text, { bg = P.awningGreen, fg = P.trimWhite, w = 512, h = 128, font = "bold 72px Georgia, serif", border = true } = {}) {
  const key = "sign:" + text + bg + fg + w + h + font;
  if (cache.has(key)) return cache.get(key);
  const [c, x] = canvas(w, h);
  const g = x.createLinearGradient(0, 0, 0, h);
  const rr = P.ramp(bg, 5);
  g.addColorStop(0, css(rr[3])); g.addColorStop(1, css(rr[1]));
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  if (border) { x.strokeStyle = css(fg); x.lineWidth = 6; x.strokeRect(10, 10, w - 20, h - 20); }
  x.fillStyle = css(fg); x.font = font; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(text, w / 2, h / 2 + 4);
  const t = toTex(c); t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  cache.set(key, t);
  return t;
}

/** Radial soft dot for particles and glows. */
export function glowDot(size = 64) {
  const key = "glow" + size;
  if (cache.has(key)) return cache.get(key);
  const [c, x] = canvas(size);
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.3, "rgba(255,255,255,0.6)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

/** Lit-window pattern for distant buildings (emissive map). */
export function windowGrid(seed = 1, cols = 8, rows = 16, litChance = 0.35) {
  const key = "wg" + seed + cols + rows + litChance;
  if (cache.has(key)) return cache.get(key);
  const W = 256, H = 512, [c, x] = canvas(W, H), r = rng(seed);
  x.fillStyle = "#000"; x.fillRect(0, 0, W, H);
  const cw = W / cols, ch = H / rows;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    if (r() > litChance) continue;
    const warm = r() < 0.8;
    x.fillStyle = warm ? css(vary(P.windowWarm, r, { l: 0.1 })) : css(0x9fd0ff);
    x.fillRect(i * cw + cw * 0.2, j * ch + ch * 0.18, cw * 0.6, ch * 0.62);
  }
  const t = toTex(c);
  cache.set(key, t);
  return t;
}

export { vary };

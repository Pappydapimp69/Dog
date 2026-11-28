// map.js — the neighbourhood, as data.
//
// One hand-planned map replaces the old fenced square with a ring road. It is
// built around the story's places and the routes between them, so every beat
// travels through somewhere the player already knows:
//
//   Delancey Ave (E–W, north)  ── the rail underpass on the east edge, where
//                                 the game opens, and City Animal Services.
//   Wren St      (E–W, south)  ── 44 Wren (Maya's stoop) and, at the Grand St
//                                 corner, Marigold Bakery.
//   Peralta St   (N–S, west)   ── Errol's clapboard house, facing the dog run.
//   Grand St     (N–S, east)   ── the laundromat; the first trail turns here.
//   The central block between them has a service alley (dumpsters, the warm
//   dryer vent) — the first night's food and warmth.
//
// Coordinates are metres, x east, z south. Building fronts face the street.
// Pure data and maths: no THREE, Node-testable.

import { rng } from "../art/palette.js";

export const ROAD_W = 12;          // carriageway, two lanes each way
export const WALK_W = 4;           // sidewalk
export const EDGE = ROAD_W / 2 + WALK_W;   // centre-line to property line

export const STREETS = {
  delancey: { axis: "x", at: -45, from: -175, to: 175, name: "Delancey Ave" },
  wren:     { axis: "x", at: 35,  from: -175, to: 175, name: "Wren St" },
  peralta:  { axis: "z", at: -55, from: -150, to: 150, name: "Peralta St" },
  grand:    { axis: "z", at: 45,  from: -150, to: 150, name: "Grand St" },
};

/** Playable bounds (the camera sees further; the dog cannot go further). */
export const BOUNDS = { x0: -128, x1: 112, z0: -100, z1: 100 };

// rail viaduct along the east edge, crossing Delancey
export const RAIL_X = 104;

// the dog run, west of Peralta
export const PARK = { x0: -124, x1: -67, z0: -38, z1: 26 };
export const PARK_GATE = { x: -67, z: -10 };          // double gate on the Peralta side
export const BENCH = { x: -71.5, z: -4.5, rot: -Math.PI / 2 };   // Errol's bench, just inside the gate
export const OAK = { x: -88, z: -2 };
export const PAVILION = { x: -105, z: 12 };
export const FENCE_CORNER = { x: -67.5, z: 24.5 };      // "his corner of the fence", south-east

// alley through the central block
export const ALLEY = { z: -6, half: 4, x0: -45, x1: 35 };

/** Story places: where each location's beats are staged. */
export const PLACES = {
  "delancey-underpass": { x: RAIL_X, z: -45, r: 10, label: "Delancey Underpass" },
  "delancey-blocks": { x: 0, z: -6, r: 40, label: "The Delancey Blocks" },
  "wren-street-stoop": { x: 2, z: 43.2, r: 4, label: "44 Wren Street", face: { x: 2, z: 47 } },
  "marigold-bakery": { x: 62, z: 43.4, r: 5, label: "Marigold Bakery" },
  "errol-house": { x: -43.5, z: -17, r: 5, label: "12 Peralta Street" },
  "peralta-dog-run": { x: PARK_GATE.x - 4, z: PARK_GATE.z, r: 8, label: "Peralta Street Dog Run" },
  "city-animal-services": { x: -8, z: -56.4, r: 5, label: "City Animal Services" },
  // gameplay spots
  "dryer-vent": { x: 28.5, z: -8.4, r: 2.2, label: "Laundromat dryer vent" },
  "alley-dumpster": { x: -6, z: -7.6, r: 2.4, label: "Alley dumpster" },
  "bakery-vent": { x: 52.6, z: 56, r: 2.2, label: "Bakery vent" },
  "curb": { x: -48.8, z: -20, r: 3, label: "Errol's curb" },
};

// ---------------------------------------------------------------- buildings
// Special buildings are placed by hand; every other frontage is filled with
// seeded row houses so the streets read as continuous city blocks.

const SPECIAL = [
  // type, x, z, facing (unit dir the FRONT looks toward), extra args, frontage width
  { type: "wrenStreet44", x: 2, z: 51, face: "n", w: 8 },
  { type: "bakery", x: 62, z: 54, face: "n", w: 16 },
  { type: "laundromat", x: 27, z: -16, face: "e", w: 12 },
  { type: "grocery", x: 27, z: 4.5, face: "e", w: 12 },
  { type: "clapboardHouse", x: -35, z: -17, face: "w", w: 14, args: { color: "clapboardBlue", forSale: true, sagging: true, seed: 12 } },
  { type: "clapboardHouse", x: -35, z: 6, face: "w", w: 13, args: { color: "clapboardCream", seed: 14 } },
  { type: "animalServices", x: -8, z: -70, face: "s", w: 26 },
];

const FACE = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
export const rotFor = (face) => { const [dx, dz] = FACE[face]; return Math.atan2(dx, dz); };

const FACADES = ["brick:brickRed", "brick:brickBrown", "brick:brickOchre", "brick:brickPlum", "brick:brickCream", "stucco:stuccoSage", "stucco:stuccoRose", "stucco:stuccoTeal"];
const STORES = [
  { name: "PHARMACY", awning: "awningBlue" }, { name: "HARDWARE", awning: "awningMustard" },
  { name: "BOOKS", awning: "awningGreen" }, { name: "PIZZA", awning: "awningRed" },
  { name: "FLOWERS", awning: "awningGreen" }, { name: "TAILOR", awning: "awningBlue" },
  { name: "BARBER", awning: "awningRed" }, { name: "NOODLES", awning: "awningMustard" },
];

/**
 * A run of frontage from (x0,z0) to (x1,z1) whose fronts face `face`.
 * Fills it with row houses of seeded widths, skipping `skip` intervals
 * (measured along the run) that hold special buildings.
 */
function frontage(out, x0, z0, x1, z1, face, seed, { skip = [], depth = 12, storeChance = 0.35 } = {}) {
  const r = rng(seed);
  const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
  const [fx, fz] = FACE[face];
  let s = 0;
  while (s < len - 5) {
    const hit = skip.find(([a, b]) => s >= a - 0.01 && s < b);
    if (hit) { s = hit[1]; continue; }
    let w = 7 + Math.floor(r() * 4);
    const nextSkip = skip.filter(([a]) => a > s).sort((p, q) => p[0] - q[0])[0];
    const limit = nextSkip ? nextSkip[0] : len;
    if (s + w > limit) w = limit - s;
    if (w < 5) { s += w; continue; }
    const c = s + w / 2;
    const store = r() < storeChance;
    const st = STORES[Math.floor(r() * STORES.length)];
    out.push({
      type: "rowHouse",
      x: x0 + ux * c - fx * depth / 2, z: z0 + uz * c - fz * depth / 2, rot: rotFor(face),
      args: {
        w: w - 0.05, d: depth, floors: 2 + Math.floor(r() * 3),
        facade: FACADES[Math.floor(r() * FACADES.length)],
        ground: store ? "store" : r() < 0.15 ? "shuttered" : "stoop",
        store: store ? { name: st.name, awning: st.awning } : undefined,
        fireEscape: r() < 0.25, seed: Math.floor(r() * 1e6),
      },
      w, d: depth,
    });
    s += w;
  }
}

/** All building placements, deterministic. */
export function buildings() {
  const out = [];
  for (const b of SPECIAL) out.push({ ...b, rot: rotFor(b.face), args: b.args || {} });
  const E = EDGE;
  const D = STREETS.delancey.at, W = STREETS.wren.at, Pe = STREETS.peralta.at, G = STREETS.grand.at;
  // central block (Peralta..Grand, Delancey..Wren); corners trimmed so rows don't overlap
  // north side faces Delancey
  frontage(out, Pe + E, D + E, G - E, D + E, "n", 101, { depth: 12, skip: [] });
  // south side faces Wren
  frontage(out, Pe + E, W - E, G - E, W - E, "s", 102, { depth: 12 });
  // east side faces Grand: laundromat and grocery are special; fill the rest
  frontage(out, G - E, D + E + 12, G - E, W - E - 12, "e", 103, { depth: 12, skip: [[0, 34]] });
  // west side (Peralta) is Errol's row of clapboard houses: special only
  // the block south of Wren, facing north onto Wren (44 Wren and the bakery are special)
  frontage(out, Pe + E, W + E, G - E, W + E, "n", 104, { depth: 14, skip: [[43, 51]] });
  frontage(out, G + E + 18, W + E, RAIL_X - 8, W + E, "n", 105, { depth: 14 });
  // north of Delancey: the animal-services lot is special; rows either side
  frontage(out, Pe + E, D - E, -23, D - E, "s", 106, { depth: 14, storeChance: 0.2 });
  frontage(out, 7, D - E, G - E, D - E, "s", 107, { depth: 14 });
  frontage(out, G + E, D - E, RAIL_X - 8, D - E, "s", 108, { depth: 14 });
  // east of Grand between the streets, facing Grand
  frontage(out, G + E, D + E, G + E, W - E, "w", 109, { depth: 14 });
  // west of Peralta, outside the park: north and south of it
  frontage(out, Pe - E, D + E, Pe - E, PARK.z0 - 4, "w", 110, { depth: 12 }); // short
  frontage(out, Pe - E, W + E, Pe - E, BOUNDS.z1 + 10, "e", 111, { depth: 12 });
  frontage(out, Pe - E, D - E, Pe - E, BOUNDS.z0 - 10, "e", 112, { depth: 12 });
  frontage(out, Pe - E, PARK.z1 + 4, Pe - E, W - E, "e", 113, { depth: 10 });
  // east of Grand, south of Wren and north of Delancey, facing Grand
  frontage(out, G + E, W + E, G + E, BOUNDS.z1 + 10, "w", 114, { depth: 14, skip: [[0, 18]] });
  frontage(out, G + E, D - E, G + E, BOUNDS.z0 - 10, "w", 115, { depth: 14 });
  frontage(out, G - E, D - E, G - E, BOUNDS.z0 - 10, "e", 116, { depth: 14 });
  frontage(out, G - E, W + E, G - E, BOUNDS.z1 + 10, "e", 117, { depth: 14 });
  // Delancey's south side and Wren's north side east of Grand (the first trail runs past these)
  frontage(out, G + E + 14, D + E, RAIL_X - 6, D + E, "n", 120, { depth: 12 });
  frontage(out, G + E + 14, W - E, RAIL_X - 6, W - E, "s", 121, { depth: 12 });
  // the far side of Peralta north/south of the blocks
  frontage(out, Pe + E, D - E, Pe + E, BOUNDS.z0 - 10, "w", 118, { depth: 12 });
  frontage(out, Pe + E, W + E, Pe + E, BOUNDS.z1 + 10, "w", 119, { depth: 12 });
  // drop row houses that collide with special buildings
  const specials = out.filter((b) => b.type !== "rowHouse");
  return out.filter((b) => b.type !== "rowHouse" || !specials.some((s) => Math.abs(s.x - b.x) < (s.w + b.w) / 2 - 0.5 && Math.abs(s.z - b.z) < 9));
}

// ---------------------------------------------------------------- props

export function props() {
  const out = [];
  const r = rng(77);
  const put = (type, x, z, rot = 0, args = {}) => out.push({ type, x, z, rot, args });
  const E = EDGE, lampOff = ROAD_W / 2 + 0.7;
  // street lamps along every street, both sides, alternating
  for (const [key, s] of Object.entries(STREETS)) {
    for (let t = s.from + 8; t < s.to - 8; t += 22) {
      for (const side of [-1, 1]) {
        const tt = t + (side > 0 ? 11 : 0);
        const x = s.axis === "x" ? tt : s.at + side * lampOff;
        const z = s.axis === "x" ? s.at + side * lampOff : tt;
        if (nearCrossing(x, z, 14)) continue;
        if (!inView(x, z)) continue;
        const rot = s.axis === "x" ? (side < 0 ? 0 : Math.PI) : (side < 0 ? Math.PI / 2 : -Math.PI / 2);
        put("streetLamp", x, z, rot, { style: key === "wren" || key === "peralta" ? "globe" : "cobra" });
      }
    }
  }
  // street trees along Peralta and Wren, in pits on the sidewalk
  for (let z = -95; z < 95; z += 13) {
    if (Math.abs(z - STREETS.delancey.at) < 14 || Math.abs(z - STREETS.wren.at) < 14) continue;
    put("tree", STREETS.peralta.at + E - 1.6, z + 5, 0, { species: "street", seed: 200 + z, size: 0.9 });
  }
  for (let x = -40; x < 100; x += 15) {
    if (Math.abs(x - STREETS.grand.at) < 14) continue;
    put("tree", x + 4, STREETS.wren.at - E + 1.6, 0, { species: "linden", seed: 300 + x, size: 0.85 });
  }
  // traffic lights at the four crossings
  for (const sx of [STREETS.peralta.at, STREETS.grand.at]) for (const sz of [STREETS.delancey.at, STREETS.wren.at]) {
    put("trafficLight", sx + ROAD_W / 2 + 1, sz + ROAD_W / 2 + 1, Math.PI);
    put("trafficLight", sx - ROAD_W / 2 - 1, sz - ROAD_W / 2 - 1, 0);
  }
  // hydrants, bins, mailboxes, news boxes along sidewalks near the story route
  const curbSpots = [
    ["hydrant", 80, STREETS.delancey.at + ROAD_W / 2 + 1], ["trashCan", 66, STREETS.delancey.at + ROAD_W / 2 + 1.2],
    ["trashCan", STREETS.grand.at - ROAD_W / 2 - 1.2, -20], ["hydrant", STREETS.grand.at - ROAD_W / 2 - 1, 6],
    ["trashCan", 30, STREETS.wren.at + ROAD_W / 2 + 1.2], ["mailbox", 12, STREETS.wren.at + ROAD_W / 2 + 1.1],
    ["newsBox", 40, STREETS.wren.at + ROAD_W / 2 + 1.1], ["hydrant", -12, STREETS.wren.at + ROAD_W / 2 + 1],
    ["trashCan", -30, STREETS.wren.at - ROAD_W / 2 - 1.2], ["hydrant", -20, STREETS.delancey.at + ROAD_W / 2 + 1],
    ["trashCan", 8, STREETS.delancey.at - ROAD_W / 2 - 1.2], ["bikeRack", 20, STREETS.delancey.at + ROAD_W / 2 + 1.6],
    ["trashCan", STREETS.peralta.at + ROAD_W / 2 + 1.2, 18], ["hydrant", STREETS.peralta.at + ROAD_W / 2 + 1, -30],
    ["trashCan", 90, STREETS.wren.at + ROAD_W / 2 + 1.2], ["newsBox", 52, STREETS.delancey.at + ROAD_W / 2 + 1.1],
  ];
  for (const [t, x, z] of curbSpots) put(t, x, z, 0);
  // the alley: dumpsters, crates, the laundromat's dryer vent, pallets
  put("dumpster", -6, -9.0, 0);
  put("dumpster", 12, -3.0, Math.PI);
  put("crate", -15, -8.8, 0.3); put("pallet", -20, -8.8, 0.1); put("cardboardBox", 4, -9.2, 0.5, { wet: true });
  put("dryerVent", PLACES["dryer-vent"].x, -9.95, 0);
  put("trashCan", 22, -2.7, 0); put("trashCan", -30, -9.3, 0);
  put("acUnit", -2, -2.6, Math.PI);
  // the underpass: the abandoned crate is part of the viaduct asset; add a few boxes
  put("cardboardBox", RAIL_X - 3, STREETS.delancey.at - 4.6, 0.2, { wet: true });
  // the bakery: its vent and the day-old rack are in the asset; a bin round the side
  put("trashCan", 51.5, 58, 0);
  // Errol's yard: the FOR SALE sign is in the house asset; dumpster in the drive
  put("dumpster", -43, -26.5, Math.PI / 2);
  put("tree", -42.5, -0.5, 0, { species: "maple", seed: 9, size: 0.95 });
  // the dog run
  put("tree", OAK.x, OAK.z, 0, { species: "oak", seed: 1, size: 1.1 });
  for (let i = 0; i < 9; i++) {
    const a = r() * Math.PI * 2, d = 10 + r() * 16;
    const x = OAK.x - 12 + Math.cos(a) * d, z = OAK.z + Math.sin(a) * d * 0.8;
    if (x < PARK.x0 + 4 || x > PARK.x1 - 4 || z < PARK.z0 + 4 || z > PARK.z1 - 4) continue;
    if (Math.hypot(x - PAVILION.x, z - PAVILION.z) < 9 || Math.hypot(x - OAK.x, z - OAK.z) < 9) continue;
    put("tree", x, z, 0, { species: r() < 0.5 ? "maple" : "linden", seed: 500 + i, size: 0.8 + r() * 0.3 });
  }
  put("bench", BENCH.x, BENCH.z, BENCH.rot, { plaque: true });
  put("bench", -96, -30, 0); put("bench", -118, -6, Math.PI / 2);
  put("waterBowl", -70, -14, 0);
  put("trashCan", -70.5, -16, 0);
  for (let i = 0; i < 6; i++) put("bush", PARK.x0 + 3 + r() * 10, PARK.z0 + 3 + i * 9, 0, { seed: 40 + i });
  put("flowerBed", PARK_GATE.x - 3, PARK_GATE.z - 8, 0, { w: 3, d: 1.4, seed: 3 });
  put("flowerBed", PARK_GATE.x - 3, PARK_GATE.z + 8, 0, { w: 3, d: 1.4, seed: 4 });
  // utility poles behind the rail line
  for (let z = -90; z < 95; z += 30) put("utilityPole", RAIL_X + 9, z, 0);
  return out;
}

/** The dog-run fence as segments (the gate gap is left open for the gate asset). */
export function fence() {
  const segs = [];
  const { x0, x1, z0, z1 } = PARK;
  const gate = PARK_GATE, gw = 3.2;
  const run = (ax, az, bx, bz) => segs.push({ ax, az, bx, bz });
  run(x0, z0, x1, z0); run(x0, z1, x1, z1); run(x0, z0, x0, z1);
  run(x1, z0, x1, gate.z - gw / 2); run(x1, gate.z + gw / 2, x1, z1);
  return segs;
}

// ---------------------------------------------------------------- queries

function nearCrossing(x, z, r) {
  for (const sx of [STREETS.peralta.at, STREETS.grand.at]) for (const sz of [STREETS.delancey.at, STREETS.wren.at])
    if (Math.abs(x - sx) < r && Math.abs(z - sz) < r) return true;
  return Math.abs(x - RAIL_X) < 10 && Math.abs(z - STREETS.delancey.at) < 14;
}
function inView(x, z) { return x > BOUNDS.x0 - 30 && x < BOUNDS.x1 + 30 && z > BOUNDS.z0 - 30 && z < BOUNDS.z1 + 30; }

/** Is (x,z) on a carriageway? */
export function onRoad(x, z) {
  for (const s of Object.values(STREETS)) {
    if (s.axis === "x" && Math.abs(z - s.at) < ROAD_W / 2) return true;
    if (s.axis === "z" && Math.abs(x - s.at) < ROAD_W / 2) return true;
  }
  return false;
}

/** Does a point sit under shelter (awnings, the underpass, the pavilion)? 0..1 */
export function shelterAt(x, z) {
  if (Math.abs(x - RAIL_X) < 7 && Math.abs(z - STREETS.delancey.at) < 9) return 1;
  if (Math.hypot(x - PAVILION.x, z - PAVILION.z) < 4) return 1;
  // a strip along building fronts reads as awning/doorway shelter
  for (const s of Object.values(STREETS)) {
    const d = s.axis === "x" ? Math.abs(z - s.at) : Math.abs(x - s.at);
    if (d > EDGE - 1.6 && d < EDGE + 0.5) return 0.7;
  }
  return 0;
}

/** The pedestrian sidewalk loop around a block, as waypoints (clockwise). */
export function blockLoop(x0, z0, x1, z1, inset = 2) {
  return [
    { x: x0 - inset, z: z0 - inset }, { x: x1 + inset, z: z0 - inset },
    { x: x1 + inset, z: z1 + inset }, { x: x0 - inset, z: z1 + inset },
  ];
}

/** Sidewalk loops pedestrians walk (central block and its neighbours). */
export function walkLoops() {
  const E = EDGE, Pe = STREETS.peralta.at, G = STREETS.grand.at, D = STREETS.delancey.at, W = STREETS.wren.at;
  return [
    blockLoop(Pe + E, D + E, G - E, W - E, 2),              // central block
    [{ x: Pe + E - 2, z: W + E + 2 }, { x: RAIL_X - 10, z: W + E + 2 }],       // south of Wren
    [{ x: Pe + E - 2, z: D - E - 2 }, { x: RAIL_X - 10, z: D - E - 2 }],       // north of Delancey
    [{ x: G + E + 2, z: D + E - 2 }, { x: G + E + 2, z: W - E + 2 }],          // east of Grand
  ];
}

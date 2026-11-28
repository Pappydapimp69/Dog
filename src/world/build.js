// build.js — turns map.js into a scene: ground, streets, blocks, the park,
// buildings, props, the rail line and the skyline. Static geometry is merged
// into spatial chunks (one mesh per material per chunk) so the whole city
// costs a few hundred draw calls at most and culls by chunk.

import * as THREE from "three";
import { RoundedBoxGeometry } from "../../vendor/addons/RoundedBoxGeometry.js";
import { mat, color, bake } from "../art/materials.js";
import { P, rng } from "../art/palette.js";
import * as M from "./map.js";
import { createCollider } from "./collide.js";

const CHUNK = 64;

async function load(path) { try { return await import(path); } catch (e) { console.warn("art module missing:", path, e.message); return {}; } }

export async function buildWorld(stage, { onProgress = () => {} } = {}) {
  const { scene } = stage;
  const B = await load("../art/buildings.js");
  const PR = await load("../art/props.js");
  const V = await load("../art/vehicles.js");
  const col = createCollider(8);
  const chunks = new Map();   // key -> Group of things to bake together
  const dynamic = new THREE.Group(); dynamic.name = "dynamic"; scene.add(dynamic);
  const world = { col, dynamic, things: {}, lampSpots: [], props: [], buildings: [], B, PR, V, walkLoops: M.walkLoops() };

  const chunkOf = (x, z) => {
    const k = Math.floor(x / CHUNK) + "," + Math.floor(z / CHUNK);
    if (!chunks.has(k)) { const g = new THREE.Group(); g.name = "chunk " + k; chunks.set(k, g); }
    return chunks.get(k);
  };
  const pools = [];
  const registerLights = (ud, obj) => {
    const one = (u) => {
      if (!u) return;
      for (const w of u.windows || []) stage.addWindow(w);
      for (const l of u.lamps || []) { stage.addLamp(l); if (l.light) l.light.castShadow = false; if (l.pool && !pools.includes(l.pool)) pools.push(l.pool); }
      if (u.pool && u.pool.material && !pools.includes(u.pool)) pools.push(u.pool);
    };
    one(ud);
    if (obj) obj.traverse((o) => { if (o !== obj && (o.userData.lamps || o.userData.windows)) one(o.userData); });
  };

  // ---------------------------------------------------------------- ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), mat("concrete"));
  ground.position.y = -0.03; ground.receiveShadow = true;
  bakeUV(ground.geometry, 3);
  scene.add(ground);

  const asphalt = mat("asphalt");
  stage.addWet(asphalt);
  const roadGroup = new THREE.Group();
  for (const s of Object.values(M.STREETS)) {
    const len = s.to - s.from, c = (s.from + s.to) / 2;
    const g = new THREE.PlaneGeometry(s.axis === "x" ? len : M.ROAD_W, s.axis === "x" ? M.ROAD_W : len, 1, 1).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, asphalt);
    m.position.set(s.axis === "x" ? c : s.at, 0, s.axis === "x" ? s.at : c);
    roadGroup.add(m);
  }
  const roads = bake(roadGroup, { castShadow: false });
  scene.add(roads);
  scene.add(markings());

  // blocks: raised sidewalk platforms with a lot surface inside
  const xs = [-260, M.STREETS.peralta.at, M.STREETS.grand.at, 260];
  const zs = [-260, M.STREETS.delancey.at, M.STREETS.wren.at, 260];
  const half = M.ROAD_W / 2, H = 0.16;
  const sidewalkM = mat("sidewalk"); stage.addWet(sidewalkM);
  const curbM = mat("concrete");
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const x0 = xs[i] + half, x1 = xs[i + 1] - half, z0 = zs[j] + half, z1 = zs[j + 1] - half;
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const g = new THREE.Group();
    const slab = new THREE.Mesh(new RoundedBoxGeometry(w, H * 2, d, 2, 0.06), curbM);
    slab.position.set(cx, 0, cz); g.add(slab);
    // sidewalk ring on top
    const top = (x, z, ww, dd, m) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(ww, dd).rotateX(-Math.PI / 2), m); p.position.set(x, H + 0.004, z); g.add(p); };
    const ww = M.WALK_W;
    top(cx, z0 + ww / 2, w - 0.3, ww - 0.15, sidewalkM); top(cx, z1 - ww / 2, w - 0.3, ww - 0.15, sidewalkM);
    top(x0 + ww / 2, cz, ww - 0.15, d - 2 * ww, sidewalkM); top(x1 - ww / 2, cz, ww - 0.15, d - 2 * ww, sidewalkM);
    const isPark = i === 0 && j === 1;
    top(cx, cz, w - 2 * ww, d - 2 * ww, isPark ? mat("grass") : mat("concrete"));
    for (const c of g.children) c.receiveShadow = true;
    scene.add(bake(g, { castShadow: false }));
  }
  world.groundAt = (x, z) => (M.onRoad(x, z) ? 0 : H);

  // the dog run: chips around the gate and bench, a path to the pavilion
  {
    const g = new THREE.Group();
    const disc = (x, z, r, m, y = H + 0.012) => { const p = new THREE.Mesh(new THREE.CircleGeometry(r, 48).rotateX(-Math.PI / 2), m); p.position.set(x, y, z); g.add(p); };
    disc(M.PARK_GATE.x - 8, M.PARK_GATE.z, 9, mat("chips"));
    disc(M.OAK.x, M.OAK.z, 7.5, mat("chips"), H + 0.014);
    disc(M.PAVILION.x, M.PAVILION.z, 7, mat("dirt"));
    const r = rng(5);
    for (let t = 0; t < 1; t += 0.035) {
      const x = M.PARK_GATE.x - 8 + (M.PAVILION.x - M.PARK_GATE.x + 8) * t, z = M.PARK_GATE.z + (M.PAVILION.z - M.PARK_GATE.z) * t + Math.sin(t * 6) * 3;
      disc(x, z, 1.4 + r() * 0.3, mat("chips"), H + 0.01);
    }
    scene.add(bake(g, { castShadow: false }));
  }

  // alley: asphalt strip with walls either side and a drain
  {
    const a = M.ALLEY, g = new THREE.Group();
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(a.x1 - a.x0 - 0.2, a.half * 2).rotateX(-Math.PI / 2), asphalt);
    strip.position.set((a.x0 + a.x1) / 2, H + 0.008, a.z); g.add(strip);
    const brick = mat("brick:brickBrown");
    for (const side of [-1, 1]) {
      const wx0 = -29, wx1 = 21;
      const wall = new THREE.Mesh(new RoundedBoxGeometry(wx1 - wx0, 2.8, 0.35, 2, 0.04), brick);
      wall.position.set((wx0 + wx1) / 2, H + 1.4, a.z + side * (a.half + 0.18));
      g.add(wall);
      col.wall(wx0, a.z + side * (a.half + 0.18), wx1, a.z + side * (a.half + 0.18), 0.35, Infinity, "alley-wall");
      const cap = new THREE.Mesh(new THREE.BoxGeometry(wx1 - wx0, 0.12, 0.5), mat("concrete"));
      cap.position.set((wx0 + wx1) / 2, H + 2.86, a.z + side * (a.half + 0.18)); g.add(cap);
    }
    chunkOf(0, a.z).add(g);
  }

  // ---------------------------------------------------------------- buildings
  const blist = M.buildings();
  let done = 0;
  for (const b of blist) {
    const fn = B[b.type];
    let obj;
    if (fn) { try { obj = fn(b.args || {}); } catch (e) { console.warn("building failed", b.type, e); } }
    if (!obj) obj = placeholderBuilding(b);
    obj.position.set(b.x, H, b.z);
    obj.rotation.y = b.rot;
    registerLights(obj.userData, obj);
    const ud = obj.userData || {};
    const fp = ud.footprint || { w: b.w, d: b.d || 12 };
    // colliders: local AABBs if given, else the footprint
    const boxes = ud.colliders && ud.colliders.length ? ud.colliders : [{ x: 0, z: 0, w: fp.w, d: fp.d }];
    for (const c of boxes) {
      const cs = Math.cos(b.rot), sn = Math.sin(b.rot);
      const wx = b.x + c.x * cs + c.z * sn, wz = b.z - c.x * sn + c.z * cs;
      col.rbox(wx, wz, c.w, c.d, b.rot, c.h ?? Infinity, b.type);
    }
    const toWorld = (p) => p && ({ x: b.x + p.x * Math.cos(b.rot) + p.z * Math.sin(b.rot), y: (p.y || 0) + H, z: b.z - p.x * Math.sin(b.rot) + p.z * Math.cos(b.rot) });
    const rec = { ...b, obj, door: toWorld(ud.door), ud, toWorld };
    world.buildings.push(rec);
    if (b.type !== "rowHouse") { world.things[b.type + (world.things[b.type] ? "2" : "")] = rec; }
    // buildings with animated parts stay live; the rest merge into chunks
    if (ud.live) dynamic.add(obj); else chunkOf(b.x, b.z).add(obj);
    if (++done % 10 === 0) { onProgress(0.15 + 0.5 * done / blist.length); await tick(); }
  }

  // ---------------------------------------------------------------- rail line
  {
    const g = new THREE.Group();
    const conc = mat("concrete");
    const D = M.STREETS.delancey.at;
    if (B.railUnderpass) {
      const u = B.railUnderpass({ length: 30 });
      u.position.set(M.RAIL_X, 0, D); u.rotation.y = Math.PI / 2;
      registerLights(u.userData);
      world.things.underpass = { obj: u, ud: u.userData };
      scene.add(u);
    }
    // embankment walls running north and south from the underpass
    for (const [z0, z1] of [[-230, D - 9], [D + 9, 230]]) {
      const len = z1 - z0;
      const wall = new THREE.Mesh(new RoundedBoxGeometry(10, 6.5, len, 2, 0.1), conc);
      wall.position.set(M.RAIL_X + 2, 3.25, (z0 + z1) / 2); g.add(wall);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(11, 0.6, len), mat("metal", { color: P.steelDark, roughness: 0.6, metalness: 0.5 }));
      deck.position.set(M.RAIL_X + 2, 6.8, (z0 + z1) / 2); g.add(deck);
      for (let z = z0 + 2; z < z1; z += 3.2) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.1, 8), mat("metal", { color: P.steel }));
        post.position.set(M.RAIL_X - 3.3, 7.6, z); g.add(post);
      }
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, len, 8).rotateX(Math.PI / 2), mat("metal", { color: P.steel }));
      rail.position.set(M.RAIL_X - 3.3, 8.1, (z0 + z1) / 2); g.add(rail);
      col.box(M.RAIL_X + 2, (z0 + z1) / 2, 10, len, Infinity, "rail");
    }
    chunkOf(M.RAIL_X, 0).add(g);
  }

  // ---------------------------------------------------------------- fence + gate
  {
    const segs = M.fence();
    for (const s of segs) {
      const len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      const rot = Math.atan2(-(s.bz - s.az), s.bx - s.ax);
      const n = Math.max(1, Math.round(len / 4));
      for (let i = 0; i < n; i++) {
        const t0 = i / n;
        const x = s.ax + (s.bx - s.ax) * t0, z = s.az + (s.bz - s.az) * t0;
        let f = PR.chainFence ? PR.chainFence({ length: len / n, height: 1.8 }) : placeholderFence(len / n);
        f.position.set(x, H, z); f.rotation.y = rot;
        chunkOf(x, z).add(f);
      }
      col.wall(s.ax, s.az, s.bx, s.bz, 0.2, 1.85 + H, "fence");
    }
    let gate;
    if (PR.fenceGate) gate = PR.fenceGate({ width: 3.2 });
    else gate = new THREE.Group();
    gate.position.set(M.PARK_GATE.x, H, M.PARK_GATE.z);
    gate.rotation.y = -Math.PI / 2;
    dynamic.add(gate);
    const gateShape = col.box(M.PARK_GATE.x, M.PARK_GATE.z, 0.3, 3.4, 1.85 + H, "gate");
    world.gate = {
      obj: gate, open: 0, target: 0, shape: gateShape,
      setOpen(v) { this.target = v; },
      update(dt) {
        this.open += (this.target - this.open) * Math.min(1, dt * 2.5);
        if (gate.userData.setOpen) gate.userData.setOpen(this.open);
        gateShape.on = this.open < 0.5;
      },
    };
  }

  // ---------------------------------------------------------------- props
  const plist = M.props();
  const LIVE = new Set(["trashCan", "dumpster", "bench", "trafficLight", "waterBowl"]);
  for (const p of plist) {
    const fn = PR[p.type];
    let obj = null;
    if (fn) { try { obj = fn(p.args || {}); } catch (e) { console.warn("prop failed", p.type, e); } }
    if (!obj) obj = placeholderProp(p.type);
    const y = M.onRoad(p.x, p.z) ? 0 : H;
    obj.position.set(p.x, y, p.z); obj.rotation.y = p.rot || 0;
    const ud = obj.userData || {};
    registerLights(ud, obj);
    if (p.type === "streetLamp") world.lampSpots.push({ x: p.x, z: p.z, y: 5.6, ud });
    const c = ud.collider;
    if (c) {
      const h = c.h ?? (p.type === "crate" || p.type === "pallet" ? (c.top ?? 0.8) + y : p.type === "bench" ? y + 0.47 : Infinity);
      if (c.r != null) col.circle(p.x, p.z, c.r, h, p.type);
      else col.rbox(p.x, p.z, c.w, c.d, p.rot || 0, h, p.type);
    } else if (!["manhole", "flowerBed"].includes(p.type)) {
      col.circle(p.x, p.z, p.type === "tree" ? 0.45 : 0.4, Infinity, p.type);
    }
    const rec = { ...p, obj, ud, y };
    world.props.push(rec);
    if (LIVE.has(p.type) || ud.live) dynamic.add(obj); else chunkOf(p.x, p.z).add(obj);
  }
  onProgress(0.8); await tick();

  // ---------------------------------------------------------------- skyline
  {
    const g = new THREE.Group();
    const r = rng(9);
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + r() * 0.08, d = 260 + r() * 140;
      const x = Math.cos(a) * d, z = Math.sin(a) * d * 0.85;
      const w = 18 + r() * 26, dd = 18 + r() * 22, h = 30 + r() * 110;
      let t;
      if (B.skylineTower) t = B.skylineTower({ w, d: dd, h, seed: 1000 + i });
      else { t = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), color(P.ramp("concreteDark", 7)[2 + Math.floor(r() * 3)], 0.9)); t.position.y = h / 2; }
      const wrap = new THREE.Group(); wrap.add(t);
      wrap.position.set(x, 0, z); wrap.rotation.y = -a + Math.PI / 2;
      registerLights(t.userData);
      g.add(wrap);
    }
    scene.add(bake(g, { castShadow: false, receiveShadow: false }));
  }

  // ---------------------------------------------------------------- bake chunks
  for (const [k, g] of chunks) {
    const baked = bake(g);
    baked.name = g.name;
    scene.add(baked);
  }
  onProgress(0.9); await tick();

  // a pool of real point lights that follow the nearest street lamps at night
  world.lampLights = [];
  for (let i = 0; i < 6; i++) {
    const l = new THREE.PointLight(P.sodium, 0, 16, 2);
    l.position.set(0, -50, 0);
    scene.add(l); world.lampLights.push(l);
  }
  let lampT = 0;
  world.update = (dt, focus) => {
    if (world.gate) world.gate.update(dt);
    const lk = Math.min(1, stage.state.lamps);
    for (const p of pools) p.material.opacity = (p.userData.base ?? 1) * lk;
    lampT -= dt;
    if (lampT <= 0) {
      lampT = 0.5;
      const k = stage.state.lamps;
      const sorted = world.lampSpots.map((s) => [s, (s.x - focus.x) ** 2 + (s.z - focus.z) ** 2]).sort((a, b) => a[1] - b[1]);
      world.lampLights.forEach((l, i) => {
        const s = sorted[i] && sorted[i][0];
        if (!s || k < 0.05) { l.intensity = 0; return; }
        l.position.set(s.x, s.y, s.z); l.intensity = 22 * k;
      });
    }
  };
  return world;
}

const tick = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));   // let a frame paint

function bakeUV(geo, tile) {
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / tile, pos.getZ(i) / tile);
}

/** Lane lines, centre lines, stop bars and zebra crossings. */
function markings() {
  const g = new THREE.Group();
  const white = color(P.laneWhite, 0.7), yellow = color(P.laneYellow, 0.7);
  for (const m of [white, yellow]) { m.polygonOffset = true; m.polygonOffsetFactor = -2; }
  const Y = 0.012;
  const crossings = [];
  for (const sx of [M.STREETS.peralta.at, M.STREETS.grand.at]) for (const sz of [M.STREETS.delancey.at, M.STREETS.wren.at]) crossings.push([sx, sz]);
  const nearX = (s, t) => crossings.some(([cx, cz]) => (s.axis === "x" ? Math.abs(t - cx) : Math.abs(t - cz)) < M.ROAD_W / 2 + 4 && (s.axis === "x" ? cz === s.at : cx === s.at));
  const strip = (x, z, w, d, m) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m); p.position.set(x, Y, z); g.add(p); };
  for (const s of Object.values(M.STREETS)) {
    // double yellow centre, as runs between crossings
    let runStart = null;
    for (let t = s.from; t <= s.to; t += 1) {
      const blocked = nearX(s, t) || t === s.to;
      if (!blocked && runStart === null) runStart = t;
      if (blocked && runStart !== null) {
        const a = runStart, b = t, c = (a + b) / 2, L = b - a;
        if (s.axis === "x") { strip(c, s.at - 0.12, L, 0.1, yellow); strip(c, s.at + 0.12, L, 0.1, yellow); }
        else { strip(s.at - 0.12, c, 0.1, L, yellow); strip(s.at + 0.12, c, 0.1, L, yellow); }
        runStart = null;
      }
    }
    for (let t = s.from; t < s.to; t += 6) {
      if (nearX(s, t) || nearX(s, t + 3)) continue;
      for (const off of [-3, 3]) {
        if (s.axis === "x") strip(t + 1.5, s.at + off, 3, 0.12, white);
        else strip(s.at + off, t + 1.5, 0.12, 3, white);
      }
    }
  }
  // zebra crossings on all four arms of each crossing
  for (const [cx, cz] of crossings) {
    const o = M.ROAD_W / 2 + 1.6;
    for (let k = -5; k <= 5; k++) {
      const t = k * 1.05;
      strip(cx + t, cz - o, 0.55, 2.6, white); strip(cx + t, cz + o, 0.55, 2.6, white);
      strip(cx - o, cz + t, 2.6, 0.55, white); strip(cx + o, cz + t, 2.6, 0.55, white);
    }
  }
  return bake(g, { castShadow: false });
}

// ---------------------------------------------------------------- placeholders
// Used only until (or if) an art module is missing; never shipped as the look.
function placeholderBuilding(b) {
  const g = new THREE.Group();
  const fl = b.args?.floors || 2;
  const h = 3.4 * fl + 1;
  const m = new THREE.Mesh(new RoundedBoxGeometry(b.w - 0.1, h, b.d || 12, 2, 0.08), mat(b.args?.facade || "brick:brickRed"));
  m.position.y = h / 2; g.add(m);
  const out = bake(g);
  out.userData = { footprint: { w: b.w, d: b.d || 12 } };
  return out;
}
function placeholderFence(len) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, 1.8, 0.05), color(P.chainLink, 0.5, { transparent: true, opacity: 0.35 }));
  m.position.set(len / 2, 0.9, 0); g.add(m);
  return g;
}
function placeholderProp(type) {
  const g = new THREE.Group();
  const h = type === "streetLamp" ? 5.6 : type === "tree" ? 6 : 1;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.3, h, 16), color(type === "tree" ? P.leafGreen : P.steelDark));
  m.position.y = h / 2; g.add(m);
  return g;
}

// traffic.js — cars on the four streets.
//
// Right-hand traffic, two lanes each way. The four crossings share one signal
// clock: east–west streets have green for half the cycle, north–south for the
// other half, with an amber and an all-red clearance between. Cars stop at the
// stop line on amber/red, queue behind each other, and stop (and honk) for a
// dog in the lane ahead. Engines are spatial sources from audio.js.

import * as M from "../world/map.js";
import { rng } from "../art/palette.js";

const CYCLE = 26, GREEN = 10, AMBER = 2.5;   // seconds; the rest of each half is all-red
export function signalFor(axis, t) {
  const u = ((t % CYCLE) + CYCLE) % CYCLE;
  const half = CYCLE / 2, local = axis === "x" ? u : (u + half) % CYCLE;
  if (local < GREEN) return "g";
  if (local < GREEN + AMBER) return "y";
  return "r";
}

export function createTraffic({ stage, world, audio }) {
  const V = world.V || {};
  const cars = [];
  const lanes = [];
  for (const s of Object.values(M.STREETS)) {
    for (const off of [1.6, 4.6]) {
      // right-hand: x-street: +z side drives +x; z-street: -x side drives +z
      if (s.axis === "x") { lanes.push({ s, axis: "x", at: s.at + off, dir: 1 }); lanes.push({ s, axis: "x", at: s.at - off, dir: -1 }); }
      else { lanes.push({ s, axis: "z", at: s.at - off, dir: 1 }); lanes.push({ s, axis: "z", at: s.at + off, dir: -1 }); }
    }
  }
  const crossings = [];
  for (const sx of [M.STREETS.peralta.at, M.STREETS.grand.at]) for (const sz of [M.STREETS.delancey.at, M.STREETS.wren.at]) crossings.push({ x: sx, z: sz });
  const kinds = ["sedan", "hatch", "taxi", "pickup", "van", "sedan", "hatch"];
  const r = rng(42);
  const lights = world.props.filter((p) => p.type === "trafficLight");

  function makeCar(seed) {
    const kind = kinds[seed % kinds.length];
    if (V.car) { try { return V.car({ kind, seed }); } catch (e) { console.warn(e); } }
    return null;
  }

  const api = {
    cars,
    density: 0,
    setDensity(n) {
      api.density = n;
      while (cars.length > n) { const c = cars.pop(); c.obj && c.obj.removeFromParent(); c.voice && c.voice.stop && c.voice.stop(); }
      while (cars.length < n) {
        const seed = Math.floor(r() * 1e6);
        const obj = makeCar(seed);
        if (!obj) break;
        const lane = lanes[(cars.length * 5) % lanes.length];
        const len = lane.s.to - lane.s.from;
        const c = { obj, lane, t: lane.s.from + r() * len, v: 7 + r() * 3, vmax: 8 + r() * 4, honk: 0 };
        world.dynamic.add(obj);
        cars.push(c);
      }
    },
    /** Is (x,z) inside any car? Returns the car or null. */
    hitAt(x, z, r = 0.3) {
      for (const c of cars) {
        const along = c.lane.axis === "x" ? x - c.x : z - c.z;
        const across = c.lane.axis === "x" ? z - c.z : x - c.x;
        if (Math.abs(along) < 2.3 + r && Math.abs(across) < 1.0 + r) return c;
      }
      return null;
    },
    update(dt, t, player, view = player) {
      const axisSig = { x: signalFor("x", t), z: signalFor("z", t) };
      for (const l of lights) {
        const lens = l.ud && l.ud.lenses; if (!lens) continue;
        // a light at a crossing faces one street; rot 0/PI → facing along z (serves z traffic)
        const axis = Math.abs(Math.sin(l.rot || 0)) > 0.5 ? "x" : "z";
        const s = axisSig[axis];
        for (const k of ["r", "y", "g"]) if (lens[k]) lens[k].emissiveIntensity = s === k ? 3 : 0.05;
      }
      for (const c of cars) {
        const L = c.lane, s = L.s;
        // what's ahead: the next stop line, a car, the dog
        let limit = c.vmax;
        const pos = c.t;
        const sig = axisSig[L.axis];
        if (sig !== "g") {
          for (const k of crossings) {
            const kc = L.axis === "x" ? k.x : k.z;
            if ((L.axis === "x" ? k.z : k.x) !== s.at) continue;
            const stopAt = kc - L.dir * (M.ROAD_W / 2 + 3.4);
            const d = (stopAt - pos) * L.dir;
            if (d > -0.5 && d < 30 && !(sig === "y" && d < 6)) limit = Math.min(limit, Math.max(0, (d - 0.5) * 0.9));
          }
        }
        for (const o of cars) {
          if (o === c || o.lane !== L) continue;
          const d = (o.t - pos) * L.dir;
          if (d > 0 && d < 30) limit = Math.min(limit, Math.max(0, (d - 6.5) * 0.9));
        }
        // the dog
        const px = player.x, pz = player.z;
        const along = ((L.axis === "x" ? px : pz) - pos) * L.dir;
        const across = Math.abs((L.axis === "x" ? pz : px) - L.at);
        if (along > 0 && along < 14 && across < 1.8) {
          limit = Math.min(limit, Math.max(0, (along - 3.2) * 0.8));
          if (along < 8 && c.v < 1 && c.honk <= 0) { c.honk = 4; audio && audio.honk && audio.honk(c.x, 1, c.z); }
        }
        c.honk -= dt;
        const acc = limit > c.v ? 3 : 9;
        c.v += Math.max(-acc * dt, Math.min(acc * dt, limit - c.v));
        c.t += c.v * dt * L.dir;
        if (L.dir > 0 && c.t > s.to) c.t = s.from;
        if (L.dir < 0 && c.t < s.from) c.t = s.to;
        c.x = L.axis === "x" ? c.t : L.at;
        c.z = L.axis === "x" ? L.at : c.t;
        c.obj.position.set(c.x, 0, c.z);
        c.obj.visible = Math.abs(c.x - view.x) < 90 && Math.abs(c.z - view.z) < 90;
        c.obj.rotation.y = L.axis === "x" ? (L.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (L.dir > 0 ? 0 : Math.PI);
        const ud = c.obj.userData;
        if (ud.wheels) for (const w of ud.wheels) w.rotation.x += c.v * dt / 0.33;
        if (ud.lights) {
          const night = stage.state.lamps;
          if (ud.lights.head) ud.lights.head.emissiveIntensity = 0.2 + night * 3;
          if (ud.lights.tail) ud.lights.tail.emissiveIntensity = 0.3 + night * 1.5;
          if (ud.lights.brake) ud.lights.brake.emissiveIntensity = c.v < limit - 0.5 || c.v < 0.5 ? 3 : 0.1;
        }
      }
    },
  };
  return api;
}

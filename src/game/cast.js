// cast.js — everyone who isn't Biscuit: the story's people, the morning crowd,
// the park's dogs. Actors walk paths on the ground, face where they go, keep a
// little space from the player, and drive their model's animation.

import * as THREE from "three";
import { rng } from "../art/palette.js";

const NAMES = {
  maya: "Maya", lupe: "Lupe", vega: "Officer Vega", dennis: "Dennis", errol: "Errol",
};

export async function createCast({ stage, world }) {
  let H = null, D = null;
  try { H = await import("../art/human.js"); } catch (e) { console.warn("human art missing", e.message); }
  try { D = await import("../art/dog.js"); } catch (e) { console.warn("dog art missing", e.message); }
  const actors = new Map();
  const crowd = [];
  const group = new THREE.Group(); group.name = "cast"; stage.scene.add(group);

  function makePerson(who, seed, opts = {}) {
    if (H && H.createPerson) { try { return H.createPerson({ who, seed, ...opts }); } catch (e) { console.warn(e); } }
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.1, 6, 12), new THREE.MeshStandardMaterial({ color: 0x5a6a8a }));
    m.position.y = 0.85; m.castShadow = true; g.add(m);
    return g;
  }
  function makeDog(coat, seed, opts = {}) {
    if (D && D.createDog) { try { return D.createDog({ coat, seed, ...opts }); } catch (e) { console.warn(e); } }
    const g = new THREE.Group();
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.5, 6, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x8a5a36 }));
    m.position.y = 0.42; m.castShadow = true; g.add(m);
    return g;
  }

  function wrapActor(id, obj, kind, o = {}) {
    const a = {
      id, kind, obj, name: o.name || NAMES[id] || "", who: o.who,
      x: o.x || 0, z: o.z || 0, y: 0, heading: o.heading || 0, speed: 0, anim: null, wag: 0,
      path: null, pi: 0, walkSpeed: o.walkSpeed || 1.45, onArrive: null, faceTo: null,
      visible: true, solid: o.solid !== false, r: kind === "dog" ? 0.35 : 0.3,
      scent: o.scent || null, marker: null, bond: 0, label: o.label || null,
      t: Math.random() * 10,
    };
    obj.position.set(a.x, world.groundAt(a.x, a.z), a.z);
    obj.rotation.y = a.heading;
    group.add(obj);
    return a;
  }

  const api = {
    actors, crowd, group,
    makePerson, makeDog,
    /** Add (or replace) a named actor. who = human look or dog coat. */
    spawn(id, { kind = "person", who = id, seed = 1, x, z, heading = 0, ...rest } = {}) {
      api.remove(id);
      const obj = rest.reuse || (kind === "dog" ? makeDog(who, seed, rest) : makePerson(who, seed, rest));   // reuse: a body built earlier
      const a = wrapActor(id, obj, kind, { x, z, heading, who, ...rest });
      actors.set(id, a);
      return a;
    },
    get: (id) => actors.get(id) || null,
    remove(id) { const a = actors.get(id); if (a) { group.remove(a.obj); actors.delete(id); } },
    clearStory(keep = []) { for (const id of [...actors.keys()]) if (!keep.includes(id)) api.remove(id); },
    /** Walk along points [{x,z}, …]; calls onArrive(actor) at the end. */
    walk(a, pts, speed = null, onArrive = null) {
      if (typeof a === "string") a = actors.get(a);   // (resolve first: a default of a.walkSpeed on a name was undefined and froze her)
      if (!a) return;
      speed = speed ?? a.walkSpeed;
      a.path = pts.map((p) => ({ x: p.x, z: p.z })); a.pi = 0; a.walkSpeed = speed; a.onArrive = onArrive; a.anim = null; a.faceTo = null;
    },
    stop(a) { if (typeof a === "string") a = actors.get(a); if (a) { a.path = null; a.speed = 0; } },
    place(a, x, z, heading) { if (typeof a === "string") a = actors.get(a); if (!a) return; a.x = x; a.z = z; if (heading != null) a.heading = heading; a.path = null; },

    /** A morning crowd walking the sidewalk loops. */
    setCrowd(n, seed = 1) {
      for (const c of crowd) group.remove(c.obj);
      crowd.length = 0;
      const loops = world.walkLoops;
      const r = rng(seed);
      for (let i = 0; i < n; i++) {
        const loop = loops[i % loops.length];
        const umbrella = stage.rainAmount() > 0.2 && r() < 0.6;
        const obj = makePerson("generic", 100 + Math.floor(r() * 9000), { umbrella });
        const a = wrapActor("ped" + i, obj, "person", { walkSpeed: 1.2 + r() * 0.5 });
        a.loop = loop; a.li = Math.floor(r() * loop.length); a.dirn = r() < 0.5 ? 1 : -1;
        const p0 = loop[a.li], p1 = loop[(a.li + 1) % loop.length];
        const t = r();
        a.x = p0.x + (p1.x - p0.x) * t + (r() - 0.5) * 1.6; a.z = p0.z + (p1.z - p0.z) * t + (r() - 0.5) * 1.6;
        a.lane = (r() - 0.5) * 1.6;
        crowd.push(a);
      }
    },
    /** Park dogs roaming the run. */
    setParkDogs(n, seed = 3) {
      for (const id of [...actors.keys()]) if (id.startsWith("pdog")) api.remove(id);
      const coats = ["golden", "black-white", "gray-brindle", "cream", "spotted"];
      const r = rng(seed);
      for (let i = 0; i < n; i++) {
        const a = api.spawn("pdog" + i, { kind: "dog", who: coats[i % coats.length], seed: 10 + i, x: -100 + r() * 25, z: -25 + r() * 40 });
        a.roam = true; a.walkSpeed = 1.6 + r() * 2.2;
        a.name = ["Pickles", "Juno", "Bruno", "Daisy", "Otis"][i % 5];
      }
    },

    update(dt, player, t) {
      const all = [...actors.values(), ...crowd];
      for (const a of all) {
        a.t += dt;
        if (!a.visible) { a.obj.visible = false; continue; }
        // far crowd costs draw calls and shadow passes for nothing
        const far = Math.hypot(a.x - player.x, a.z - player.z);
        a.obj.visible = !a.loop || far < 60;
        // never let someone stand in front of the lens
        const cam = stage.camera.position;
        if (Math.hypot(a.x - cam.x, a.z - cam.z) < 0.9 && cam.y < a.y + 2) a.obj.visible = false;
        if (a.loop) {
          const sh = far < 22;
          if (a._sh !== sh) { a._sh = sh; a.obj.traverse((o) => { if (o.isMesh) o.castShadow = sh; }); }
          if (!a.obj.visible) {   // still walk the loop, just skip the skinning
            if (a.path) { const p = a.path[a.pi]; const dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz); if (d < 0.5) { a.path = null; const cb = a.onArrive; a.onArrive = null; cb && cb(a); } else { a.x += dx / d * a.walkSpeed * dt; a.z += dz / d * a.walkSpeed * dt; a.heading = Math.atan2(dx, dz); } }
            else { const L = a.loop.length; const ni = a.dirn > 0 ? (a.li + 1) % L : (a.li - 1 + L) % L; const p = a.loop[ni]; a.path = [{ x: p.x + a.lane, z: p.z + a.lane }]; a.pi = 0; a.onArrive = () => { a.li = ni; }; }
            continue;
          }
        }
        // crowd: walk the loop forever
        if (a.loop && !a.path) {
          const L = a.loop.length;
          const ni = a.dirn > 0 ? (a.li + 1) % L : (a.li - 1 + L) % L;
          const p = a.loop[ni];
          a.path = [{ x: p.x + a.lane, z: p.z + a.lane }]; a.pi = 0;
          a.onArrive = () => { a.li = ni; };
        }
        if (a.roam && !a.path && Math.random() < dt * 0.4) {
          const tx = Math.max(-120, Math.min(-71, a.x + (Math.random() - 0.5) * 24));
          const tz = Math.max(-34, Math.min(22, a.z + (Math.random() - 0.5) * 24));
          a.path = [{ x: tx, z: tz }]; a.pi = 0; a.onArrive = null;
        }
        let want = 0;
        if (a.path) {
          const p = a.path[a.pi];
          const dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz);
          if (d < 0.35) {
            a.pi++;
            if (a.pi >= a.path.length) { a.path = null; const cb = a.onArrive; a.onArrive = null; cb && cb(a); }
          } else {
            want = a.walkSpeed;
            const h = Math.atan2(dx, dz);
            a.heading += wrap(h - a.heading) * Math.min(1, dt * 8);
          }
        } else if (a.faceTo) {
          const h = Math.atan2(a.faceTo.x - a.x, a.faceTo.z - a.z);
          a.heading += wrap(h - a.heading) * Math.min(1, dt * 4);
        }
        // give the dog room; crowd steps around
        const pdx = a.x - player.x, pdz = a.z - player.z, pd = Math.hypot(pdx, pdz);
        if (pd < 0.85 && pd > 0.001 && a.solid) {
          const push = (0.85 - pd) * 4 * dt;
          a.x += (pdx / pd) * push; a.z += (pdz / pd) * push;
        }
        a.speed += (want - a.speed) * Math.min(1, dt * 6);
        if (a.speed > 0.01) { a.x += Math.sin(a.heading) * a.speed * dt; a.z += Math.cos(a.heading) * a.speed * dt; }
        a.y = world.groundAt(a.x, a.z);
        a.obj.position.set(a.x, a.y, a.z);
        a.obj.rotation.y = a.heading;
        const ud = a.obj.userData;
        if (ud && ud.update) ud.update(dt, { speed: a.speed, anim: a.speed > 0.2 ? null : a.anim, wag: a.wag, t: a.t });
        if (a.scent && a.speed > 0.2 && a.onScent) a.onScent(a);
      }
    },
  };
  return api;
}

const TAU = Math.PI * 2;
function wrap(a) { return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; }

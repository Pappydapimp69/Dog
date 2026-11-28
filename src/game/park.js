// park.js — life in the Peralta Street Dog Run while it's open (daytime).
//
// Gathering spots pop up around the park and draw people over until a small
// crowd stands in a ring. What happens there depends on the kind:
//   - lesson:  a kid teaches Biscuit a trick he doesn't know yet (call and
//              answer: the kid calls it, you press that trick's button in time,
//              three good answers and he has it). Biscuit starts with none.
//   - frisbee: someone throws a disc; catch it (in the air for a bonus) or pick
//              it up, and bring it back.
//   - show:    a little dog show. The judge calls tricks Biscuit knows; a clean
//              coat helps.
// Every person watching when Biscuit does something gains friendship (the
// game's friendship system; ctx.befriend). People take to a clean dog faster.
//
// The park only runs between setOpen(true) and setOpen(false): beats that
// happen in daylight turn it on.

import * as THREE from "three";
import * as M from "../world/map.js";

const SPOTS = [
  { x: -94, z: -22, label: "on the lawn" }, { x: -84, z: 13, label: "by the oak" },
  { x: -110, z: -8, label: "by the far fence" }, { x: -100, z: 2, label: "by the pavilion" },
];
const ADULTS = ["Rosa", "Mr. Okafor", "Priya", "Dale", "Ms. Kim", "Hector", "June", "Walt", "Amara", "Benny", "Mrs. Liu", "Sal"];
const KIDS = ["Nico", "Ava", "Jojo", "Mei", "Tariq", "Lulu"];
const CALLS = { sit: ["Sit!", "Sit! Sit!", "Siiit."], shake: ["Shake!", "Paw! Gimme paw!", "Shake!"], bow: ["Take a bow!", "Bow! Like this!", "Bow-wow, bow!"] };
const hash = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 100000; return h; };

export function createPark(ctx) {
  const { S, player, cast, cues, sfx, input, world, TRICKS } = ctx;
  const P = (id) => ctx.cast.get(id);
  let on = false, t = 0, nextAt = 0, g = null, discObj = null, ringObj = null;
  const used = new Set();
  const pool = new Map();   // name -> body, so the regulars aren't rebuilt each time they come back

  // ---- props made here: the disc and its landing ring
  function makeDisc() {
    const grp = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color: 0xff6a3d, roughness: 0.45 });
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.022, 36), m); grp.add(d);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.012, 8, 36).rotateX(Math.PI / 2), m); grp.add(rim);
    grp.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return grp;
  }
  ctx.carryMakers.frisbee = makeDisc;
  function ring() {
    if (!ringObj) {
      ringObj = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffcf4a, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }));
      world.dynamic.add(ringObj);
    }
    return ringObj;
  }

  // ---- people
  function person(name, kid, x, z) {
    const id = "park-" + name.toLowerCase().replace(/[^a-z]/g, "");
    const a = cast.spawn(id, { who: "generic", seed: 500 + hash(name), x, z, heading: 0, name, reuse: pool.get(name) });
    a.obj.visible = true; a.obj.scale.setScalar(kid ? 0.68 : 1);
    a.name = name; a.park = true;
    ctx.addFriend(id, name, kid ? "park kid" : "park");
    used.add(name);
    return a;
  }
  const pick = (list) => { const free = list.filter((n) => !used.has(n)); return free[Math.floor(Math.random() * free.length)] || list[0]; };
  /** Everyone at the gathering who can see Biscuit. */
  const watchers = () => g ? g.people.map(P).filter((a) => a && a.arrived && ctx.near(a.x, a.z, 14)) : [];
  function bond(list, amount) {
    const k = 0.5 + 0.5 * ctx.clean;   // people take to a clean dog faster
    for (const a of list) {
      const before = S.friends[a.id] ? S.friends[a.id].rapport : 0;
      ctx.befriend(a.id, amount * k);
      if (S.friends[a.id] && S.friends[a.id].rapport > before + 0.01 && Math.random() < 0.5) {
        a.anim = "wave"; setTimeout(() => { if (a.anim === "wave") a.anim = "idle"; }, 1400);
      }
    }
  }

  // ---- gatherings
  function kinds() {
    const unknown = TRICKS.filter((tr) => !S.known[tr.id]);
    const known = TRICKS.length - unknown.length;
    if (unknown.length && Math.random() < 0.6) return "lesson";
    const k = ["frisbee"]; if (known) k.push("show", "show");
    return k[Math.floor(Math.random() * k.length)];
  }
  let prefer = null;   // the story can ask for a kind (a lesson while tricks are missing)
  function start(kind = (prefer && prefer()) || kinds()) {
    if (kind === "lesson" && TRICKS.every((tr) => S.known[tr.id])) kind = kinds();
    if (kind === "show" && !TRICKS.some((tr) => S.known[tr.id])) kind = "frisbee";
    const spot = SPOTS[Math.floor(Math.random() * SPOTS.length)];
    g = { kind, spot, people: [], t: 0, phase: "gather", calls: 0, hits: 0, window: 0, throws: 0, rounds: 0, score: 0, counts: {}, rivals: [] };
    const n = kind === "show" ? 5 : 4;
    g.queue = [];
    for (let i = 0; i < n; i++) {
      const kid = (kind === "lesson" && i === 0) || (i === n - 1 && Math.random() < 0.5);
      const name = pick(kid ? KIDS : ADULTS); used.add(name);
      g.queue.push({ i, n, kid, name, at: i * 0.5 });
      g.people.push("park-" + name.toLowerCase().replace(/[^a-z]/g, ""));
    }
    g.lead = g.people[0];
    if (kind === "lesson") g.trick = TRICKS.find((tr) => !S.known[tr.id]).id;
    if (kind === "show") for (let i = 0; i < 2; i++) {
      const d = cast.spawn("rival" + i, { kind: "dog", who: ["golden", "spotted", "black-white", "cream"][Math.floor(Math.random() * 4)], seed: 40 + i, x: spot.x + (i ? 1.8 : -1.8), z: spot.z + 1.2, heading: Math.PI });
      d.name = ["Duchess", "Rocket", "Pepper", "Moose"][Math.floor(Math.random() * 4)];
      g.rivals.push(d.id);
    }
    if (ctx.dist(spot.x, spot.z) < 90) cues.toast("In the park", `${{ lesson: "Kids are gathering", frisbee: "Someone's got a frisbee", show: "A dog show is starting" }[kind]} ${spot.label}.`);
  }
  /** People walk in from a little way off, one every half second. */
  function arrive(q) {
    const spot = g.spot, ang0 = Math.random() * Math.PI * 2;
    const from = { x: Math.max(M.PARK.x0 + 2, Math.min(M.PARK.x1 - 2, spot.x + Math.sin(ang0) * 13)), z: Math.max(M.PARK.z0 + 2, Math.min(M.PARK.z1 - 2, spot.z + Math.cos(ang0) * 13)) };
    const a = person(q.name, q.kid, from.x, from.z);
    const ang = (q.i / q.n) * Math.PI * 2 + 0.4, R = q.i === 0 ? 0.6 : 3.4;
    const tgt = { x: spot.x + Math.sin(ang) * R, z: spot.z + Math.cos(ang) * R };
    cast.walk(a, [tgt], 1.5 + Math.random() * 0.4, (aa) => { aa.arrived = true; aa.faceTo = q.i === 0 ? null : { x: spot.x, z: spot.z }; aa.anim = "idle"; });
  }
  function end(msg) {
    if (!g) return;
    const lead = P(g.lead); if (lead && msg) ctx.sayAt(lead, msg, 3);
    for (const id of g.people) {
      const a = P(id); if (!a) continue;
      a.arrived = false;
      const name = a.name;
      setTimeout(() => { const b = P(id); if (b) cast.walk(b, [{ x: M.PARK_GATE.x - 2, z: M.PARK_GATE.z }, { x: M.PARK_GATE.x + 6, z: M.PARK_GATE.z }], 1.6, () => { pool.set(name, b.obj); cast.remove(id); }); }, 1500 + Math.random() * 1500);
      used.delete(a.name);
    }
    for (const q of g.queue) used.delete(q.name);   // (anyone who never got to come)
    for (const id of g.rivals) cast.remove(id);
    if (discObj) { discObj.removeFromParent(); discObj = null; }
    if (ringObj) ringObj.visible = false;
    if (ctx.carrying === "frisbee") ctx.carry(null);
    g = null; S.lessonNear = false;
    nextAt = t + 18 + Math.random() * 16;
  }

  // ---- what Biscuit did, heard from the engine
  function onTrick(id, known) {
    if (!g) return;
    const lead = P(g.lead);
    if (g.kind === "lesson" && g.phase === "teach" && lead && ctx.near(lead.x, lead.z, 8)) {
      if (g.window > 0 && id === g.trick) {
        g.hits++; g.window = 0; sfx.bondChime && sfx.bondChime(false);
        // a correct answer shows: the dog does the move even before he "knows" it
        const tr = TRICKS.find((x) => x.id === id); ctx.setDogAnim(tr.anim, tr.secs);
        if (g.hits >= 3) learned(); else ctx.sayAt(lead, ["Yes! Good! Again—", "Again! You got it!"][g.hits - 1], 2);
      } else if (g.window > 0) ctx.sayAt(lead, `No, silly — ${CALLS[g.trick][0]}`, 2);
      return;
    }
    if (!known) return;
    if (g.kind === "show" && g.phase === "round" && g.call) {
      if (id === g.call) { g.score++; g.call = null; ctx.sayAt(lead, "Very nice.", 1.6); bond(watchers(), 0.05); } else ctx.sayAt(lead, "Hm. That's not what I asked.", 1.8);
      return;
    }
    // performing for the crowd: everyone watching warms up (less for the same trick again)
    if (ctx.near(g.spot.x, g.spot.z, 6)) {
      const c = g.counts[id] = (g.counts[id] || 0) + 1;
      bond(watchers(), 0.16 * Math.pow(0.55, c - 1));
    }
  }
  function learned() {
    const tr = TRICKS.find((x) => x.id === g.trick), lead = P(g.lead);
    ctx.learn(g.trick);
    cues.toast("New trick", `${tr.name} — ${input.glyph(tr.key)}`);
    sfx.levelChime && sfx.levelChime();
    bond(watchers(), 0.22);
    for (const id of g.people) { const a = P(id); if (a && a.arrived) { a.anim = "wave"; setTimeout(() => { a.anim = "idle"; }, 2000); } }
    if (g.trick === "bow") {
      // he knew this one once
      setTimeout(() => { cues.hint("“Biscuit. Curtain call.” A man's voice, laughing. You've done this before.", 5); sfx.bondChime && sfx.bondChime(true); }, 1400);
      ctx.sayAt(lead, "Whoa. He bowed like a real show dog!", 3);
    } else ctx.sayAt(lead, `He did it! ${tr.name}!`, 3);
    g.phase = "perform"; g.t = 0;
    // the story still needs tricks: the same kid goes straight on to the next one
    const next = TRICKS.find((x) => !S.known[x.id]);
    g.next = next && prefer && prefer() === "lesson" ? next.id : null;
  }
  ctx.listen("trick", (id) => onTrick(id, true));
  ctx.listen("trick-unknown", (id) => onTrick(id, false));
  ctx.listen("bark", () => { if (g && ctx.near(g.spot.x, g.spot.z, 8)) { const kid = g.people.map(P).find((a) => a && a.obj.scale.x < 0.9); if (kid && Math.random() < 0.6) ctx.sayAt(kid, "Ha! Woof!", 1.4); } });

  // ---- frisbee
  function throwDisc() {
    const th = P(g.lead); if (!th) return;
    const ang = Math.random() * Math.PI * 2, L = 9 + Math.random() * 6;
    const to = { x: Math.max(M.PARK.x0 + 4, Math.min(M.PARK.x1 - 4, th.x + Math.sin(ang) * L)), z: Math.max(M.PARK.z0 + 4, Math.min(M.PARK.z1 - 4, th.z + Math.cos(ang) * L)) };
    if (!discObj) { discObj = makeDisc(); world.dynamic.add(discObj); }
    discObj.visible = true;
    g.flight = { from: { x: th.x, z: th.z }, to, s: 0, T: 1.6 + L * 0.04 };
    g.phase = "flying"; th.anim = "point"; setTimeout(() => { if (th.anim === "point") th.anim = "idle"; }, 700);
    const r = ring(); r.visible = true; r.position.set(to.x, world.groundAt(to.x, to.z) + 0.04, to.z);
    sfx.jump && sfx.jump();
  }
  function caught(air) {
    g.phase = "return"; g.air = air;
    if (discObj) discObj.visible = false;
    if (ringObj) ringObj.visible = false;
    ctx.carry("frisbee");
    if (air) { cues.toast("Air catch!", "The crowd goes wild."); bond(watchers(), 0.1); sfx.collect && sfx.collect("bone"); }
  }

  // ---- the options the act button can take here (the engine's now() reads these)
  function options() {
    if (!g || !on) return [];
    const lead = P(g.lead); if (!lead || !lead.arrived) return [];
    const o = [];
    if (g.kind === "frisbee") {
      if (g.phase === "ready") o.push({ id: "park-throw", x: lead.x, z: lead.z, r: 3, verb: "act", label: `Ask ${lead.name} to throw`, run: () => throwDisc() });
      if (g.phase === "grounded") o.push({ id: "park-disc", x: discObj.position.x, z: discObj.position.z, r: 1.6, verb: "act", label: "Pick up the frisbee", run: () => caught(false) });
      if (g.phase === "return") o.push({ id: "park-return", x: lead.x, z: lead.z, r: 2.6, verb: "act", label: `Drop it for ${lead.name}`, run: () => {
        ctx.carry(null); g.throws++; bond([lead], g.air ? 0.3 : 0.16); bond(watchers().filter((a) => a !== lead), 0.06);
        ctx.sayAt(lead, g.air ? "Did you SEE that?" : "Good dog! Again?", 2.2);
        if (g.throws >= 3) end("Okay, my arm's done. Good dog!"); else g.phase = "ready";
      } });
    }
    if (g.kind === "show" && g.phase === "open") o.push({ id: "park-show", x: lead.x, z: lead.z, r: 3.2, verb: "act", label: "Enter the dog show", run: () => { g.phase = "round"; g.t = 0; g.rounds = 0; ctx.sayAt(lead, "A walk-in! Alright, let's see what you've got.", 2.6); } });
    return o;
  }

  // friends in the park slip Biscuit a treat now and then (more often for a clean dog)
  let treatT = 20;
  function treats(dt) {
    treatT -= dt;
    if (treatT > 0 || ctx.isBusy || ctx.carrying) return;
    treatT = 20;
    for (const a of cast.actors.values()) {
      if (!a.park || !a.arrived || !ctx.near(a.x, a.z, 3)) continue;
      const f = S.friends[a.id];
      if (f && f.rapport >= 0.7 && Math.random() < 0.3 + 0.5 * ctx.clean) {
        ctx.sayAt(a, ctx.clean > 0.6 ? "Look at you, all handsome. Here." : "Here, buddy.", 2.4);
        ctx.eat(0.08); S.wag = 1; return;
      }
    }
  }
  function update(dt) {
    if (!on) return;
    t += dt;
    treats(dt);
    if (!g) { if (t >= nextAt) start(); return; }
    g.t += dt;
    while (g.queue.length && g.t >= g.queue[0].at) arrive(g.queue.shift());
    const lead = P(g.lead);
    if (!lead) { if (g.t > 1) end(); return; }
    const here = ctx.near(g.spot.x, g.spot.z, 7);
    S.lessonNear = g.kind === "lesson" && g.phase === "teach" && ctx.near(lead.x, lead.z, 8);
    if (g.phase === "gather" && lead.arrived && (g.t > 12 || g.people.every((id) => P(id) && P(id).arrived))) {
      g.phase = g.kind === "lesson" ? "teach" : g.kind === "frisbee" ? "ready" : "open"; g.t = 0; g.callT = 0;
      ctx.sayAt(lead, { lesson: "Doggy! C'mere! I can teach you stuff!", frisbee: "Anybody want to play?", show: "Dogs in the ring, please! Show starts now!" }[g.kind], 3);
    }
    if (g.kind === "lesson" && g.phase === "teach") {
      g.window = Math.max(0, g.window - dt);
      g.callT -= dt;
      if (ctx.near(lead.x, lead.z, 8) && g.callT <= 0 && !ctx.isBusy) {
        g.callT = 3.2; g.window = 2.4; g.calls++;
        const tr = TRICKS.find((x) => x.id === g.trick);
        ctx.sayAt(lead, CALLS[g.trick][g.calls % 3], 2);
        cues.hint(`${lead.name} says “${tr.name}” — press ${input.glyph(tr.key)}`, 2.3);
        lead.faceTo = { x: player.x, z: player.z };
      }
      if (g.t > 120) end("Aw. Bye, doggy!");
    }
    if (!g) return;
    if (g.phase === "perform" && g.next && g.t > 5) {
      g.trick = g.next; g.next = null; g.hits = 0; g.calls = 0; g.callT = 1.5; g.phase = "teach"; g.t = 0;
      ctx.sayAt(lead, "Okay okay — now a new one!", 2.4);
    }
    if (g.phase === "perform" && g.t > 25) end("Bye, doggy! Come back!");
    if (!g) return;
    if (g.kind === "frisbee") {
      if (g.phase === "flying") {
        const f = g.flight; f.s += dt / f.T;
        const s = Math.min(1, f.s), x = f.from.x + (f.to.x - f.from.x) * s, z = f.from.z + (f.to.z - f.from.z) * s;
        const y = world.groundAt(x, z) + 1.3 * (1 - s) + 2.8 * s * (1 - s) + 0.05;
        discObj.position.set(x, y, z); discObj.rotation.y += dt * 18;
        const dh = Math.hypot(x - player.x, z - player.z), dy = y - (player.y + 0.55);
        if (s > 0.35 && dh < 1.1 && Math.abs(dy) < 0.7 && !ctx.carrying) caught(!player.onGround);
        else if (s >= 1) { g.phase = "grounded"; discObj.rotation.set(0, 0, 0); if (ringObj) ringObj.visible = false; }
      }
      if (g.t > 150 && g.phase !== "flying") end("Gotta run — good dog!");
    }
    if (!g) return;
    if (g.kind === "show") {
      if (g.phase === "open" && g.t > 60) end("No entries today? Next time!");
      if (!g) return;
      if (g.phase === "round") {
        const known = TRICKS.filter((x) => S.known[x.id]);
        if (!g.call && g.t > 1.6) {
          if (g.rounds >= 3) return results();
          const tr = known[Math.floor(Math.random() * known.length)];
          g.call = tr.id; g.callLeft = 4; g.rounds++; g.t = 0;
          ctx.sayAt(lead, `Round ${g.rounds}: ${tr.name}, please.`, 2.4);
          cues.hint(`The judge wants ${tr.name} — press ${input.glyph(tr.key)}`, 3);
          // the rivals have a go
          for (const id of g.rivals) { const d = P(id); if (d) { d.anim = Math.random() < 0.7 ? tr.anim : "bark"; setTimeout(() => { if (P(id)) P(id).anim = null; }, 2200); } }
        } else if (g.call) { g.callLeft -= dt; if (g.callLeft <= 0) { g.call = null; g.t = 0; ctx.sayAt(lead, "Time.", 1.2); } }
      }
    }
    if (!g) return;
    // wandered off mid-gathering: they carry on without him a while, then leave
    if (!here && ctx.dist(g.spot.x, g.spot.z) > 60 && g.t > 40) end();
  }
  function results() {
    const lead = P(g.lead);
    const coat = ctx.clean * 1.5;
    const mine = g.score + coat;
    const rivals = g.rivals.map(() => 1.2 + Math.random() * 2.2);
    const place = 1 + rivals.filter((r) => r > mine).length;
    const note = ctx.clean > 0.6 ? "and what a coat!" : ctx.clean < 0.35 ? "though somebody needs a bath." : "nice and tidy.";
    if (place === 1) { cues.toast("Best in Show", `Judge: “Lovely manners, ${note}”`); sfx.contestWinChime && sfx.contestWinChime(); bond(watchers(), 0.3); S.flags.ribbon = true; }
    else { cues.toast(place === 2 ? "Second place" : "Third place", `Judge: “Good effort, ${note}”`); bond(watchers(), 0.12); }
    ctx.sayAt(lead, place === 1 ? "Best in Show goes to... the brown fella!" : "Thank you, everyone!", 3);
    g.phase = "perform"; g.t = 0;
  }

  return {
    get active() { return on; },
    setOpen(v) {
      if (on === !!v) return;
      on = !!v; world.gate.setOpen(on ? 1 : 0);
      cast.setParkDogs(on ? 3 : 0, 7);   // other people's dogs, out for the day
      if (!on) end(); else { t = 0; nextAt = 2; }
    },
    update, options,
    set prefer(f) { prefer = f; },
    get gathering() { return g && { kind: g.kind, x: g.spot.x, z: g.spot.z, phase: g.phase, trick: g.trick, lead: g.lead, label: g.spot.label, hits: g.hits, calls: g.calls, window: g.window }; },
    /** Force the next gathering (the story asks for a lesson). */
    want(kind) {
      if (!on || (g && g.kind === kind)) return;
      if (kind === "lesson" && TRICKS.every((tr) => S.known[tr.id])) return;
      if (g) end(); start(kind);
    },
    markers: () => (g && on ? [{ x: g.spot.x, z: g.spot.z, kind: "crowd", icon: g.kind === "lesson" ? "✎" : g.kind === "frisbee" ? "◎" : "★" }] : []),
  };
}

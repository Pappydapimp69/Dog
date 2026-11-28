// game.js — the story engine and the systems it plays on.
//
// The story order, titles and cutscenes come from the narrative
// (core/narrative-data.js, through core/narrative.js). Each beat's PLAY is in
// beats.js as a short list of steps; this file runs them and owns the shared
// systems the steps use: interactions, tricks, carrying, warmth, Vega's
// patrol, saving, and the cues that point at the current step.
//
// One function, now(), decides the single thing the act button would do and
// every prompt is drawn from it.

import * as THREE from "three";
import { createNarrative } from "../core/narrative.js";
import { createCast } from "./cast.js";
import { createScentView } from "./scentview.js";
import { createCues } from "./cues.js";
import { createCinema } from "./cinema.js";
import { createTraffic } from "./traffic.js";
import { makeBeats } from "./beats.js";
import { createPark } from "./park.js";
import * as M from "../world/map.js";
import { P } from "../art/palette.js";

const SAVE_KEY = "biscuit-save-v1";
const ACTS = { "act-1": "Act I", "act-2": "Act II", "act-3": "Act III" };
export const TRICKS = [
  { id: "sit", name: "Sit", key: "trick1", anim: "sit", secs: 2.2 },
  { id: "shake", name: "Shake", key: "trick2", anim: "shake", secs: 2.4 },
  { id: "bow", name: "Curtain Call", key: "trick3", anim: "bow", secs: 2.8 },
];

export async function createGame({ stage, world, input, player, sfx, audio }) {
  const narrative = createNarrative();
  const cast = await createCast({ stage, world });
  const scent = createScentView({ stage, getRain: () => Math.min(1, stage.rainAmount()), shelterAt: M.shelterAt });
  const cues = createCues({ stage, world, input });
  const cinema = createCinema({ stage, player, input, cast, narrative });
  const traffic = createTraffic({ stage, world, audio: sfx });

  // ---- Biscuit's body
  const dog = cast.makeDog("biscuit", 1);
  stage.scene.add(dog);
  const dogUD = dog.userData || {};

  // ---- state
  const S = {
    phase: "title", beat: null, beatIdx: -1, steps: [], stepDone: [], flags: {},
    warmth: 1, useWarmth: false, notice: 0, useVega: false,
    dogAnim: null, dogAnimT: 0, carry: null, wet: 0,
    friends: {}, people: [], trickMenu: false, lastTrick: null, idleT: 0,
    checkpoint: { x: M.RAIL_X - 2, z: M.STREETS.delancey.at, h: -Math.PI / 2 },
    reduceMotion: false, t: 0, beatT: 0,
    busy: null, sniffHold: false, dirt: 0.55, known: {}, greeted: {},
  };
  const listeners = { trick: [], bark: [], lie: [], eat: [], sniff: [], "trick-unknown": [] };
  const on = (ev, fn) => listeners[ev].push(fn);
  const emit = (ev, ...a) => { for (const f of [...listeners[ev]]) f(...a); };
  let interactables = [];
  const temp = [];   // objects spawned for the current beat

  // ---- helpers handed to the beats
  const ctx = {
    S, player, cast, scent, cues, cinema, stage, world, traffic, sfx, narrative, input, dog, M, TRICKS,
    dist: (x, z) => Math.hypot(x - player.x, z - player.z),
    near: (x, z, r) => Math.hypot(x - player.x, z - player.z) < r,
    /** Register a thing the act/sniff/lie button can do while this beat lasts. */
    interact(o) { interactables.push({ verb: "act", r: 1.8, when: () => true, ...o }); return o; },
    removeInteract(id) { interactables = interactables.filter((i) => i.id !== id); },
    on(ev, fn) { on(ev, fn); temp.push({ off: () => { const l = listeners[ev]; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }); },
    spawnProp(type, args, x, z, rot = 0, { keep = false, y = null } = {}) {
      const fn = world.PR[type] || world.V[type] || world.B[type];
      let obj = fn ? fn(args || {}) : new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0xff00ff }));
      obj.position.set(x, y ?? world.groundAt(x, z), z); obj.rotation.y = rot;
      world.dynamic.add(obj);
      for (const w of obj.userData.windows || []) stage.addWindow(w);
      for (const l of obj.userData.lamps || []) stage.addLamp(l);
      if (!keep) temp.push({ obj });
      return obj;
    },
    removeObj(obj) { if (obj) obj.removeFromParent(); },
    place(x, z, h = player.heading, y = null) { player.place(x, z, h, y); },
    setDogAnim(a, secs = 0) { S.dogAnim = a; S.dogAnimT = secs; },
    checkpoint(x, z, h) { S.checkpoint = { x, z, h }; },
    playCut(cutOrBeat, o = {}) {
      const cut = typeof cutOrBeat === "string" ? narrative.cutscene(cutOrBeat) : cutOrBeat;
      if (!cut) return Promise.resolve();
      return new Promise((resolve) => cinema.play(cut, { ...o, onEnd: () => { o.onEnd && o.onEnd(); resolve(); } }));
    },
    wait: (secs) => new Promise((r) => { const end = S.t + secs; waits.push({ end, r }); }),
    /** A solid box for this beat only (h = absolute top; Infinity = wall). */
    solid(x, z, w, d, h = Infinity, tag = "beat") { const s = world.col.box(x, z, w, d, h, tag); temp.push({ off: () => { s.on = false; } }); return s; },
    carry(type) { setCarry(type); },
    get carrying() { return S.carry && S.carry.type; },
    befriend(id, amount = 1) {
      const f = S.friends[id]; if (!f) return;
      const before = f.rapport;
      f.rapport = Math.min(1, f.rapport + amount);
      if (before < 0.7 && f.rapport >= 0.7) { cues.toast("New friend", f.name); sfx.bondChime(true); save(); }
    },
    addFriend(id, name, role) { if (!S.friends[id]) S.friends[id] = { id, name, role, rapport: 0 }; return S.friends[id]; },
    friendsMade: () => Object.values(S.friends).filter((f) => f.rapport >= 0.7),
    save: () => save(),
    sayAt(actor, text, secs = 3) { bubbles.push({ actor, text, t: secs }); },
    busy: (anim, secs, onEnd) => busy(anim, secs, onEnd),
    get isBusy() { return !!S.busy; },
    /** Eat something: Biscuit stands still and eats for a moment, then it warms him. */
    eat(warmth, after) {
      busy("eat", 1.6, () => { S.warmth = Math.min(1, S.warmth + warmth); S.flags.fed = true; emit("eat"); after && after(); });
      sfx.collect && sfx.collect("bone");
    },
    knows: (trick) => !!S.known[trick],
    learn(trick) { if (S.known[trick]) return false; S.known[trick] = true; save(); return true; },
    /** 0 (filthy) .. 1 (clean): how people take to him. */
    get clean() { return 1 - S.dirt; },
    dirty(amount) { S.dirt = Math.min(1, S.dirt + amount); },
  };
  const waits = [];
  ctx.carryMakers = {};   // things to carry that aren't props (the park's frisbee)
  /** A listener for the whole game (ctx.on's are dropped when the beat ends). */
  ctx.listen = (ev, fn) => on(ev, fn);

  // speech bubbles (short lines over a person's head)
  const bubbles = [];
  const bubbleEl = document.createElement("div"); bubbleEl.id = "bubbles"; document.getElementById("hud").appendChild(bubbleEl);
  Object.assign(bubbleEl.style, { position: "absolute", inset: 0, pointerEvents: "none" });

  const park = createPark(ctx);
  ctx.park = park;
  const beats = makeBeats(ctx);
  const order = narrative.allBeatIds();

  // ---- carrying
  function setCarry(type) {
    if (S.carry) { S.carry.mesh.removeFromParent(); S.carry = null; }
    if (!type) return;
    let mesh;
    const fn = ctx.carryMakers[type] || world.PR[type === "ball" ? "tennisBall" : type];
    if (fn) mesh = fn({});
    else mesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 24, 16), new THREE.MeshStandardMaterial({ color: 0xc8e04a }));
    const sock = dogUD.mouth || dog;
    mesh.position.set(0, sock === dog ? 0.45 : 0, sock === dog ? 0.45 : 0);
    sock.add(mesh);
    S.carry = { type, mesh };
  }

  // ---- tricks menu
  const trickEl = document.getElementById("tricks");
  for (const tr of TRICKS) {
    const b = document.createElement("button");
    b.textContent = `${tr.name}`; b.dataset.trick = tr.id;
    b.onclick = () => doTrick(tr.id);
    trickEl.appendChild(b);
  }
  function doTrick(id) {
    const tr = TRICKS.find((t) => t.id === id); if (!tr) return;
    S.trickMenu = false; trickEl.classList.add("hidden");
    if (player.frozen || S.busy) return;
    if (!S.known[id]) { if (!S.lessonNear) cues.hint(`Biscuit doesn't know ${tr.name} yet. Kids in the park teach tricks.`, 3.5); emit("trick-unknown", id); return; }
    S.dogAnim = tr.anim; S.dogAnimT = tr.secs; S.lastTrick = id;
    player.vx = player.vz = 0;
    emit("trick", id);
  }

  // ---- busy: a short animation that holds Biscuit still (sniffing the ground,
  // eating, knocking a can over, greeting a dog); `onEnd` runs when it finishes
  function busy(anim, secs, onEnd) {
    S.busy = { anim, t: secs, onEnd }; player.lock = true; player.vx = player.vz = 0;
    S.trickMenu = false; trickEl.classList.add("hidden");
  }
  function updateBusy(dt) {
    if (!S.busy) return;
    S.busy.t -= dt;
    if (S.busy.t > 0) return;
    const b = S.busy; S.busy = null; player.lock = false;
    if (b.onEnd) b.onEnd();
  }
  // sniff: nose to the ground for a moment, then the scent lights up for a few
  // seconds; keep holding to keep the nose down (slow walk, trail stays lit)
  function startSniff(spot) {
    S.sniffHold = true;
    busy("sniff", 1.3, () => { scent.pulse(); emit("sniff"); if (spot && spot.run) spot.run(ctx); });
  }

  // ---- groom (alone) and greet (next to another dog), both on the groom button
  function nearDog() {
    let best = null, bd = 2.2;
    for (const a of cast.actors.values()) {
      if (a.kind !== "dog" || !a.visible || S.greeted[a.id + ":" + a.name]) continue;
      const d = Math.hypot(a.x - player.x, a.z - player.z); if (d < bd) { bd = d; best = a; }
    }
    return best;
  }
  function greet(a) {
    S.greeted[a.id + ":" + a.name] = true;   // ids are reused for different dogs; the name tells them apart
    // side by side, head to tail: each dog's nose at the other's tail
    const h = Math.atan2(a.x - player.x, a.z - player.z);
    const bx = a.x + Math.cos(h) * 0.42, bz = a.z - Math.sin(h) * 0.42;
    player.x = bx; player.z = bz; player.heading = h; player.vx = player.vz = 0;
    const roam = a.roam; a.roam = false; cast.stop(a); a.anim = "sniff"; a.faceTo = null;
    a.heading = h + Math.PI;
    busy("sniff", 2.4, () => { a.anim = null; a.roam = roam; S.wag = 0.9; setTimeout(() => { S.wag = 0.3; }, 1500); });
  }

  // ---- beats
  let beat = null;
  function enterBeat(id, { restored = false } = {}) {
    exitBeat();
    S.beat = id; S.beatIdx = order.indexOf(id);
    narrative.goTo(id);
    beat = beats[id] || { steps: [], auto: true };
    S.steps = beat.steps || []; S.stepDone = S.steps.map(() => false); S.beatT = 0;
    for (const st of S.steps) st._activated = false;
    S.useWarmth = !!beat.warmth; S.useVega = !!beat.vega;
    park.setOpen(!!beat.park);   // the park is open in daylight beats
    if (beat.sky) stage.setSky(beat.sky, restored ? 0 : (beat.skyFade ?? 3));
    S.mood = beat.mood || (id === "the-gate-opens" ? "win" : beat.warmth || /kennel|cinnamon|fence|caught/.test(id) ? "tender" : "explore");
    sfx.setMood(S.mood);
    cast.setCrowd(beat.crowd || 0, 7 + S.beatIdx);
    traffic.setDensity(beat.cars ?? 6);
    const act = narrative.actOfBeat(id);
    const actIdx = act ? Object.keys(ACTS).indexOf(act.id) : -1;
    const first = act && act.beats[0].id === id;
    const run = async () => {
      if (beat.spawn) { const s = typeof beat.spawn === "function" ? beat.spawn() : beat.spawn; player.place(s.x, s.z, s.h ?? 0); ctx.checkpoint(s.x, s.z, s.h ?? 0); }
      if (beat.enter) await beat.enter(ctx, { restored });
      if (first && !restored) cinema.card(ACTS[act.id] || "", act.title, "", 3.6);
      else if (!restored && !beat.noCard) cinema.card(ACTS[act.id] || "", narrative.beat(id).title, "", 2.6);
      if (beat.cutBefore && !restored) await ctx.playCut(id, beat.cutOpts ? beat.cutOpts(ctx) : {});
      if (beat.afterCut) await beat.afterCut(ctx, { restored });
      save();
      if (!S.steps.length) finishBeat();
      void actIdx;
    };
    run();
  }
  function exitBeat() {
    if (!beat) return;
    if (beat.exit) beat.exit(ctx);
    for (const t of temp) { if (t.obj) t.obj.removeFromParent(); if (t.off) t.off(); }
    temp.length = 0; interactables = [];
    S.flags.finishing = false;
    beat = null;
  }
  async function finishBeat() {
    if (!beat || S.flags.finishing) return;
    S.flags.finishing = true;
    const id = S.beat;
    if (beat.finish) await beat.finish(ctx);
    if (S.beat !== id) return;
    const i = order.indexOf(id);
    if (i < order.length - 1) enterBeat(order[i + 1]);
    else { S.phase = "end"; }
  }
  ctx.finishBeat = finishBeat;
  ctx.enterBeat = enterBeat;

  // ---- save
  function save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({ beat: S.beat, friends: S.friends, flags: { ...S.flags, finishing: false }, known: S.known, dirt: S.dirt, greeted: S.greeted }));
    } catch (e) { /* private mode */ }
  }
  function load() { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || "null"); } catch (e) { return null; } }

  // ---- what can the player do right now (the one source for prompts)
  function now() {
    if (cinema.active || player.frozen || S.busy) return null;
    let best = null, bd = 1e9;
    const hx = Math.sin(player.heading), hz = Math.cos(player.heading);
    for (const it of [...interactables, ...park.options()]) {
      if (it.when && !it.when()) continue;
      const x = typeof it.x === "function" ? it.x() : it.x, z = typeof it.z === "function" ? it.z() : it.z;
      const d = Math.hypot(x - player.x, z - player.z);
      if (d > it.r) continue;
      const facing = ((x - player.x) * hx + (z - player.z) * hz) / (d || 1);
      const score = d - facing * 0.6;
      if (score < bd) { bd = score; best = it; }
    }
    // next to a dog he hasn't met: the groom button becomes Greet (once per dog, just for fun)
    if (!best) { const a = nearDog(); if (a) best = { id: "greet-dog", verb: "groom", label: `Greet ${a.name || "the dog"}`, run: () => greet(a) }; }
    return best;
  }
  ctx.now = now;

  // ---- Vega's patrol (only while a beat asks for it; never after the story has caught him)
  const VEGA_LOOP = [
    { x: M.STREETS.grand.at - 3, z: M.STREETS.wren.at + 3 }, { x: M.STREETS.peralta.at + 3, z: M.STREETS.wren.at + 3 },
    { x: M.STREETS.peralta.at + 3, z: M.STREETS.delancey.at - 3 }, { x: M.STREETS.grand.at - 3, z: M.STREETS.delancey.at - 3 },
  ];
  let van = null, vanI = 0, vanSpeed = 5, chase = false, lostT = 0;
  function vegaUpdate(dt) {
    if (!S.useVega) { if (van) { van.removeFromParent(); van = null; } S.notice = Math.max(0, S.notice - dt * 0.2); return; }
    if (!van) {
      van = world.V.animalVan ? world.V.animalVan() : new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 5.4), new THREE.MeshStandardMaterial({ color: 0xffffff }));
      if (!world.V.animalVan) van.position.y = 1.2;
      world.dynamic.add(van);
      const s = VEGA_LOOP[2]; van.position.set(s.x, 0, s.z); vanI = 3;
      van.userData.beam = stage.glowSprite(0xfff2c8, 4, 0.5);
      van.add(van.userData.beam); van.userData.beam.position.set(0, 1, 3);
    }
    const tgt = chase ? nearestRoadPoint(player.x, player.z) : VEGA_LOOP[vanI];
    const dx = tgt.x - van.position.x, dz = tgt.z - van.position.z, d = Math.hypot(dx, dz);
    const sp = chase ? 7.2 : vanSpeed;
    if (d > 0.5) {
      const h = Math.atan2(dx, dz);
      van.rotation.y += (((h - van.rotation.y + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI) * Math.min(1, dt * 3);
      const mv = Math.min(d, sp * dt);
      van.position.x += Math.sin(van.rotation.y) * mv; van.position.z += Math.cos(van.rotation.y) * mv;
    } else if (!chase) vanI = (vanI + 1) % VEGA_LOOP.length;
    for (const w of van.userData.wheels || []) w.rotation.x += sp * dt / 0.35;
    // headlights: a cone ahead of the van
    const pdx = player.x - van.position.x, pdz = player.z - van.position.z, pd = Math.hypot(pdx, pdz);
    const fwd = (pdx * Math.sin(van.rotation.y) + pdz * Math.cos(van.rotation.y)) / (pd || 1);
    const los = world.col.rayBlocked(van.position.x, van.position.z, player.x, player.z, 1.0, 10) >= 1;
    const seen = pd < 18 && fwd > 0.55 && los;
    if (seen) S.notice = Math.min(1, S.notice + dt * (0.35 + (player.speed > 5 ? 0.25 : 0) + (S.dogAnim === "bark" ? 0.5 : 0)) * (0.7 + S.dirt * 0.6));
    else S.notice = Math.max(0, S.notice - dt * (chase ? 0.12 : 0.08));
    sfx.setMood(chase ? "alert" : S.mood || "explore");
    if (S.notice >= 1 && !chase) { chase = true; cues.toast("Spotted", "Vega's van is coming — get off the street!"); sfx.yelp && sfx.yelp(); }
    if (chase) {
      lostT = seen || pd < 10 ? 0 : lostT + dt;
      if (lostT > 3.5 || pd > 40) { chase = false; S.notice = 0.35; cues.toast("Lost her", "The van rolls on."); }
      if (pd < 3.4) caughtByVan();
    }
  }
  function nearestRoadPoint(x, z) {
    let best = null, bd = 1e9;
    for (const s of Object.values(M.STREETS)) {
      const p = s.axis === "x" ? { x: Math.max(s.from, Math.min(s.to, x)), z: s.at } : { x: s.at, z: Math.max(s.from, Math.min(s.to, z)) };
      const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  async function caughtByVan() {
    if (S.flags.vanCatch) return;
    S.flags.vanCatch = true; chase = false; player.frozen = true;
    await cinema.fadeTo(1, 0.6);
    const c = S.checkpoint; player.place(c.x, c.z, c.h); S.notice = 0;
    if (van) { const s = VEGA_LOOP[vanI]; van.position.set(s.x, 0, s.z); }
    cues.toast("Slipped the pole", "You wriggled free and ran. Stay out of her headlights.");
    await cinema.fadeTo(0, 0.8);
    player.frozen = false; S.flags.vanCatch = false;
  }
  ctx.vanPos = () => (van ? { x: van.position.x, z: van.position.z } : null);
  ctx.vega = {
    get chase() { return chase; },
    alarm(n = 1) { S.notice = Math.max(S.notice, n); if (n >= 1 && !chase) { chase = true; cues.toast("Spotted", "Vega's van is coming — get off the street!"); } },
    reset() { chase = false; S.notice = 0; if (van) { van.removeFromParent(); van = null; } },
  };

  // ---- per-frame
  let actHeld = 0;
  const api = {
    S, ctx,
    hasSave: () => !!(load() && load().beat),
    get phase() { return S.phase; },
    get beat() { return S.beat; },
    start({ fresh }) {
      S.phase = "play";
      cues.show(true);
      if (api.onStart) api.onStart();
      const sv = fresh ? null : load();
      if (fresh) { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } }
      if (sv && sv.beat && beats[sv.beat]) {
        S.friends = sv.friends || {}; Object.assign(S.flags, sv.flags || {});
        S.known = sv.known || {}; S.dirt = sv.dirt ?? S.dirt; S.greeted = sv.greeted || {};
        // a save from before tricks were learned in the park, past the beat that teaches them: he knows them
        if (order.indexOf(sv.beat) > order.indexOf("making-a-name")) for (const tr of TRICKS) S.known[tr.id] = true;
        enterBeat(sv.beat, { restored: true });
      } else enterBeat(order[0]);
    },
    /** test hooks */
    skipCut: () => cinema.skip(),
    jumpTo: (id) => enterBeat(id),
    now: () => { const n = now(); return n && { id: n.id, label: n.label, verb: n.verb }; },
    stepIndex: () => S.stepDone.findIndex((d) => !d),
    target: () => cues.target && { x: cues.target.actor ? cues.target.actor.x : cues.target.x, z: cues.target.actor ? cues.target.actor.z : cues.target.z, label: cues.target.label },

    update(dt, t) {
      S.t = t;
      for (let i = waits.length - 1; i >= 0; i--) if (S.t >= waits[i].end) { const w = waits.splice(i, 1)[0]; w.r(); }
      if (S.phase === "title") {
        // idle drift over the street behind the title
        stage.camera.position.set(M.RAIL_X - 30 + Math.sin(t * 0.05) * 6, 3.2, M.STREETS.delancey.at + 6);
        stage.camera.lookAt(M.RAIL_X, 2.5, M.STREETS.delancey.at);
        traffic.update(dt, t, { x: 9999, z: 9999 }, stage.camera.position);
        cast.update(dt, { x: 9999, z: 9999 }, t);
        return;
      }
      S.beatT += dt;
      // pause
      if (input.pressed("pause") && !cinema.active) togglePause();
      else if (paused) menuUpdate();
      if (paused) return;
      if (menuJustClosed) { menuJustClosed = false; return; } // the press that closed the menu is not also a game input

      updateBusy(dt);
      if (!input.held("sniff")) S.sniffHold = false;
      player.noseDown = S.sniffHold && !S.busy && !cinema.active;
      if (player.noseDown) scent.pulse(scent.LIT);
      // groom / greet (held): grooming cleans him very slowly
      S.grooming = false;
      if (!cinema.active && !player.frozen && !S.busy && !nearDog() && input.held("groom") && player.speed < 0.3 && player.onGround) {
        S.grooming = true; S.dirt = Math.max(0, S.dirt - dt * 0.006);
      }

      // tricks / bark / lie / sniff
      if (!cinema.active && !player.frozen && !S.busy) {
        if (input.pressed("sniff")) { const n0 = now(); startSniff(n0 && n0.verb === "sniff" ? n0 : null); }
        if (input.pressed("trick")) {
          S.trickMenu = !S.trickMenu; trickEl.classList.toggle("hidden", !S.trickMenu);
          // label each trick with the button that does it on the device in use
          for (const b of trickEl.children) { const tr = TRICKS.find((x) => x.id === b.dataset.trick); b.textContent = input.device === "touch" ? tr.name : `${tr.name}  ${input.glyph(tr.key)}`; }
        }
        for (const tr of TRICKS) if (input.pressed(tr.key)) doTrick(tr.id);
        if (S.trickMenu) for (const b of trickEl.children) b.classList.toggle("unknown", !S.known[b.dataset.trick]);
        if (input.pressed("bark")) { S.dogAnim = "bark"; S.dogAnimT = 0.6; sfx.bark(); emit("bark"); }
        if (input.pressed("lie")) { S.dogAnim = S.dogAnim === "lie" ? null : "lie"; S.dogAnimT = 0; if (S.dogAnim) emit("lie"); }
      }

      // the act button
      const n = now();
      if (n && !S.trickMenu) {
        const key = n.verb === "sniff" || n.verb === "lie" || n.verb === "groom" ? n.verb : "act";
        cues.prompt(n.verb === "trick" ? "trick" : key, typeof n.label === "function" ? n.label() : n.label);
        const hold = n.verb === "sniff" ? 0 : n.hold || 0;
        if (key === "sniff") { /* handled by startSniff above */ } else if (hold > 0) {
          if (input.held(key)) { actHeld += dt; if (actHeld >= hold) { actHeld = 0; n.run(ctx); } } else actHeld = 0;
        } else if (input.pressed(key) || (key === "lie" && input.pressed("act"))) n.run(ctx);
      } else { cues.prompt(null); actHeld = 0; }

      // body
      if (S.dogAnimT > 0) { S.dogAnimT -= dt; if (S.dogAnimT <= 0) S.dogAnim = null; }
      if (player.speed > 0.4 && S.dogAnim && S.dogAnim !== "carry") S.dogAnim = null;
      player.update(dt);
      // cars are solid
      const car = traffic.hitAt(player.x, player.z, 0.3);
      if (car) {
        const ax = car.lane.axis === "x";
        if (ax) player.z += Math.sign(player.z - car.z || 1) * 0.08; else player.x += Math.sign(player.x - car.x || 1) * 0.08;
      }
      player.updateCamera(dt, S.reduceMotion);
      cinema.update(dt);

      // warmth
      if (S.useWarmth) {
        const shelter = M.shelterAt(player.x, player.z);
        const rain = stage.rainAmount();
        let d = -0.004 - rain * 0.011 * (1 - shelter) - (S.flags.storm ? 0.012 : 0);
        for (const w of S.warmSpots || []) if (Math.hypot(w.x - player.x, w.z - player.z) < w.r) d = 0.09;
        S.warmth = Math.max(0, Math.min(1, S.warmth + d * dt));
        player.slow = S.warmth < 0.2 ? 0.72 : 1;
      } else { S.warmth = Math.min(1, S.warmth + dt * 0.05); player.slow = 1; }
      vegaUpdate(dt);
      if (!cinema.active) park.update(dt);

      // beat
      if (beat && !cinema.active) {
        if (beat.update) beat.update(dt, ctx);
        let active = -1;
        for (let i = 0; i < S.steps.length; i++) {
          if (!S.stepDone[i] && S.steps[i].done && S.steps[i].done(ctx)) {
            S.stepDone[i] = true;
            if (S.steps[i].onDone) S.steps[i].onDone(ctx);
            sfx.collect && sfx.collect("bone");
            const nxt = S.steps.find((s, k) => !S.stepDone[k]);
            if (nxt) cues.toast("Objective", typeof nxt.text === "function" ? nxt.text(ctx) : nxt.text);
          }
          if (!S.stepDone[i] && active < 0) active = i;
        }
        if (active < 0 && S.steps.length && !S.flags.finishing) finishBeat();
        const act = narrative.actOfBeat(S.beat);
        const shown = S.steps.filter((s, i) => !s.hidden || S.stepDone[i] || i === active);
        cues.objective(
          (act ? ACTS[act.id] + " · " : "") + (narrative.beat(S.beat)?.title || ""),
          beat.title ? beat.title : (narrative.beat(S.beat)?.title || ""),
          shown.map((s) => { const i = S.steps.indexOf(s); return { text: typeof s.text === "function" ? s.text(ctx) : s.text, done: S.stepDone[i], active: i === active, count: s.count ? s.count(ctx) : "" }; }),
        );
        const st = active >= 0 ? S.steps[active] : null;
        cues.setTarget(st && st.target ? st.target(ctx) : null);
        if (st && st.onActive && !st._activated) { st._activated = true; st.onActive(ctx); }
      } else if (cinema.active) cues.setTarget(null);
      document.getElementById("hud").classList.toggle("cine", cinema.active);

      // the dog model
      const wantWet = stage.rainAmount() > 0.1 && M.shelterAt(player.x, player.z) < 0.5 ? 1 : 0;
      S.wet += (wantWet - S.wet) * dt * (wantWet ? 0.15 : 0.03);
      dog.position.set(player.x, player.y, player.z);
      dog.rotation.y = player.heading;
      let anim = S.busy ? S.busy.anim : player.noseDown ? "sniff" : S.grooming ? "groom" : S.dogAnim;
      if (!anim && player.speed < 0.2) {
        S.idleT += dt;
        if (scent.on) anim = "sniff";
        else if (S.useWarmth && S.warmth < 0.25) anim = "shiver";
      } else S.idleT = 0;
      if (!player.onGround) anim = "jump";
      if (dogUD.update) dogUD.update(dt, { speed: player.speed, anim, wag: S.wag ?? 0.3, t });
      if (dogUD.wet !== undefined) dogUD.wet = S.wet;
      dogUD.dirt = S.dirt;
      if (S.carry && !dogUD.mouth) S.carry.mesh.position.set(0, 0.45, 0.45);

      // footsteps
      stepAcc += player.speed * dt;
      if (player.onGround && stepAcc > 0.55) { stepAcc = 0; sfx.footstep(Math.min(1, player.speed / 6), S.wet > 0.4); }

      // world systems
      scent.update(dt, t);
      cast.update(dt, player, t);
      traffic.update(dt, t, player);
      if (audio && audio.updateListener) {
        const C = stage.camera, f = new THREE.Vector3(); C.getWorldDirection(f);
        try { audio.updateListener(C.position.x, C.position.y, C.position.z, f.x, f.y, f.z); } catch (e) { /* optional */ }
      }

      // cues
      const people = [];
      for (const a of cast.actors.values()) {
        if (!a.visible || a.kind !== "person" || !a.name) continue;
        const f = S.friends[a.id];
        const tgt = cues.target && cues.target.actor === a;
        people.push({ key: a.id, x: a.x, y: a.y, z: a.z, name: a.name, icon: a.marker || (tgt ? "!" : null), cls: a.marker === "?" ? "quest" : tgt ? "quest" : f && f.rapport >= 0.7 ? "friend" : "person",
          bond: f ? f.rapport : null, mini: tgt ? "#ffcf4a" : a.marker ? "#ffcf4a" : "#4fe3c4", always: !!a.marker || tgt });
      }
      const extra = beat && beat.markers ? beat.markers(ctx) : [];
      if (van && S.useVega) extra.push({ x: van.position.x, z: van.position.z, kind: "danger", icon: "!" });
      extra.push(...park.markers());
      cues.update(dt, t, player, { people, extraMarkers: extra, sniffing: scent.amount > 0.6 && !cinema.active });
      cues.meters({ warm: S.useWarmth ? S.warmth : null, stamina: player.stamina, notice: S.useVega ? S.notice : null });
      updateBubbles(dt);
    },
  };
  let stepAcc = 0;

  function updateBubbles(dt) {
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.t -= dt;
      if (!b.el) { b.el = document.createElement("div"); Object.assign(b.el.style, { position: "absolute", transform: "translate(-50%,-100%)", background: "rgba(250,246,238,0.94)", color: "#221a10", padding: "6px 11px", borderRadius: "12px", font: "600 13px system-ui", maxWidth: "240px", textAlign: "center", boxShadow: "0 3px 10px rgba(0,0,0,0.35)" }); b.el.textContent = b.text; bubbleEl.appendChild(b.el); }
      const a = b.actor; const v = new THREE.Vector3(a.x, (a.y || 0) + 2.35, a.z).project(stage.camera);
      b.el.style.display = v.z < 1 ? "" : "none";
      b.el.style.left = ((v.x + 1) / 2 * innerWidth) + "px"; b.el.style.top = ((1 - v.y) / 2 * innerHeight) + "px";
      b.el.style.opacity = Math.min(1, b.t * 2);
      if (b.t <= 0) { b.el.remove(); bubbles.splice(i, 1); }
    }
  }

  // ---- pause + options
  let paused = false;
  const pauseEl = document.getElementById("pause");
  const btnResume = document.getElementById("btn-resume"), btnRestart = document.getElementById("btn-restart");
  const pauseKeys = document.getElementById("pause-keys");
  const KEYS_HELP = {
    pad: [["L stick", "move"], ["R stick", "look"], ["R3", "camera behind"], ["LT hold", "run"], ["RT", "sniff (hold: nose down)"], ["Ⓐ", "act"], ["Ⓑ", "jump"], ["Ⓧ", "bark"], ["Ⓨ", "tricks"], ["D-pad ◀▲▶", "Sit · Shake · Curtain Call"], ["LB", "groom / greet a dog"], ["RB", "lie down"], ["D-pad ▲▼ Ⓐ Ⓑ", "this menu"]],
    keys: [["WASD", "move"], ["mouse / drag", "look"], ["R", "camera behind"], ["Shift hold", "run"], ["F", "sniff (hold: nose down)"], ["E", "act"], ["Space", "jump"], ["B", "bark"], ["T or 1 2 3", "tricks"], ["G", "groom / greet a dog"], ["C", "lie down"], ["↑ ↓ E Esc", "this menu"]],
    touch: [["left thumb", "move"], ["drag right side", "look"], ["SNIFF", "tap, or hold for nose down"], ["TRICK", "tricks"], ["GROOM", "groom / greet a dog"]],
  };
  let menuItems = [], focusIx = 0, menuJustClosed = false, restartArmed = 0;
  function setFocus(i) {
    focusIx = (i + menuItems.length) % menuItems.length;
    menuItems.forEach((el, k) => el.classList.toggle("focus", k === focusIx && input.device !== "touch"));
  }
  function disarmRestart() { restartArmed = 0; btnRestart.textContent = "Restart story"; btnRestart.classList.remove("armed"); }
  function togglePause() {
    paused = !paused;
    pauseEl.classList.toggle("hidden", !paused);
    input.enabled = !paused;
    if (paused) {
      // a pad or keyboard player moves a highlight through the rows; Resume is the default
      menuItems = [optGuide.closest(".opt"), optMotion.closest(".opt"), optMute.closest(".opt"), btnResume, btnRestart];
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      pauseKeys.innerHTML = (KEYS_HELP[input.device] || KEYS_HELP.keys).map(([k, v]) => `<span><kbd>${k}</kbd> ${v}</span>`).join("");
      disarmRestart(); setFocus(3);
    } else menuJustClosed = true;
  }
  // restarting wipes the save, so it takes a second press (or click) to confirm
  function restart() {
    if (!restartArmed) { restartArmed = performance.now(); btnRestart.textContent = "Press again to restart"; btnRestart.classList.add("armed"); return; }
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
    location.reload();
  }
  function activate(el) {
    if (el === btnResume) return togglePause();
    if (el === btnRestart) return restart();
    const box = el.querySelector("input");
    box.checked = !box.checked; box.dispatchEvent(new Event("change"));
  }
  function menuUpdate() {
    if (restartArmed && performance.now() - restartArmed > 3000) disarmRestart();
    if (input.pressed("up") || input.pressed("navup")) { setFocus(focusIx - 1); disarmRestart(); }
    if (input.pressed("down") || input.pressed("navdown")) { setFocus(focusIx + 1); disarmRestart(); }
    if (input.pressed("act")) activate(menuItems[focusIx]);
    else if (input.pressed("skip")) togglePause(); // B backs out
  }
  btnResume.onclick = () => togglePause();
  btnRestart.onclick = () => restart();
  const optGuide = document.getElementById("opt-guide"), optMotion = document.getElementById("opt-motion"), optMute = document.getElementById("opt-mute");
  try {
    const o = JSON.parse(localStorage.getItem("biscuit-opts") || "{}");
    if (o.guide === false) optGuide.checked = false;
    if (o.motion) optMotion.checked = true;
  } catch (e) { /* ignore */ }
  const applyOpts = () => {
    cues.guides = optGuide.checked; S.reduceMotion = optMotion.checked;
    try { localStorage.setItem("biscuit-opts", JSON.stringify({ guide: optGuide.checked, motion: optMotion.checked })); } catch (e) { /* ignore */ }
  };
  optGuide.onchange = applyOpts; optMotion.onchange = applyOpts; applyOpts();
  optMute.checked = !!(audio && audio.muted);
  optMute.onchange = () => { try { audio && audio.setMuted(optMute.checked); } catch (e) { /* ignore */ } };
  addEventListener("keydown", (e) => { if (e.code === "KeyM") { try { audio && audio.toggleMute(); optMute.checked = !!audio.muted; } catch (er) { /* ignore */ } } });

  stage.setSky("rain-night", 0);
  stage.onThunder = () => setTimeout(() => sfx.thunder(), 400 + Math.random() * 900);
  traffic.setDensity(5);
  return api;
}

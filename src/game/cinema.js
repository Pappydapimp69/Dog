// cinema.js — plays the story's cutscenes.
//
// core/cutscene.js compiles an authored cutscene (prose shots, timed dialogue
// and effects) into camera moves, captions, effect and staging cues. This runs
// it: letterbox, caption, a camera that eases inside a shot and cuts between
// shots, staging cues handed to the beat that owns the scene, and skipping
// (act = next shot, hold skip = end the scene).

import { compileCutscene } from "../core/cutscene.js";

const $ = (id) => document.getElementById(id);

export function createCinema({ stage, player, input, cast, narrative }) {
  const ui = { root: $("cinema"), cap: $("caption"), fade: $("fade"), card: $("card") };
  let cur = null;
  let skipHeld = 0;
  ui.root.addEventListener("pointerdown", (e) => { e.preventDefault(); if (cur) next(); });

  function charPos(target) {
    const s = (target || "").toLowerCase();
    for (const a of cast.actors.values()) {
      const keys = [a.id, a.name && a.name.toLowerCase(), a.who].filter(Boolean);
      if (keys.some((k) => s.includes(String(k).toLowerCase().split(" ")[0]))) return { x: a.x, z: a.z };
    }
    if (cur && cur.extra) for (const [k, p] of Object.entries(cur.extra)) if (s.includes(k)) return typeof p === "function" ? p() : p;
    return null;
  }

  function next() {
    if (!cur) return;
    const shots = cur.c.shots;
    const nt = shots.find((s) => s.t > cur.t + 0.05);
    const target = nt ? nt.t : cur.c.dur;
    cur.jump = target;
  }

  function end() {
    if (!cur) return;
    const c = cur; cur = null;
    // run anything that never fired so the world ends in the scene's end state
    for (const f of c.c.effectsAfter(c.prev)) c.onEffect && c.onEffect(f, true);
    for (const s of c.c.stagingAfter(c.prev)) c.onStage && c.onStage(s, true);
    ui.root.classList.add("hidden"); ui.cap.textContent = "";
    player.cutCam = null; player.frozen = c.wasFrozen;
    input.enabled = true;
    c.onEnd && c.onEnd();
  }

  const api = {
    get active() { return !!cur; },
    /**
     * play(cut, { onStage(cue), onEffect(type), onEnd(), anchor:{x,z}, extra:{word:{x,z}} })
     * `cut` is a narrative cutscene block, or a hand-written one in the same shape.
     */
    play(cut, o = {}) {
      if (cur) end();
      const c = compileCutscene(cut, {
        getDog: () => ({ x: player.x, z: player.z }), dogY: player.y + 0.3, heading: player.heading,
        nameOf: (id) => narrative.nameOf(id), charPos, locationAnchor: o.anchor || null,
      });
      cur = { c, t: 0, prev: -1, shot: -1, ...o, wasFrozen: player.frozen, jump: null };
      player.frozen = true; player.cutCam = true; input.enabled = false;
      ui.root.classList.remove("hidden");
      const sk = document.getElementById("cinema-skip");   // the skip hint names the button on the device in use
      if (sk) sk.innerHTML = input.device === "touch" ? "tap for the next shot" : `hold <kbd>${input.glyph("skip")}</kbd> to skip`;
      skipHeld = 0;
    },
    skip() { if (cur) { cur.t = cur.c.dur; end(); } },
    update(dt) {
      if (!cur) return;
      if (input.pressed("act")) next();
      if (input.held("skip") || input.held("pause")) { skipHeld += dt; if (skipHeld > 0.6) { api.skip(); return; } } else skipHeld = 0;
      const prevT = cur.t;
      cur.t = cur.jump != null ? cur.jump : cur.t + dt;
      cur.jump = null;
      for (const f of cur.c.effectsBetween(prevT, cur.t)) cur.onEffect && cur.onEffect(f, false);
      for (const s of cur.c.stagingBetween(prevT, cur.t)) cur.onStage && cur.onStage(s, false);
      cur.prev = cur.t;
      if (cur.t >= cur.c.dur) { end(); return; }
      const cam = cur.c.cameraAt(cur.t, { x: player.x, z: player.z });
      const k = cam.shot !== cur.shot ? 1 : 1 - Math.pow(0.02, dt);
      cur.shot = cam.shot;
      const C = stage.camera;
      // keep the eye above the kerb/roads and out of walls
      const ey = Math.max(cam.eye.y, player.y + 0.25);
      C.position.x += (cam.eye.x - C.position.x) * k; C.position.y += (ey - C.position.y) * k; C.position.z += (cam.eye.z - C.position.z) * k;
      C.lookAt(cam.look.x, Math.max(cam.look.y, player.y + 0.3), cam.look.z);
      const cap = cur.c.captionAt(cur.t);
      if (ui.cap.textContent !== cap) ui.cap.textContent = cap;
    },
    /** Black fade: fadeTo(1) out, fadeTo(0) in. */
    fadeTo(v, secs = 0.8) { ui.fade.style.transition = `opacity ${secs}s`; ui.fade.style.opacity = v; return new Promise((r) => setTimeout(r, secs * 1000)); },
    /** A centred title card for a few seconds. */
    card(kicker, title, sub = "", secs = 3.5) {
      ui.card.querySelector(".card-kicker").textContent = kicker;
      ui.card.querySelector(".card-title").textContent = title;
      ui.card.querySelector(".card-sub").textContent = sub;
      ui.card.classList.remove("hidden");
      ui.card.style.animation = "none"; void ui.card.offsetWidth; ui.card.style.animation = "";
      clearTimeout(api._cardT);
      api._cardT = setTimeout(() => ui.card.classList.add("hidden"), secs * 1000);
    },
  };
  return api;
}

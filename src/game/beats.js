// beats.js — how each story beat PLAYS.
//
// Titles, order and cutscenes come from the narrative. Here each beat sets its
// hour (sky), the people in it, and a short list of steps. A step is
// { text, target(ctx) -> {x,z,label,actor?,r?}, done(ctx) -> bool }; the engine
// shows the steps as a checklist, points every cue at the active step's
// target, and moves on when the last one is done.
//
// Design rules the beats keep (worked out from the story, not bolted on):
//  - The scent is the main wayfinding; markers are the fallback the player can
//    switch off. A step that follows a scent targets the trail's next corner,
//    so the beacon and the ribbon agree.
//  - A mechanic shows up where the story needs it and leaves when it doesn't:
//    warmth only on the rain nights, Vega's van only on the days she hunts him.
//  - Nothing can be pre-solved: a beat's people and props exist only once the
//    beat is entered.

import * as THREE from "three";
import * as M from "../world/map.js";
import { surrenderGain, SURRENDER_SECONDS, HOLD_STAMPS } from "../core/story.js";
import { recognitionVoices } from "../core/reputation.js";
import { P } from "../art/palette.js";

const D = M.STREETS.delancey.at, W = M.STREETS.wren.at, G = M.STREETS.grand.at, PE = M.STREETS.peralta.at;

export function makeBeats(ctx) {
  const { S, player, cast, scent, cues, cinema, stage, world, sfx } = ctx;
  const T = world.things;
  const door = (rec, fb) => (rec && rec.door ? { x: rec.door.x, z: rec.door.z } : fb);
  const STOOP = door(T.wrenStreet44, { x: 2, z: 44 });
  const STOOP_STAND = { x: STOOP.x, z: Math.min(STOOP.z - 1.2, 43.6) };
  const BAKERY = door(T.bakery, { x: 62, z: 46 });
  const BAKERY_FRONT = { x: BAKERY.x, z: Math.min(BAKERY.z - 1.4, 44) };
  const HOUSE = T.clapboardHouse;
  const PORCH = HOUSE && HOUSE.ud.porch ? HOUSE.toWorld(HOUSE.ud.porch) : { x: -41.5, z: -17 };
  const AS = T.animalServices;
  const KENNEL = AS && AS.ud.kennels && AS.ud.kennels.length ? AS.toWorld(AS.ud.kennels[1] || AS.ud.kennels[0]) : { x: -8, z: -82 };
  const DESK = AS && AS.ud.desk ? AS.toWorld(AS.ud.desk) : { x: -8, z: -62 };
  const VENT = M.PLACES["dryer-vent"];
  const UNDER = { x: M.RAIL_X - 4, z: D + 2.5 };
  const CORNER_OUT = { x: M.FENCE_CORNER.x + 2.2, z: M.FENCE_CORNER.z - 1.5 };
  const GATE_OUT = { x: M.PARK_GATE.x + 2.6, z: M.PARK_GATE.z };

  // the night trail from the underpass to her door
  const TRAIL = [
    { x: M.RAIL_X - 5, z: D + 4.5 }, { x: 92, z: D + 7.6 }, { x: G + 8, z: D + 7.6 }, { x: G + 8, z: W - 8 },
    { x: G + 8, z: W + 8.2 }, { x: G - 5, z: W + 8.4 }, { x: STOOP_STAND.x + 6, z: W + 8.4 }, STOOP_STAND,
  ];
  const TRAIL_TURNS = [2, 3, 5, 7];   // the corners the cues point at, in order
  // Maya's morning walk: her stoop, up Grand for coffee at the corner grocery, back down, across to the bakery
  const MORNING = [
    STOOP_STAND, { x: G - 8.5, z: W + 8.4 }, { x: G - 8.5, z: W - 8.2 }, { x: G - 8.5, z: 6 },
    { x: G - 8.5, z: W - 8.2 }, { x: G - 8.5, z: W + 7.6 }, { x: G + 8, z: W + 7.6 }, BAKERY_FRONT,
  ];
  const GROCERY_STOP = 3;

  // ------------------------------------------------------------ small helpers
  const ACTOR_OPTS = { maya: { walkSpeed: 1.7 }, vega: { walkSpeed: 1.5 }, lupe: { walkSpeed: 1.1 }, dennis: { walkSpeed: 1.6 } };
  const spawn = (id, x, z, heading = 0, extra = {}) => cast.spawn(id, { who: id, x, z, heading, ...ACTOR_OPTS[id], ...extra });
  const face = (a, p) => { if (a) a.faceTo = { x: p.x, z: p.z }; };
  const toward = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
  const tgt = (p, label, r) => ({ x: p.x, z: p.z, label, r });
  /** A goal found by smell: no marker shows until a sniff lights its trail up close. */
  const smell = (p, label, r, revealR) => ({ ...tgt(p, label, r), scent: true, revealR });
  let mayaScentAcc = 0;
  /** Maya leaves her own trail as she walks. */
  function mayaTrail(dt) {
    const m = cast.get("maya"); if (!m || m.speed < 0.2) return;
    mayaScentAcc += dt;
    if (mayaScentAcc > 0.25) { mayaScentAcc = 0; scent.emit("maya", m.x, m.z); }
  }
  /** Staging cues the cutscene compiler finds in the authored shots. */
  const stageCue = (who, opts = {}) => (cue) => {
    const a = cast.get(who);
    switch (cue) {
      case "dog-sit": case "dog-walk-then-sit": ctx.setDogAnim("sit", 6); break;
      case "dog-eat": ctx.setDogAnim("eat", 3); break;
      case "dog-look": ctx.setDogAnim(null); break;
      case "human-crouch": case "human-offer": if (a) { cast.stop(a); a.anim = "kneel-offer"; face(a, player); } break;
      case "char-stop-turn": if (a) { cast.stop(a); a.anim = "look-around"; face(a, player); } break;
      case "human-turn": if (a) { a.anim = "idle"; a.faceTo = null; a.heading += Math.PI; } break;
      case "char-enter": if (a && opts.enterPath) cast.walk(a, opts.enterPath); break;
      case "char-leave": if (a && opts.leavePath) { a.anim = null; cast.walk(a, opts.leavePath, a.walkSpeed, opts.onLeft); } break;
      case "car-leave": if (opts.onCarLeave) opts.onCarLeave(); break;
      default: break;
    }
  };
  const effect = (fx) => {
    if (/scent-view-awakening|scent-return|scent-confluence|scent-celebration|scent-override|dual-scent/.test(fx)) scent.force(true);
    if (/scent-fade|scent-washout/.test(fx)) scent.force(false);
    if (/thunder/.test(fx)) { sfx.thunder(); }
    if (/cut-to-black/.test(fx)) cinema.fadeTo(1, 0.3).then(() => cinema.fadeTo(0, 1.2));
    if (/cut-to-white/.test(fx)) { const f = document.getElementById("fade"); f.style.background = "#fff"; cinema.fadeTo(1, 0.4).then(() => cinema.fadeTo(0, 1.5)).then(() => { f.style.background = "#000"; }); }
    if (/memory-flash/.test(fx)) memory("A man laughing. “Big finish, Biscuit. Curtain call.”");
    if (/title-card/.test(fx)) cinema.card("", "Biscuit", "a dog story", 4);
  };
  const releaseScent = () => scent.force(null);
  function memory(text) {
    cinema.card("memory", "", text, 3.4);
    sfx.bondChime && sfx.bondChime(true);
  }
  /** Hold-to-sniff at a spot. */
  function sniffSpot(id, p, label, run, r = 2.4) {
    return ctx.interact({ id, x: p.x, z: p.z, r, verb: "sniff", hold: 1.1, label, run });
  }

  // food + warmth for the rain nights
  function nightNeeds({ needWarm = true } = {}) {
    S.flags.fed = S.flags.fed || false;
    const foods = world.props.filter((p) => (p.type === "trashCan" || p.type === "dumpster") && Math.abs(p.x) < 100 && p.z > -60 && p.z < 60);
    for (const f of foods) {
      const key = "food" + f.x.toFixed(0) + f.z.toFixed(0);
      if (S.flags[key]) continue;
      scent.source(key, f.x, f.z, "food", 0.8);
      ctx.interact({
        id: key, x: f.x, z: f.z, r: 1.9,
        label: f.type === "dumpster" ? "Nose the lid open" : "Knock the can over",
        run: () => {
          S.flags[key] = true; ctx.removeInteract(key); scent.dropSource(key);
          // up on the hind legs and shove it over, then eat where it spilled
          player.heading = Math.atan2(f.x - player.x, f.z - player.z);
          ctx.busy("rear", 0.75, () => {
            if (f.obj.userData.tip) tipAnim(f.obj); else if (f.obj.userData.setLid) f.obj.userData.setLid(1);
            sfx.land && sfx.land(0.8); ctx.dirty(0.05);
            ctx.busy("stand", 0.35, () => ctx.eat(0.4, () => cues.hint("Scraps. Cold, but food — you feel warmer.", 3)));
          });
        },
      });
    }
    S.warmSpots = [{ x: VENT.x, z: VENT.z, r: 2.4 }];
    scent.source("vent", VENT.x, VENT.z - 0.6, "warm", 1);
  }
  function tipAnim(obj) {
    let t = 0; const id = setInterval(() => { t = Math.min(1, t + 0.05); obj.userData.tip(t); if (t >= 1) clearInterval(id); }, 16);
  }

  // pigeons (for Mr. Dade): a few plump grey birds that peck and scatter
  function pigeons(x, z, n = 5) {
    const g = new THREE.Group();
    const body = new THREE.MeshStandardMaterial({ color: P.ramp("steel", 7)[2], roughness: 0.8 });
    const neck = new THREE.MeshStandardMaterial({ color: 0x4f6f6a, roughness: 0.5, metalness: 0.3 });
    const birds = [];
    for (let i = 0; i < n; i++) {
      const b = new THREE.Group();
      const bd = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), body); bd.scale.set(0.9, 0.85, 1.35); bd.position.y = 0.13; b.add(bd);
      const hd = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), neck); hd.position.set(0, 0.24, 0.12); b.add(hd);
      const bk = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.05, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a2f2a })); bk.position.set(0, 0.235, 0.18); b.add(bk);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.14), body); tl.position.set(0, 0.14, -0.17); tl.rotation.x = 0.3; b.add(tl);
      b.position.set(x + (Math.random() - 0.5) * 2.2, world.groundAt(x, z), z + (Math.random() - 0.5) * 2.2);
      b.rotation.y = Math.random() * 6.28;
      b.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      g.add(b); birds.push({ b, vy: 0, fly: false, ph: Math.random() * 6 });
    }
    world.dynamic.add(g);
    return {
      g, birds,
      scatter() { for (const p of birds) { p.fly = true; p.vy = 3 + Math.random() * 2; p.vx = (Math.random() - 0.5) * 4; p.vz = (Math.random() - 0.5) * 4; } },
      update(dt, t) {
        for (const p of birds) {
          if (p.fly) { p.b.position.x += p.vx * dt; p.b.position.z += p.vz * dt; p.b.position.y += p.vy * dt; p.vy += 0.6 * dt; }
          else p.b.children[1].position.y = 0.24 - Math.max(0, Math.sin(t * 5 + p.ph)) * 0.08;
        }
      },
    };
  }

  // ======================================================================
  const B = {};

  // ---------------------------------------------------------------- ACT 1
  B["cold-open-taillights"] = {
    sky: "rain-night", skyFade: 0, cars: 0, cutBefore: true, noCard: true,
    spawn: { x: M.RAIL_X - 3, z: D + 1.6, h: -Math.PI / 2 },
    enter() {
      const sedan = ctx.spawnProp("dennisSedan", {}, M.RAIL_X - 1, D + 3.1, -Math.PI / 2);
      spawn("dennis", M.RAIL_X - 1.2, D + 1.6, Math.PI);
      ctx.setDogAnim("sit", 999);
      this.sedan = sedan; this.leaving = false;
    },
    cutOpts() {
      const self = this;
      return { anchor: UNDER, extra: { car: () => ({ x: self.sedan.position.x, z: self.sedan.position.z }), sedan: () => ({ x: self.sedan.position.x, z: self.sedan.position.z }) },
        onStage: stageCue("dennis", { onCarLeave: () => { self.leaving = true; cast.remove("dennis"); } }), onEffect: effect };
    },
    update(dt) { if (this.leaving && this.sedan) { this.sedan.position.x -= dt * 9; for (const w of this.sedan.userData.wheels || []) w.rotation.x -= dt * 25; } },
    exit() {
      cast.remove("dennis"); ctx.setDogAnim(null);
      cues.hint(ctx.input.device === "touch" ? "Left thumb to move, drag the right side to look." : "Move with WASD or the arrows, look with the mouse, Shift to run.", 6);
    },
  };

  B["a-treat-in-the-rain"] = {
    sky: "rain-night", cars: 0, cutBefore: true,
    spawn: { x: M.RAIL_X - 3.5, z: D + 2.4, h: -Math.PI / 2 },
    enter() {
      ctx.setDogAnim("lie", 999);
      spawn("maya", M.RAIL_X - 1, D + 6.6, -Math.PI / 2);
      cast.walk("maya", [{ x: M.RAIL_X - 4, z: D + 5.5 }]);
    },
    cutOpts() {
      return { anchor: UNDER, onEffect: effect, onStage: stageCue("maya", {
        leavePath: TRAIL.slice(1), enterPath: [{ x: M.RAIL_X - 5, z: D + 4.8 }],
      }) };
    },
    async afterCut() {
      ctx.setDogAnim(null);
      releaseScent();
      const m = cast.get("maya");
      if (m && !m.path) cast.walk(m, TRAIL.slice(1));
      scent.layRoute("maya", TRAIL);
      cues.hint(`Press ${ctx.input.glyph("sniff")} to sniff for her trail. Hold it to keep your nose down.`, 7);
    },
    exit() {},
  };

  B["the-trail-through-the-rain"] = {
    sky: "rain-night", cars: 2, warmth: true,
    spawn: { x: M.RAIL_X - 4.5, z: D + 3.5, h: -Math.PI / 2 },
    enter(c, { restored }) {
      S.warmth = Math.max(S.warmth, 0.85);
      if (restored || !scent.field.nodes.some((n) => n.id === "maya")) scent.layRoute("maya", TRAIL);
      const m = cast.get("maya");
      if (m) cast.walk(m, TRAIL.slice(2), 2.0, (a) => cast.remove(a.id));
      this.turn = 0; this.refresh = 0; this.sniffed = 0;
      ctx.on("sniff", () => { this.sniffed++; });
    },
    update(dt) {
      mayaTrail(dt);
      // once she's out of sight up the street she is only a scent
      const m = cast.get("maya"); if (m && ctx.dist(m.x, m.z) > 26) cast.remove("maya");
      // the corners she turned at
      const tp = TRAIL[TRAIL_TURNS[this.turn]];
      if (this.turn < TRAIL_TURNS.length - 1 && ctx.near(tp.x, tp.z, 6)) this.turn++;
      // rain erodes what's behind; what's ahead stays readable
      this.refresh -= dt;
      if (this.refresh <= 0) {
        this.refresh = 4;
        const i0 = TRAIL_TURNS[Math.max(0, this.turn - 1)];
        scent.layRoute("maya", TRAIL.slice(Math.max(0, i0 - 1)), 1.4);
      }
    },
    steps: [
      { text: () => `Press ${ctx.input.glyph("sniff")} to sniff for her trail`, done: () => B["the-trail-through-the-rain"].sniffed > 0 },
      { text: "Follow the amber trail through the rain", target: () => smell(STOOP_STAND, "Her door", 2), done: () => ctx.near(STOOP_STAND.x, STOOP_STAND.z, 3.5) },
    ],
  };

  B["the-locked-door"] = {
    sky: "rain-night", cars: 2, warmth: true,
    spawn: () => ({ x: STOOP_STAND.x + 1, z: STOOP_STAND.z - 2.2, h: 0 }),
    enter() {
      this.scratched = false;
      ctx.interact({ id: "door", x: STOOP.x, z: STOOP.z, r: 2.6, label: "Scratch at the door", run: () => {
        this.scratched = true; ctx.setDogAnim("scratch", 2.4); ctx.removeInteract("door");
        sfx.yelp && setTimeout(() => sfx.yelp(), 1200);
        const win = T.wrenStreet44 && T.wrenStreet44.ud.mayaWindow;
        cues.hint("Three floors up, a light comes on. Then off.", 4.5);
        void win;
      } });
    },
    steps: [
      { text: "Scratch at her door", target: () => tgt(STOOP, "Her door", 1), done: () => B["the-locked-door"].scratched },
    ],
    async finish() {
      await ctx.wait(3.5);
      cinema.card("", "You will know this door.", "", 3);
      await ctx.wait(2.5);
    },
  };

  B["first-night-alive"] = {
    sky: "rain-night", cars: 3, warmth: true, vega: true,
    spawn: () => ({ x: STOOP_STAND.x, z: STOOP_STAND.z - 1.6, h: Math.PI }),
    enter() {
      S.flags.fed = false; S.flags.slept = false;
      nightNeeds();
      ctx.interact({ id: "sleep", x: VENT.x, z: VENT.z, r: 2.3, verb: "lie", label: () => (S.flags.fed ? "Curl up against the warm vent" : "Too hungry to sleep — find food first"),
        run: () => { if (!S.flags.fed) { cues.hint("Your belly won't let you settle. Food first.", 3); return; } S.flags.slept = true; ctx.dirty(0.04); ctx.setDogAnim("sleep", 999); } });
    },
    steps: [
      { text: "Find something to eat (bins, dumpsters)", target: () => {
          // nearest unopened food
          let best = null, bd = 1e9;
          for (const p of world.props) if ((p.type === "trashCan" || p.type === "dumpster") && !S.flags["food" + p.x.toFixed(0) + p.z.toFixed(0)] && Math.abs(p.x) < 100 && p.z > -60 && p.z < 60) {
            const d = ctx.dist(p.x, p.z); if (d < bd) { bd = d; best = p; }
          }
          return best ? smell(best, "Food", 1.2) : null;
        }, done: () => S.flags.fed },
      { text: "Find somewhere warm to sleep", target: () => smell(VENT, "Warm air", 1.6), done: () => S.flags.slept },
    ],
    async finish() {
      ctx.vega.reset();
      await ctx.wait(1.2);
      await cinema.fadeTo(1, 1.5);
      stage.setSky("predawn", 0);
      cinema.card("", "4:40 a.m.", "The rain quits. Every smell in the city comes back.", 3.2);
      await ctx.wait(2.5);
    },
    exit() { S.warmSpots = []; scent.dropSource("vent"); for (const k of Object.keys(S.flags)) if (k.startsWith("food")) scent.dropSource(k); },
  };

  B["dawn-and-cinnamon"] = {
    sky: "predawn", skyFade: 0, cars: 2,
    spawn: () => ({ x: VENT.x, z: VENT.z, h: Math.PI }),
    async enter() {
      ctx.setDogAnim(null);
      await cinema.fadeTo(0, 1.5);
      this.met = false;
      cues.hint(`You're a mess. Hold ${ctx.input.glyph("groom")} to groom — people take to a clean dog.`, 6);
    },
    steps: [
      { text: "Go back to her door", target: () => tgt(STOOP_STAND, "Her door", 1.5), done: () => ctx.near(STOOP_STAND.x, STOOP_STAND.z, 2.6) },
    ],
    async finish() {
      stage.setSky("dawn", 6);
      const m = spawn("maya", STOOP.x, STOOP.z + 0.4, Math.PI);
      sfx.levelChime && sfx.levelChime();
      await ctx.wait(1.2);
      cast.walk(m, [{ x: STOOP_STAND.x + 0.6, z: STOOP_STAND.z - 0.2 }]);
      await ctx.wait(1.6);
      face(m, player); m.anim = "crouch";
      ctx.sayAt(m, "You again? I said find a doorway.", 3.5);
      await ctx.wait(3.2);
      ctx.sayAt(m, "Half a roll. Lupe counts them, so — shh.", 3);
      ctx.eat(0.3);
      await ctx.wait(2.6);
      m.anim = null;
    },
  };

  // ---------------------------------------------------------------- ACT 2
  B["crossing-the-grid"] = {
    sky: "morning", cars: 12, crowd: 18,
    spawn: () => ({ x: STOOP_STAND.x - 1.5, z: STOOP_STAND.z - 1.5, h: Math.PI / 2 }),
    enter() {
      let m = cast.get("maya");
      if (!m) m = spawn("maya", STOOP_STAND.x + 0.6, STOOP_STAND.z, Math.PI / 2);
      this.leg = 0; this.lostT = 0; this.arrived = false; this.crowdT = 0;
      const go = () => {
        if (this.leg === GROCERY_STOP) {
          cast.walk(m, MORNING.slice(1, GROCERY_STOP + 1), 1.75, () => { m.faceTo = { x: 30, z: 6 }; setTimeout(() => { this.leg = GROCERY_STOP + 1; go(); }, 4200); });
          ctx.sayAt(m, "Coffee first. Then I'm a person.", 2.5);
        } else {
          cast.walk(m, MORNING.slice(GROCERY_STOP + 1), 1.75, () => { this.arrived = true; });
        }
      };
      this.leg = GROCERY_STOP; go();
    },
    update(dt) {
      mayaTrail(dt);
      // commuters lay their own scents: the braid Biscuit has to read through
      this.crowdT += dt;
      if (this.crowdT > 0.3) {
        this.crowdT = 0;
        for (const a of cast.crowd) if (Math.hypot(a.x - player.x, a.z - player.z) < 35) scent.emit("crowd", a.x, a.z, { force: true, y: 0.3 + Math.random() * 0.4 });
      }
      const m = cast.get("maya");
      if (m) { const d = ctx.dist(m.x, m.z); this.lostT = d > 28 ? this.lostT + dt : 0; if (this.lostT > 0.1 && Math.round(this.lostT * 10) === 40) cues.hint(`Lost her? Sniff (${ctx.input.glyph("sniff")}) — the amber thread is hers.`, 4); }
    },
    steps: [
      { text: "Follow Maya through the morning crowd", target: () => { const m = cast.get("maya"); return m ? { actor: m, label: "Maya" } : null; }, done: () => B["crossing-the-grid"].arrived && ctx.near(BAKERY_FRONT.x, BAKERY_FRONT.z, 9) },
    ],
    exit() { scent.clear("crowd"); },
  };

  B["the-under-scent"] = {
    sky: "morning", cars: 10, crowd: 10, cutBefore: true,
    spawn: () => ({ x: BAKERY_FRONT.x - 3, z: BAKERY_FRONT.z - 1.5, h: Math.PI / 2 }),
    enter() {
      const m = cast.get("maya") || spawn("maya", BAKERY_FRONT.x, BAKERY_FRONT.z, Math.PI);
      cast.place(m, BAKERY_FRONT.x, BAKERY_FRONT.z, toward(BAKERY_FRONT, player));
      this.bowl = ctx.spawnProp("waterBowl", { full: true }, BAKERY_FRONT.x - 1.4, BAKERY_FRONT.z + 0.4, 0, { keep: true });
    },
    cutOpts() { return { anchor: BAKERY_FRONT, onEffect: effect, onStage: stageCue("maya", { leavePath: [BAKERY] }) }; },
    async afterCut() {
      releaseScent(); cast.remove("maya");
      // the under-scent: faint blue under hers, planted, not explained
      scent.layRoute("errol", [BAKERY_FRONT, { x: BAKERY_FRONT.x - 6, z: BAKERY_FRONT.z }], 1.6);
      S.warmth = 1;
    },
  };

  const FRIENDS = [
    { id: "lupe", who: "lupe", name: "Lupe", role: "baker", at: () => ({ x: BAKERY_FRONT.x + 2.2, z: BAKERY_FRONT.z + 0.4 }), want: "trick:sit",
      ask: "Off my stoop. ...Unless you can sit. Can you sit?", thanks: "Huh. Better manners than my customers. Here." },
    { id: "dade", who: "generic", seed: 4401, name: "Mr. Dade", role: "laundromat", at: () => ({ x: G - 7.4, z: -15 }), want: "bark-pigeons",
      ask: "Pigeons on my awning again. Bark 'em off for me?", thanks: "Ha! Look at 'em scatter! You're hired." },
    { id: "theo", who: "generic", seed: 77, scale: 0.68, name: "Theo", role: "kid", at: () => ({ x: -22, z: W + 8.6 }), want: "fetch-toy",
      ask: "I lost my red ball. It rolled. Can you find it?", thanks: "MOM! The dog got my ball! It's all slobbery!" },
    { id: "ruiz", who: "generic", seed: 2302, name: "Ms. Ruiz", role: "crossing guard", at: () => ({ x: G - 8, z: D + 8.2 }), want: "trick:shake",
      ask: "Morning, sir. On my corner, we shake. Paw?", thanks: "There he is. Same time tomorrow, sir." },
  ];
  const TOY = { x: -36, z: W - 7.6 };

  // the park lesson, as a target: the kid if a lesson is on, else the park gate
  const lessonTarget = () => {
    const g = ctx.park.gathering, kid = g && g.kind === "lesson" && cast.get(g.lead);
    return kid ? { actor: kid, label: "Kids teaching tricks" } : tgt({ x: M.PARK_GATE.x - 3, z: M.PARK_GATE.z }, "The park", 2);
  };
  B["making-a-name"] = {
    sky: "noon", cars: 12, crowd: 12, vega: true, park: true,
    spawn: () => ({ x: BAKERY_FRONT.x - 4, z: BAKERY_FRONT.z - 2, h: -Math.PI / 2 }),
    enter() {
      this.made = 0;
      const self = this;
      cues.hint("The park is open in the daytime. Crowds gather there — and the kids teach tricks.", 6);
      ctx.park.prefer = () => (ctx.TRICKS.every((t) => ctx.knows(t.id)) ? null : "lesson");
      ctx.park.want("lesson");
      for (const f of FRIENDS) {
        const p = f.at();
        const a = cast.spawn(f.id, { who: f.who, seed: f.seed || 1, x: p.x, z: p.z, heading: Math.PI, name: f.name });
        if (f.scale) a.obj.scale.setScalar(f.scale);
        a.name = f.name;
        const fr = ctx.addFriend(f.id, f.name, f.role);
        a.marker = fr.rapport >= 0.7 ? null : "?";
        f.asked = false;
        ctx.interact({ id: "greet-" + f.id, x: () => a.x, z: () => a.z, r: 2.4, when: () => !f.asked && fr.rapport < 0.7,
          label: `Greet ${f.name}`, run: () => { f.asked = true; ctx.sayAt(a, f.ask, 4.5); face(a, player); ctx.setDogAnim(null); S.wag = 1; } });
        if (f.want === "trick:sit" || f.want === "trick:shake") {
          ctx.on("trick", (id) => { if (f.asked && fr.rapport < 0.7 && `trick:${id}` === f.want && ctx.near(a.x, a.z, 3.2)) done(f, a); });
        }
        if (f.want === "bark-pigeons") {
          this.birds = pigeons(G - 6.8, -18.5, 6);
          temp(this.birds.g);
          ctx.on("bark", () => { if (this.birds && ctx.near(G - 6.8, -18.5, 7) && !this.birds.scattered) { this.birds.scattered = true; this.birds.scatter(); f.asked = true; setTimeout(() => done(f, a), 700); } });
        }
        if (f.want === "fetch-toy") {
          const toy = new THREE.Mesh(new THREE.SphereGeometry(0.09, 24, 16), new THREE.MeshStandardMaterial({ color: P.coatRed, roughness: 0.4 }));
          toy.position.set(TOY.x, world.groundAt(TOY.x, TOY.z) + 0.09, TOY.z); toy.castShadow = true; world.dynamic.add(toy); temp(toy);
          ctx.interact({ id: "toy", x: TOY.x, z: TOY.z, r: 1.6, when: () => !ctx.carrying && fr.rapport < 0.7, label: "Pick up the red ball", run: () => { toy.visible = false; ctx.carry("redball"); } });
          ctx.interact({ id: "give-theo", x: () => a.x, z: () => a.z, r: 2.2, when: () => ctx.carrying === "redball", label: "Give Theo his ball", run: () => { ctx.carry(null); done(f, a); } });
        }
      }
      function done(f, a) {
        const fr = S.friends[f.id]; if (fr.rapport >= 0.7) return;
        ctx.befriend(f.id, 1); a.marker = null; ctx.sayAt(a, f.thanks, 3.5); a.anim = "pet"; S.wag = 1;
        setTimeout(() => { a.anim = null; }, 2500);
        self.made = ctx.friendsMade().length;
      }
      function temp(o) { self._temps = self._temps || []; self._temps.push(o); }
    },
    update(dt, c) { if (this.birds) this.birds.update(dt, S.t); this.made = ctx.friendsMade().length; },
    markers: () => FRIENDS.filter((f) => S.friends[f.id] && S.friends[f.id].rapport < 0.7).map((f) => { const a = cast.get(f.id); return a ? { x: a.x, z: a.z, kind: "person", icon: "?" } : null; }).filter(Boolean),
    steps: [
      { text: "Learn tricks from the kids in the park", count: () => `${ctx.TRICKS.filter((t) => ctx.knows(t.id)).length}/3`,
        target: () => lessonTarget(), done: () => ctx.TRICKS.every((t) => ctx.knows(t.id)), onActive: () => ctx.park.want("lesson") },
      { text: "Make friends on the block", count: () => `${Math.min(3, FRIENDS.filter((f) => S.friends[f.id] && S.friends[f.id].rapport >= 0.7).length)}/3`,
        target: () => {
          let best = null, bd = 1e9;
          for (const f of FRIENDS) { if (S.friends[f.id] && S.friends[f.id].rapport >= 0.7) continue; const a = cast.get(f.id); if (!a) continue; const d = ctx.dist(a.x, a.z); if (d < bd) { bd = d; best = a; } }
          if (best && ctx.carrying === "redball") best = cast.get("theo");
          const want = FRIENDS.find((f) => f.id === (best && best.id));
          if (want && want.want === "fetch-toy" && want.asked && ctx.carrying !== "redball") return tgt(TOY, "Red ball", 1);
          // asked for a trick he doesn't know yet: the kids in the park teach it
          if (want && want.asked && /^trick:/.test(want.want) && !ctx.knows(want.want.slice(6))) return lessonTarget();
          return best ? { actor: best, label: best.name } : null;
        },
        done: () => FRIENDS.filter((f) => S.friends[f.id] && S.friends[f.id].rapport >= 0.7).length >= 3 },
      { text: "Go see Maya at the bakery", target: () => { const m = cast.get("maya"); return m ? { actor: m, label: "Maya" } : null; }, done: () => { const m = cast.get("maya"); return m && ctx.near(m.x, m.z, 2.6); },
        onActive: () => { const m = spawn("maya", BAKERY_FRONT.x + 0.8, BAKERY_FRONT.z, Math.PI); m.anim = "idle"; } },
    ],
    async finish() {
      const m = cast.get("maya"); face(m, player);
      ctx.setDogAnim("sit", 4); m.anim = "crouch";
      ctx.sayAt(m, "Who taught you that, huh?", 3); await ctx.wait(3);
      ctx.sayAt(m, "Knew an old man had a dog like you. ...Anyway.", 3); await ctx.wait(3.4);
      m.anim = null;
    },
    exit() { ctx.park.prefer = null; for (const o of this._temps || []) o.removeFromParent(); for (const f of FRIENDS) cast.remove(f.id); cast.remove("maya"); },
  };

  const FRAGS = [
    { x: M.PLACES["bakery-vent"].x, z: M.PLACES["bakery-vent"].z - 1.6, text: "Where she leans on her break. His wool, thick on the bricks." },
    { x: STOOP_STAND.x + 1, z: STOOP_STAND.z, text: "Her door. The blue thread goes in with her and comes back out." },
    { x: -30, z: W + 8.4, text: "She comes this way often. Not toward home." },
    { x: PE + 8.4, z: W - 8.6, text: "She stops on this corner. Same spot, day after day." },
    { x: PORCH.x - 2, z: PORCH.z, text: "Not her at all. Only him. Old, and close." },
  ];
  B["the-old-scent-runs-deep"] = {
    sky: "dusk", cars: 6, crowd: 4,
    spawn: () => ({ x: BAKERY_FRONT.x - 6, z: BAKERY_FRONT.z - 2, h: Math.PI / 2 }),
    enter() {
      this.found = 0;
      cues.hint("Dusk. The air goes still, and the old blue scent lifts off the pavement.", 5);
      FRAGS.forEach((f, i) => {
        sniffSpot("frag" + i, f, "Read the old scent", () => {
          if (this.found !== i) return;
          this.found++; ctx.removeInteract("frag" + i); scent.dropSource("frag" + i);
          cues.hint(f.text, 4.5);
          const nx = FRAGS[i + 1];
          if (nx) { scent.layRoute("errol", [f, nx], 2.2); scent.source("frag" + (i + 1), nx.x, nx.z, "errol", 1); }
        });
      });
      scent.source("frag0", FRAGS[0].x, FRAGS[0].z, "errol", 1);
    },
    steps: [
      { text: () => `Sniff out the old blue scent (${ctx.input.glyph("sniff")} where it's strongest)`, count: () => `${B["the-old-scent-runs-deep"].found}/${FRAGS.length}`,
        target: () => { const f = FRAGS[B["the-old-scent-runs-deep"].found]; return f ? smell(f, "Old scent", 1.2) : null; }, done: () => B["the-old-scent-runs-deep"].found >= FRAGS.length },
    ],
    async finish() {
      await ctx.wait(1);
      cinema.card("", "12 Peralta Street", "Clapboard, a FOR SALE sign, and a fenced green field across the street.", 4.5);
      await ctx.wait(4);
    },
    exit() { scent.clear("errol"); },
  };

  B["the-empty-house"] = {
    sky: "morning", cars: 8, crowd: 4,
    spawn: () => ({ x: PE + 8.5, z: W - 9, h: Math.PI }),
    enter() {
      this.stage = 0; this.okSince = null;
      ctx.interact({ id: "porch", x: PORCH.x, z: PORCH.z, r: 2.6, verb: "lie", label: "Lie on the porch step", when: () => this.stage === 0, run: () => {
        this.stage = 1; ctx.setDogAnim("lie", 999);
        memory("The loose board. His boots on it, a thousand times.");
        setTimeout(() => this.dennisOut(), 3800);
      } });
      ctx.spawnProp("forSaleSign", {}, PORCH.x - 3.5, PORCH.z + 3.5, -Math.PI / 2);
    },
    dennisOut() {
      const d = spawn("dennis", PORCH.x + 1.6, PORCH.z, -Math.PI / 2);
      face(d, player); d.anim = "shoo";
      ctx.sayAt(d, "You? Are you KIDDING me? Go! Get!", 3);
      ctx.setDogAnim(null);
      this.stage = 2;
      setTimeout(() => { ctx.sayAt(d, "Animal control? Stray dog. Twelve Peralta. No, not mine.", 3.5); ctx.vega.alarm(0.75); }, 2200);
    },
    update() { const d = cast.get("dennis"); if (d && this.stage >= 2) { face(d, player); } },
    steps: [
      { text: "Go home: the porch at 12 Peralta", target: () => tgt(PORCH, "Home", 1.2), done: () => ctx.near(PORCH.x, PORCH.z, 2.8) },
      { text: "Lie on the porch step", target: () => tgt(PORCH, "The step", 0.8), done: () => B["the-empty-house"].stage >= 1 },
      { text: "Run! Get off the property", hidden: true, target: () => tgt({ x: PE - 8, z: D + 10 }, "Away", 2), done: () => B["the-empty-house"].stage >= 2 && ctx.dist(PORCH.x, PORCH.z) > 20,
        onDone: () => { S.useVega = true; ctx.vega.alarm(1); } },
      { text: "Shake off Vega's van", hidden: true, done: () => { const b = B["the-empty-house"]; if (ctx.vega.chase || S.notice >= 0.4 || b.okSince == null) b.okSince = S.t; return S.t - b.okSince > 3; } },
    ],
    async finish() { cues.hint("Vega has your description now. The white van will be looking.", 4); S.useVega = false; ctx.vega.reset(); await ctx.wait(2); },
    exit() { cast.remove("dennis"); },
  };

  B["the-chair-on-the-curb"] = {
    sky: "dusk", cars: 4, cutBefore: true,
    spawn: () => ({ x: M.PLACES.curb.x + 2.2, z: M.PLACES.curb.z - 3, h: 0 }),
    enter() {
      stage.setSky("overcast", 25);
      this.pile = ctx.spawnProp("curbPile", {}, M.PLACES.curb.x, M.PLACES.curb.z, Math.PI / 2, { keep: true });
      const seat = this.pile.userData.ballSpot || { x: 0, y: 0.5, z: 0 };
      const ball = world.PR.tennisBall ? world.PR.tennisBall() : new THREE.Mesh(new THREE.SphereGeometry(0.067, 24, 16), new THREE.MeshStandardMaterial({ color: 0xc8e04a }));
      ball.position.set(seat.x, seat.y, seat.z); this.pile.add(ball); this.ball = ball;
      scent.source("ball", M.PLACES.curb.x, M.PLACES.curb.z, "errol", 1);
      ctx.interact({ id: "ball", x: M.PLACES.curb.x + 0.8, z: M.PLACES.curb.z, r: 2.2, when: () => this.ball.visible, label: "Take his tennis ball", run: () => {
        this.ball.visible = false; ctx.carry("ball"); scent.dropSource("ball"); S.flags.hasBall = true;
        memory("Errol's ball. Felt, old spit, and his hand.");
      } });
    },
    cutOpts() { return { anchor: M.PLACES.curb, onEffect: effect, onStage: stageCue("none") }; },
    afterCut() { releaseScent(); },
    steps: [
      { text: "Take the tennis ball from his armchair", target: () => tgt(M.PLACES.curb, "His things", 1.2), done: () => S.flags.hasBall },
    ],
  };

  B["the-washing-rain"] = {
    sky: "overcast", cars: 4, warmth: true,
    spawn: () => ({ x: M.PLACES.curb.x + 1.5, z: M.PLACES.curb.z - 2, h: -Math.PI / 2 }),
    enter() {
      if (S.flags.hasBall && !ctx.carrying) ctx.carry("ball");
      scent.layRoute("park", [{ x: M.PLACES.curb.x, z: M.PLACES.curb.z }, GATE_OUT, { x: M.PARK_GATE.x - 6, z: M.PARK_GATE.z }], 1.5, { y: 1.1 });
      this.lay = false;
      ctx.interact({ id: "lie-corner", x: CORNER_OUT.x, z: CORNER_OUT.z, r: 2.6, verb: "lie", label: "Lie down with the ball", run: () => { this.lay = true; ctx.setDogAnim("lie", 999); } });
      ctx.interact({ id: "gate", x: GATE_OUT.x, z: GATE_OUT.z, r: 2.4, label: "Push at the gate", run: () => { ctx.removeInteract("gate"); cues.hint("Latched and chained. Inside: cedar chips, a pavilion, a bench with something under a tarp.", 5); } });
    },
    steps: [
      { text: "Follow the green park smell on the wind", target: () => smell(GATE_OUT, "Cut grass, cedar", 1.5, 24), done: () => ctx.near(GATE_OUT.x, GATE_OUT.z, 3) },
      { text: "The gate is latched. Find his corner of the fence", target: () => tgt(CORNER_OUT, "His corner", 1.2), done: () => ctx.near(CORNER_OUT.x, CORNER_OUT.z, 2.6) },
      { text: "Lie down with the ball", target: () => tgt(CORNER_OUT, "Lie down", 1), done: () => B["the-washing-rain"].lay },
    ],
  };

  B["two-at-the-fence"] = {
    sky: "overcast", cars: 3, cutBefore: true,
    spawn: () => ({ x: CORNER_OUT.x, z: CORNER_OUT.z, h: -Math.PI / 2 }),
    enter() { ctx.setDogAnim("lie", 999); const m = spawn("maya", GATE_OUT.x, GATE_OUT.z - 1, -Math.PI / 2); m.anim = "idle"; },
    cutOpts() { return { anchor: { x: (CORNER_OUT.x + GATE_OUT.x) / 2, z: (CORNER_OUT.z + GATE_OUT.z) / 2 }, onEffect: effect, onStage: stageCue("maya", { leavePath: [{ x: PE + 9, z: M.PARK_GATE.z - 20 }] }) }; },
    afterCut() { releaseScent(); ctx.setDogAnim(null); cast.remove("maya"); },
  };

  // ---------------------------------------------------------------- ACT 3
  const SHELTERS = [
    { id: "vent", p: VENT, label: "The dryer vent", fail: "The alley's a river. The vent's gone cold, half under water." },
    { id: "under", p: UNDER, label: "The underpass", fail: "A barrel fire, men around it. Glass breaks by your paws. “Beat it!”" },
    { id: "stoop", p: STOOP_STAND, label: "Her stoop", fail: "No roof over her stoop. Her window stays dark." },
  ];
  const CRATE = { x: M.PARK.x1 + 0.5, z: M.FENCE_CORNER.z - 6 };   // hard against the fence: the only way over
  B["the-storm"] = {
    sky: "storm", cars: 2, warmth: true, vega: false,
    spawn: () => ({ x: CORNER_OUT.x, z: CORNER_OUT.z, h: Math.PI / 2 }),
    enter() {
      S.flags.storm = true; S.warmth = Math.min(S.warmth, 0.8); ctx.dirty(0.25);
      if (S.flags.hasBall) ctx.carry("ball");
      this.tried = 0; this.onBench = false;
      // the barrel fire under the bridge
      const fire = stage.glowSprite(0xff9a40, 2.6, 0.9); fire.position.set(UNDER.x + 2, 1.1, UNDER.z + 3.5); world.dynamic.add(fire); this.fire = fire;
      const light = new THREE.PointLight(0xff8a3a, 12, 14, 2); light.position.set(UNDER.x + 2, 1.6, UNDER.z + 3.5); world.dynamic.add(light); this.light = light;
      cast.spawn("man1", { who: "generic", seed: 911, x: UNDER.x + 1, z: UNDER.z + 4.4, heading: 0 });
      cast.spawn("man2", { who: "generic", seed: 912, x: UNDER.x + 3, z: UNDER.z + 4.2, heading: Math.PI });
      const crate = ctx.spawnProp("crate", {}, CRATE.x, CRATE.z, 0.2);
      const top = (crate.userData.collider && crate.userData.collider.top) || 0.8;
      ctx.solid(CRATE.x, CRATE.z, 0.9, 0.9, world.groundAt(CRATE.x, CRATE.z) + top, "crate");
    },
    update(dt) {
      if (this.fire) this.fire.material.opacity = 0.7 + Math.sin(S.t * 13) * 0.15 + Math.sin(S.t * 7) * 0.1;
      if (this.light) this.light.intensity = 10 + Math.sin(S.t * 11) * 3;
      const sh = SHELTERS[this.tried];
      if (sh && ctx.near(sh.p.x, sh.p.z, 4)) {
        cues.hint(sh.fail, 5);
        if (sh.id === "under") { sfx.yelp && sfx.yelp(); player.vx = 6; ctx.setDogAnim(null); }
        this.tried++;
      }
      if (this.tried >= 3 && !S.flags.inPark && ctx.near(CRATE.x, CRATE.z, 3.2) && !this.crateHint) { this.crateHint = true; cues.hint(`Jump (${ctx.input.glyph("jump")}) onto the crate, then run and jump again toward the fence.`, 6); }
      if (player.x < M.PARK.x1 - 0.5 && player.z > M.PARK.z0 && player.z < M.PARK.z1 && !S.flags.inPark) { S.flags.inPark = true; cues.toast("Over the fence", "Wet cedar under your paws. You're in."); }
    },
    markers: () => B["the-storm"].tried >= 3 ? [{ x: M.BENCH.x, z: M.BENCH.z, kind: "scent", icon: "❦" }] : [],
    steps: [
      { text: "Find shelter from the storm", count: () => `${B["the-storm"].tried}/3 tried`, target: () => { const s = SHELTERS[B["the-storm"].tried]; return s ? tgt(s.p, s.label, 1.5) : null; }, done: () => B["the-storm"].tried >= 3 },
      { text: "Only one warm smell left: the park. Climb the crate and jump the fence", target: () => (S.flags.inPark ? null : tgt(CRATE, "Crate by the fence", 0.8)), done: () => S.flags.inPark },
      { text: "Sleep on Errol's bench", target: () => tgt(M.BENCH, "His bench", 1), done: () => B["the-storm"].onBench,
        onActive: (c) => c.interact({ id: "bench", x: M.BENCH.x, z: M.BENCH.z, r: 2.4, verb: "lie", label: "Curl up on his bench", run: () => { B["the-storm"].onBench = true; ctx.place(M.BENCH.x, M.BENCH.z, 0, world.groundAt(M.BENCH.x, M.BENCH.z) + 0.47); ctx.setDogAnim("sleep", 999); } }) },
    ],
    exit() { S.flags.storm = false; cast.remove("man1"); cast.remove("man2"); this.fire && this.fire.removeFromParent(); this.light && this.light.removeFromParent(); },
  };

  B["over-the-fence"] = {
    sky: "storm", cars: 1, cutBefore: true,
    spawn: { x: M.BENCH.x - 1.2, z: M.BENCH.z, h: Math.PI / 2 },
    enter() { ctx.place(M.BENCH.x, M.BENCH.z, 0, world.groundAt(M.BENCH.x, M.BENCH.z) + 0.47); ctx.setDogAnim("sleep", 999); if (S.flags.hasBall) ctx.carry("ball"); },
    cutOpts() { return { anchor: M.BENCH, onEffect: effect, onStage: stageCue("vega") }; },
    afterCut() { releaseScent(); },
  };

  B["caught"] = {
    sky: "storm", cars: 1, cutBefore: true,
    spawn: { x: M.BENCH.x - 1.2, z: M.BENCH.z, h: Math.PI / 2 },
    enter() {
      world.gate.setOpen(1);
      const v = spawn("vega", M.PARK_GATE.x - 1, M.PARK_GATE.z + 1, -Math.PI / 2);
      v.obj.userData.setPole && v.obj.userData.setPole(true);
      v.obj.userData.setFlashlight && v.obj.userData.setFlashlight(true);
      this.t = 0;
    },
    cutOpts() { return { anchor: M.BENCH, onEffect: effect, onStage: stageCue("vega") }; },
    afterCut() {
      ctx.setDogAnim(null);
      const v = cast.get("vega");
      cues.hint("Run.", 2);
      if (v) { v.walkSpeed = 1.4; }
    },
    update(dt) {
      this.t += dt;
      player.surrender = Math.max(0.05, surrenderGain(this.t));
      const v = cast.get("vega");
      if (v && !v.path) cast.walk(v, [{ x: player.x, z: player.z }], 1.6);
    },
    steps: [
      { text: "Run", done: () => { const b = B["caught"]; const v = cast.get("vega"); return b.t > SURRENDER_SECONDS || (v && ctx.near(v.x, v.z, 1.3)); } },
    ],
    async finish() {
      const v = cast.get("vega");
      if (v) { face(v, player); v.anim = "crouch"; ctx.sayAt(v, "Okay. Okay, bud. That's enough. I've got you.", 3.5); }
      ctx.setDogAnim("lie", 999);
      await ctx.wait(3.5);
      await cinema.fadeTo(1, 1.4);
    },
    exit() { player.surrender = 1; world.gate.setOpen(0); cast.remove("vega"); ctx.carry(null); },
  };

  let kennelWalls = false;
  function kennel() {
    if (!kennelWalls) {
      kennelWalls = true;
      // the run's walls (kept for the rest of the story)
      const k = KENNEL, w = 2.6, d = 3.8;
      world.col.box(k.x - w / 2, k.z, 0.2, d, Infinity, "kennel"); world.col.box(k.x + w / 2, k.z, 0.2, d, Infinity, "kennel");
      world.col.box(k.x, k.z - d / 2, w, 0.2, Infinity, "kennel"); world.col.box(k.x, k.z + d / 2, w, 0.2, Infinity, "kennel");
    }
  }
  B["the-gray-kennel"] = {
    sky: "overcast", skyFade: 0, cars: 3,
    spawn: () => { kennel(); return { x: KENNEL.x, z: KENNEL.z, h: Math.PI }; },
    async enter() {
      stage.setSky("noon", 0); stage.setSky("overcast", 0);
      S.dirt = Math.min(S.dirt, 0.12);   // intake hosed him down
      this.read = false; this.waited = false; this.sniffs = 0;
      ctx.spawnProp("waterBowl", { full: true }, KENNEL.x + 0.7, KENNEL.z - 1.2);
      await cinema.fadeTo(0, 1.4);
      cinema.card("City Animal Services", "STRAY HOLD — 72 HRS", "", 3.5);
    },
    update() { if (this.sniffs && !this.read) { { this.read = true; cues.hint("Bleach over everything. Wet concrete, other dogs' fear. No trail.", 5); } } },
    steps: [
      { text: () => `Sniff (${ctx.input.glyph("sniff")}) — read the air`, done: () => B["the-gray-kennel"].read,
        onActive: () => ctx.on("sniff", () => { B["the-gray-kennel"].sniffs = 1; }) },
      { text: () => `Lie down (${ctx.input.glyph("lie")}) and wait`, done: () => B["the-gray-kennel"].waited, onActive: () => {
        ctx.on("lie", async () => {
          const b = B["the-gray-kennel"]; if (b.waited || b.waiting) return;
          b.waiting = true;
          for (const h of HOLD_STAMPS) { cinema.card("STRAY HOLD", `${h} HRS`, h === 48 ? "Down the row, a beagle leaves on a leash. Not you." : "", 2.6); await ctx.wait(3); }
          b.waited = true;
        });
      } },
    ],
  };

  B["word-travels"] = {
    sky: "predawn", skyFade: 0, cars: 2,
    spawn: () => ({ x: BAKERY_FRONT.x - 3, z: BAKERY_FRONT.z - 3, h: 0 }),
    async enter() {
      ctx.dog.visible = false;
      const l = spawn("lupe", BAKERY_FRONT.x + 1, BAKERY_FRONT.z, Math.PI); l.anim = "talk";
      const m = spawn("maya", BAKERY_FRONT.x - 1, BAKERY_FRONT.z + 0.3, Math.PI / 2);
      const voices = recognitionVoices(Object.values(S.friends).map((f) => ({ ...f, cname: f.name })));
      const lines = [{ speaker: "NARRATION", line: "Vega pins a photo up: brown mutt, gray muzzle, a tennis ball he won't drop." }];
      const said = { lupe: "That's the one who sits for day-olds.", dade: "Hey — that's my pigeon guy!", theo: "Mom. MOM. That's the ball dog!", ruiz: "That's my gentleman. He shakes." };
      for (const v of voices) { const f = Object.values(S.friends).find((x) => x.name === v.name); if (f && said[f.id] && f.id !== "lupe") lines.push({ speaker: "NARRATION", line: `${v.name}: “${said[f.id]}”` }); }
      lines.push({ speaker: "lupe-ortega", line: "Look. Your stray. They took him off Errol's bench, in the storm. ...Well? Go. He's the bakery's dog now." });
      lines.push({ speaker: "NARRATION", line: "Maya's apron is on the counter before Lupe finishes." });
      const cut = { duration_estimate_seconds: lines.length * 4.6 + 2, camera: [{ shot: "wide static held", target: "lupe-ortega", timing_seconds: 0 }, { shot: "medium two-shot", target: "maya-flores", timing_seconds: lines.length * 2.3 }],
        dialogue: lines.map((d, i) => ({ ...d, timing_seconds: i * 4.6 })), effects: [] };
      await ctx.playCut(cut, { anchor: BAKERY_FRONT });
      ctx.dog.visible = true;
      cast.remove("lupe"); cast.remove("maya");
    },
  };

  B["cinnamon-through-the-bleach"] = {
    sky: "dawn", skyFade: 0, cars: 3, cutBefore: true,
    spawn: () => { kennel(); return { x: KENNEL.x, z: KENNEL.z - 0.6, h: 0 }; },
    enter() {
      ctx.setDogAnim("lie", 999);
      const m = spawn("maya", KENNEL.x, KENNEL.z + 3, Math.PI); m.anim = "kneel-offer";
      const v = spawn("vega", KENNEL.x + 1.6, KENNEL.z + 3.4, Math.PI);
      void v;
      this.bowed = false;
      ctx.on("trick", (id) => { if (id === "bow") this.bowed = true; else cues.hint("She's still waiting. Not that one — the one he taught you.", 3); });
    },
    cutOpts() { return { anchor: KENNEL, onEffect: effect, onStage: stageCue("maya") }; },
    afterCut() {
      releaseScent(); ctx.setDogAnim(null);
      scent.layRoute("maya", [{ x: KENNEL.x, z: KENNEL.z + 3 }, { x: KENNEL.x, z: KENNEL.z }], 0.6);
      cues.hint(`Curtain Call: ${ctx.input.glyph("trick3")}`, 6);
    },
    steps: [
      { text: "Do the trick only Errol taught you", target: () => { const m = cast.get("maya"); return m ? { actor: m, label: "Maya" } : null; }, done: () => B["cinnamon-through-the-bleach"].bowed },
    ],
    async finish() {
      const m = cast.get("maya");
      await ctx.wait(2.6);
      if (m) { m.anim = "crouch"; ctx.sayAt(m, "Oh. …Biscuit.", 3); }
      S.wag = 1;
      await ctx.wait(3.2);
      if (m) ctx.sayAt(m, "Hi. Hi, you. ...I know. I'm late.", 3.6);
      await ctx.wait(3.8);
    },
    exit() { cast.remove("vega"); },
  };

  B["papers-and-a-leash"] = {
    sky: "morning", skyFade: 1, cars: 4,
    spawn: () => ({ x: DESK.x, z: DESK.z + 1.5, h: Math.PI }),
    async enter() {
      const m = cast.get("maya") || spawn("maya", DESK.x - 0.8, DESK.z + 1, Math.PI); cast.place(m, DESK.x - 0.8, DESK.z + 1.2, Math.PI);
      const v = spawn("vega", DESK.x + 0.6, DESK.z - 0.4, 0);
      void v;
      const cut = { duration_estimate_seconds: 24, camera: [{ shot: "medium two-shot", target: "officer-vega", timing_seconds: 0 }, { shot: "close", target: "maya-flores", timing_seconds: 10 }, { shot: "dog's-eye low angle", target: "biscuit", timing_seconds: 17 }],
        dialogue: [
          { speaker: "officer-vega", line: "Sign here. Initial here. And here, where it says you know what you're doing.", timing_seconds: 0 },
          { speaker: "officer-vega", line: "There's a fence citation on here. ...Huh. Must've been some other dog.", timing_seconds: 6.5 },
          { speaker: "NARRATION", line: "Under PREVIOUS OWNER, Maya prints Errol Whitfield. Slowly. Every letter.", timing_seconds: 11 },
          { speaker: "NARRATION", line: "The door opens. Wet pavement, bus exhaust, a bakery somewhere. Everything at once.", timing_seconds: 17 },
        ], effects: [] };
      await ctx.wait(0.5);
      await ctx.playCut(cut, { anchor: DESK });
      cast.remove("vega");
    },
  };

  B["the-gate-opens"] = {
    sky: "sunday", skyFade: 0, cars: 6, crowd: 6, cutBefore: true, park: true,
    spawn: () => ({ x: GATE_OUT.x - 4, z: GATE_OUT.z + 1, h: -Math.PI / 2 }),
    enter() {
      world.gate.setOpen(1);
      const m = spawn("maya", GATE_OUT.x - 5.5, GATE_OUT.z - 1.5, -Math.PI / 2);
      void m;
      cast.setParkDogs(5);
      // everyone you befriended came
      const made = ctx.friendsMade();
      const spots = [[-78, -12], [-80, 6], [-84, -16], [-76, 10]];
      made.forEach((f, i) => {
        const fr = FRIENDS.find((x) => x.id === f.id); const s = spots[i % spots.length];
        const a = cast.spawn(f.id, { who: fr ? fr.who : "generic", seed: fr && fr.seed || 1, x: s[0], z: s[1], heading: Math.PI / 2, name: f.name });
        if (fr && fr.scale) a.obj.scale.setScalar(fr.scale);
        a.anim = "wave";
      });
      const bench = world.props.find((p) => p.type === "bench" && p.args && p.args.plaque);
      if (bench && bench.obj.userData.setPlaqueCovered) bench.obj.userData.setPlaqueCovered(false);
      this.ball = world.PR.tennisBall ? world.PR.tennisBall() : new THREE.Mesh(new THREE.SphereGeometry(0.067, 24, 16), new THREE.MeshStandardMaterial({ color: 0xc8e04a }));
      this.ball.position.set(M.BENCH.x, world.groundAt(M.BENCH.x, M.BENCH.z) + 0.5, M.BENCH.z); world.dynamic.add(this.ball);
      this.given = false;
      ctx.interact({ id: "ball", x: M.BENCH.x, z: M.BENCH.z, r: 2.2, when: () => this.ball.visible, label: "Take Errol's ball from the bench", run: () => { this.ball.visible = false; ctx.carry("ball"); } });
      ctx.interact({ id: "give", x: () => cast.get("maya").x, z: () => cast.get("maya").z, r: 2.4, when: () => ctx.carrying === "ball", label: "Give the ball to Maya", run: () => { ctx.carry(null); this.given = true; } });
    },
    cutOpts() { return { anchor: { x: M.PARK_GATE.x - 4, z: M.PARK_GATE.z }, onEffect: effect, onStage: stageCue("maya") }; },
    afterCut() { releaseScent(); const m = cast.get("maya"); cast.place(m, M.PARK_GATE.x - 5, M.PARK_GATE.z + 2, toward({ x: M.PARK_GATE.x - 5, z: M.PARK_GATE.z + 2 }, M.BENCH)); m.anim = "idle"; },
    steps: [
      { text: "Take Errol's ball from his bench", target: () => tgt(M.BENCH, "His bench", 1), done: () => ctx.carrying === "ball" || B["the-gate-opens"].given },
      { text: "Bring it to Maya", target: () => { const m = cast.get("maya"); return m ? { actor: m, label: "Maya" } : null; }, done: () => B["the-gate-opens"].given },
    ],
    async finish() {
      const m = cast.get("maya"); if (m) { m.anim = "crouch"; ctx.sayAt(m, "Yeah? For me? ...Okay. Go long.", 4); }
      S.wag = 1; ctx.setDogAnim("sit", 5);
      sfx.adoptionChime && sfx.adoptionChime();
      await ctx.wait(3);
      cinema.card("The End", "Biscuit", "Gate's open. Stay as long as you like.", 7);
      try { localStorage.removeItem("biscuit-save-v1"); } catch (e) { /* ignore */ }
      if (m) { m.anim = null; }
    },
  };

  return B;
}

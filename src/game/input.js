// input.js — keyboard, mouse, touch and gamepad folded into one state.
//
// Gameplay reads `input.move` (x right, y forward, -1..1), `input.look` deltas,
// held buttons and one-shot `pressed` actions. Every verb has the same name on
// every device (Xbox Accessibility Guideline 114: the same action reads the
// same everywhere), and the HUD asks `input.glyph(action)` for its label.

const KEYMAP = {
  KeyW: "up", ArrowUp: "up", KeyS: "down", ArrowDown: "down",
  KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right",
  ShiftLeft: "sprint", ShiftRight: "sprint", Space: "jump",
  KeyE: "act", Enter: "act", KeyF: "sniff", KeyQ: "sniff", KeyB: "bark", KeyT: "trick", KeyG: "groom", KeyR: "camreset",
  Digit1: "trick1", Digit2: "trick2", Digit3: "trick3", KeyM: "mute",
  Escape: "pause", KeyP: "pause", KeyC: "lie", KeyX: "skip",
};

export const GLYPHS = {
  keys: { act: "E", sniff: "F", bark: "B", jump: "Space", sprint: "Shift", trick: "T", lie: "C", pause: "Esc", skip: "X", trick1: "1", trick2: "2", trick3: "3", groom: "G", camreset: "R" },
  touch: { act: "ACT", sniff: "SNIFF", bark: "BARK", jump: "JUMP", sprint: "RUN", trick: "TRICK", lie: "LIE", pause: "II", skip: "SKIP", trick1: "TRICK › Sit", trick2: "TRICK › Shake", trick3: "TRICK › Curtain Call", groom: "GROOM", camreset: "" },
  pad: { act: "Ⓐ", sniff: "RT", bark: "Ⓧ", jump: "Ⓑ", sprint: "LT", trick: "Ⓨ", lie: "RB", pause: "☰", skip: "Ⓑ", trick1: "D-pad ◀", trick2: "D-pad ▲", trick3: "D-pad ▶", groom: "LB", camreset: "R3" },
};

export function createInput(dom) {
  const held = new Set();
  const pressed = new Set();
  const state = {
    move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, zoom: 0,
    device: "keys", analog: false,
    held: (a) => held.has(a), pressed: (a) => pressed.has(a),
    glyph: (a) => GLYPHS[state.device][a] || a,
    enabled: true,
  };
  const press = (a) => { if (!held.has(a)) pressed.add(a); held.add(a); };
  const listeners = [];
  function setDevice(d) { if (state.device === d) return; state.device = d; for (const f of listeners) f(d); }
  state.onDevice = (f) => listeners.push(f);
  const release = (a) => held.delete(a);

  addEventListener("keydown", (e) => {
    const a = KEYMAP[e.code]; if (!a) return;
    if (e.code === "Space" || e.code.startsWith("Arrow") || e.code === "Tab") e.preventDefault();
    setDevice("keys");
    if (!e.repeat) press(a);
  });
  addEventListener("keyup", (e) => { const a = KEYMAP[e.code]; if (a) release(a); });
  addEventListener("blur", () => held.clear());

  // mouse look: drag, or pointer lock after a click on the canvas
  let dragging = false, lx = 0, ly = 0;
  dom.addEventListener("mousedown", (e) => { dragging = true; lx = e.clientX; ly = e.clientY; setDevice("keys"); });
  addEventListener("mouseup", () => (dragging = false));
  addEventListener("mousemove", (e) => {
    if (document.pointerLockElement === dom) { state.look.x += e.movementX * 0.0032; state.look.y += e.movementY * 0.0026; return; }
    if (!dragging) return;
    state.look.x += (e.clientX - lx) * 0.006; state.look.y += (e.clientY - ly) * 0.004;
    lx = e.clientX; ly = e.clientY;
  });
  dom.addEventListener("wheel", (e) => { state.zoom += Math.sign(e.deltaY) * 0.1; e.preventDefault(); }, { passive: false });

  // touch: left half = stick, right half = look; buttons are DOM elements with data-act
  const stick = { id: null, ox: 0, oy: 0 }, lookT = { id: null, x: 0, y: 0 };
  const knob = document.getElementById("stick-knob"), base = document.getElementById("stick");
  dom.addEventListener("touchstart", (e) => {
    setDevice("touch");
    for (const t of e.changedTouches) {
      if (t.clientX < innerWidth * 0.45 && stick.id === null) {
        stick.id = t.identifier; stick.ox = t.clientX; stick.oy = t.clientY;
        if (base) { base.style.left = t.clientX - 60 + "px"; base.style.top = t.clientY - 60 + "px"; base.classList.add("on"); }
      } else if (lookT.id === null) { lookT.id = t.identifier; lookT.x = t.clientX; lookT.y = t.clientY; }
    }
    e.preventDefault();
  }, { passive: false });
  dom.addEventListener("touchmove", (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === stick.id) {
        let dx = (t.clientX - stick.ox) / 50, dy = (t.clientY - stick.oy) / 50;
        const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
        touchMove.x = dx; touchMove.y = -dy;
        if (knob) knob.style.transform = `translate(${dx * 40}px, ${dy * 40}px)`;
      } else if (t.identifier === lookT.id) {
        state.look.x += (t.clientX - lookT.x) * 0.008; state.look.y += (t.clientY - lookT.y) * 0.005;
        lookT.x = t.clientX; lookT.y = t.clientY;
      }
    }
    e.preventDefault();
  }, { passive: false });
  const endTouch = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === stick.id) { stick.id = null; touchMove.x = touchMove.y = 0; if (knob) knob.style.transform = ""; if (base) base.classList.remove("on"); }
      if (t.identifier === lookT.id) lookT.id = null;
    }
  };
  dom.addEventListener("touchend", endTouch); dom.addEventListener("touchcancel", endTouch);
  const touchMove = { x: 0, y: 0 };
  for (const b of document.querySelectorAll("[data-act]")) {
    const a = b.dataset.act;
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); if (e.pointerType === "touch") setDevice("touch"); press(a); b.classList.add("down"); });
    const up = () => { release(a); b.classList.remove("down"); };
    b.addEventListener("pointerup", up); b.addEventListener("pointerleave", up); b.addEventListener("pointercancel", up);
  }

  // gamepad
  const padPrev = {};
  let stickNav = 0;
  // standard mapping: A act, B jump (held in a cutscene: skip), X bark, Y trick menu,
  // LB groom / greet, RB lie down, LT (hold) run, RT smell, Start pause, R3 camera
  // behind Biscuit, D-pad left/up/right = Sit/Shake/Curtain Call, D-pad up/down in menus
  const PADMAP = { 0: ["act"], 1: ["jump", "skip"], 2: ["bark"], 3: ["trick"], 4: ["groom"], 5: ["lie"], 6: ["sprint"], 7: ["sniff"], 9: ["pause"], 11: ["camreset"], 14: ["trick1"], 12: ["trick2", "navup"], 13: ["navdown"], 15: ["trick3"] };
  function pollPad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = pads && [...pads].find((x) => x && x.connected);
    if (!p) return { x: 0, y: 0 };
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    // pads without the standard mapping (some browsers on Linux) put the right stick
    // on axes 3/4 and the triggers on axes 2/5 (resting at -1)
    const std = p.mapping === "standard" || p.axes.length < 6;
    const mx = dz(p.axes[0] || 0), my = dz(p.axes[1] || 0);
    const rx = dz(p.axes[std ? 2 : 3] || 0), ry = dz(p.axes[std ? 3 : 4] || 0);
    const trig = (i, ax) => (std ? p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.4) : (p.axes[ax] || -1) > -0.2);
    if (mx || my || rx || ry || p.buttons.some((b) => b.pressed)) setDevice("pad");
    state.look.x += rx * 0.05; state.look.y += ry * 0.03;
    for (const [i, a] of Object.entries(PADMAP)) {
      const on = !!(i === "6" ? trig(6, 2) : i === "7" ? trig(7, 5) : p.buttons[i] && (p.buttons[i].pressed || p.buttons[i].value > 0.4));
      if (on && !padPrev[i]) for (const x of a) press(x);
      if (!on && padPrev[i]) for (const x of a) release(x);
      padPrev[i] = on;
    }
    // the stick also steps through menus: one step each time it crosses the middle of its travel
    if (my < -0.6 && stickNav !== -1) { stickNav = -1; press("navup"); release("navup"); }
    else if (my > 0.6 && stickNav !== 1) { stickNav = 1; press("navdown"); release("navdown"); }
    else if (Math.abs(my) < 0.3) stickNav = 0;
    return { x: mx, y: -my };
  }

  state.poll = () => {
    const pad = pollPad();
    let x = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
    let y = (held.has("up") ? 1 : 0) - (held.has("down") ? 1 : 0);
    state.analog = false;
    if (Math.hypot(touchMove.x, touchMove.y) > 0.05) { x = touchMove.x; y = touchMove.y; state.analog = true; }
    else if (Math.hypot(pad.x, pad.y) > 0.05) { x = pad.x; y = pad.y; state.analog = true; }
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    state.move.x = state.enabled ? x : 0; state.move.y = state.enabled ? y : 0;
  };
  /** Call at the end of each frame. */
  state.endFrame = () => { pressed.clear(); state.look.x = state.look.y = 0; state.zoom = 0; };
  state.release = release;
  state.press = press;
  return state;
}

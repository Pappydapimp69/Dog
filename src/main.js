// main.js — boot: stage, world, Biscuit, the cast, the story, the loop.

import * as THREE from "three";
import { createStage } from "./world/stage.js";
import { buildWorld } from "./world/build.js";
import { createInput } from "./game/input.js";
import { createPlayer } from "./game/player.js";
import { createGame } from "./game/game.js";
import { ParkAudio } from "./core/audio.js";

const loadBar = document.getElementById("load-bar");
const progress = (f) => { loadBar.style.width = Math.round(f * 100) + "%"; };

// audio exists from the start: the splash press (index.html) starts it, so the
// rain and the score are already playing over the title while the city loads
let audio = null;
try { audio = new ParkAudio(); } catch (e) { console.warn("audio unavailable", e); }
let audioOn = false;
const startAudio = () => {
  if (!audio || (audioOn && audio.ctx && audio.ctx.state === "running")) return;
  audioOn = true;
  Promise.resolve(audio.start()).then(() => { try { audio.setMood("tender"); audio.levelChime(); } catch (e) { /* optional */ } }).catch(() => { audioOn = false; });
};
(window.__splash || Promise.resolve()).then(startAudio);
// a gamepad press may not count as a user gesture for audio; the next key, click or tap retries
for (const ev of ["keydown", "pointerdown"]) addEventListener(ev, () => { if (!audio || !audio.ctx || audio.ctx.state !== "running") startAudio(); });

const stage = createStage(document.getElementById("app"));
progress(0.05);
const world = await buildWorld(stage, { onProgress: progress });
const input = createInput(stage.renderer.domElement);
const sfx = new Proxy({}, { get: (_, k) => (...a) => { try { if (audio && audio.ctx && typeof audio[k] === "function") return audio[k](...a); } catch (e) { /* audio is optional */ } } });

progress(0.92);
const player = createPlayer({ col: world.col, groundAt: world.groundAt, input, camera: stage.camera, audio: sfx });
const game = await createGame({ stage, world, input, player, sfx, audio });
progress(1);
window.__game = game;
// touch buttons only while the screen is what's being used
const touchEl = document.getElementById("touch");
const syncTouch = () => touchEl.classList.toggle("hidden", game.phase === "title" || input.device === "pad" || (input.device !== "touch" && !("ontouchstart" in window)));
input.onDevice(syncTouch);
game.onStart = syncTouch;
window.__player = player;
window.__stage = stage;

// warm up shaders before the first real frame
stage.renderer.compile(stage.scene, stage.camera);

const btnNew = document.getElementById("btn-new"), btnCont = document.getElementById("btn-continue");
btnNew.disabled = false; btnNew.textContent = "Begin";
let readyAt = performance.now();
if (game.hasSave()) { btnCont.classList.remove("hidden"); btnNew.textContent = "New story"; }
btnNew.onclick = () => { startAudio(); document.getElementById("title").classList.add("hidden"); game.start({ fresh: true }); };
btnCont.onclick = () => { startAudio(); document.getElementById("title").classList.add("hidden"); game.start({ fresh: false }); };
if (new URLSearchParams(location.search).has("autostart")) btnNew.onclick();

let last = performance.now(), t = 0;
// test hook: advance the simulation without rendering (headless GPUs are slow)
window.__sim = (secs, dt = 1 / 30) => {
  for (let i = 0; i < Math.round(secs / dt); i++) { t += dt; input.poll(); game.update(dt, t); stage.update(dt, player, t); world.update(dt, player); input.endFrame(); }
};
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  input.poll();
  // a controller (or E / Enter) can start the story from the title too
  // the title takes a fresh press only once it is ready and has been on screen a
  // moment, so a press (or a mash) from the splash or the loading wait can't skip it
  const splashGone = window.__splashAt !== undefined || document.getElementById("splash").classList.contains("hidden");
  const settled = splashGone && now - Math.max(readyAt, window.__splashAt || 0) > 600;
  if (game.phase === "title" && settled && !btnNew.disabled && (input.pressed("act") || input.pressed("pause"))) (btnCont.classList.contains("hidden") ? btnNew : btnCont).onclick();
  game.update(dt, t);
  stage.update(dt, player, t);
  world.update(dt, player);
  stage.render();
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

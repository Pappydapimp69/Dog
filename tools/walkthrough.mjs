// node tools/walkthrough.mjs [shotsDir] [fromBeat]
// Plays the whole story: skips cutscenes, then for each step goes to the
// target and does what the prompt (game.now()) asks. Fails on a beat that
// does not advance within its budget. Screenshots one frame per beat.
const pw = await import("playwright").catch(() => import("/opt/node22/lib/node_modules/playwright/index.mjs"));
const { chromium } = pw.default ?? pw;
const [,, dir = "", from = ""] = process.argv;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 960, height: 560 } });
const errs = []; page.on("pageerror", (e) => errs.push("PAGEERROR " + e.message));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
await page.goto("http://localhost:8140/index.html?autostart", { waitUntil: "load" });
await page.waitForFunction(() => window.__sim && window.__game && window.__game.phase === "play", null, { timeout: 240000 });
if (from) await page.evaluate((b) => window.__game.jumpTo(b), from);
const G = (fn, arg) => page.evaluate(fn, arg);
const press = (a) => G((x) => window.__game.ctx.input.press(x), a);
const release = (a) => G((x) => window.__game.ctx.input.release(x), a);
const simw = (ms) => sim(ms / 1000);
const sim = (secs) => G((s) => window.__sim(s), secs);
async function hold(a, ms) { await press(a); await sim(ms / 1000); await release(a); }
let lastBeat = null, sameT = 0, shots = 0;
const t0 = Date.now();
for (let iter = 0; iter < 900; iter++) {
  const st = await G(() => { const g = window.__game, c = g.ctx; return { beat: g.beat, phase: g.phase, step: g.stepIndex(), text: (c.S.steps[g.stepIndex()] || {}).text, cut: c.cinema.active, now: g.now(), target: g.target(), p: { x: c.player.x, z: c.player.z }, frozen: c.player.frozen, carrying: c.carrying }; });
  if (typeof st.text === "function") st.text = "";
  if (st.beat !== lastBeat) {
    console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] beat ${st.beat}`);
    if (dir && lastBeat) await page.screenshot({ path: `${dir}/wt_${String(shots++).padStart(2, "0")}_${lastBeat}.png` });
    lastBeat = st.beat; sameT = 0;
  }
  const budget = st.beat === "making-a-name" ? 500 : 120;   // the park lessons take a few minutes
  if (++sameT > budget) { console.log("STUCK in", st.beat, "step", st.step, JSON.stringify(st)); break; }
  if (st.phase === "end") { console.log("THE END reached"); break; }
  if (st.cut) { await G(() => window.__game.skipCut()); await simw(200); continue; }
  const text = await G(() => { const g = window.__game, s = g.ctx.S.steps[g.stepIndex()]; return s ? (typeof s.text === "function" ? s.text(g.ctx) : s.text) : ""; });
  if (sameT % 25 === 0) console.log(`  … ${st.beat} step ${st.step} "${text}" now=${st.now && st.now.label} target=${st.target && st.target.label}`);
  const far = st.target && Math.hypot(st.target.x - st.p.x, st.target.z - st.p.z) > 2.6;
  if (st.now && !far) {
    const v = st.now.verb;
    const key = v === "sniff" ? "sniff" : v === "lie" ? "lie" : "act";
    // a tap; then let the animation it starts (sniffing, knocking a can over, eating) play out
    await press(v === "groom" ? "groom" : key); await simw(100); await release(v === "groom" ? "groom" : key);
    await simw(3000);
    continue;
  }
  if (/(sniff|read the air)/i.test(text) && !st.target) { await hold("sniff", 100); await simw(2000); continue; }
  if (/Learn tricks/.test(text)) {
    // stand by the kid and answer each call with the trick's button
    const tg = st.target;
    if (tg) { await G((t) => window.__game.ctx.place(t.x + 1.6, t.z, -Math.PI / 2), tg); }
    const r = await G(() => {
      const c = window.__game.ctx, g = c.park.gathering, h = document.getElementById("hint");
      if (g && g.kind === "lesson" && !h.classList.contains("hidden") && / says /.test(h.textContent)) {
        const tr = c.TRICKS.find((t) => t.id === g.trick); c.input.press(tr.key); window.__sim(0.05); c.input.release(tr.key); h.classList.add("hidden"); return "answered " + tr.id;
      }
      window.__sim(1.0); return "";
    });
    if (r) await simw(1500);
    continue;
  }
  if (/Lie down \(/.test(text)) { await press("lie"); await simw(300); await release("lie"); await simw(10000); continue; }
  if (/trick only Errol/.test(text)) { await G(() => { const m = window.__game.ctx.cast.get("maya"); window.__game.ctx.place(m.x, m.z - 1.5); }); await press("trick3"); await simw(300); await release("trick3"); await simw(800); continue; }
  if (/Climb the crate/.test(text) && st.target) {
    const t = st.target;
    await G((tt) => { const c = window.__game.ctx; c.place(tt.x + 1.6, tt.z, -Math.PI / 2); c.player.camYaw = c.player.moveYaw = Math.PI / 2; }, t);
    await press("up"); await sim(0.3); await press("jump"); await sim(0.05); await release("jump"); await sim(0.5);
    const y1 = await G(() => window.__game.ctx.player.y);
    await press("jump"); await sim(0.05); await release("jump"); await sim(1.2); await release("up");
    const p = await G(() => ({ x: window.__game.ctx.player.x, y: window.__game.ctx.player.y }));
    console.log(`  crate jump: on crate y=${y1.toFixed(2)}, after fence x=${p.x.toFixed(2)}`);
    if (p.x > -67) { console.log("FAIL: could not get over the fence"); break; }
    continue;
  }
  if (/^Run$/.test(text)) { await simw(2000); continue; }
  if (/Shake off/.test(text)) { await G(() => window.__game.ctx.place(-120, 60)); await simw(2500); continue; }
  if (/Make friends/.test(text)) {
    // greet the target, then satisfy their want
    const tg = st.target;
    if (tg) { await G((t) => window.__game.ctx.place(t.x + 0.8, t.z + 0.8), tg); await simw(300); }
    const now = await G(() => window.__game.now());
    if (now) { await press("act"); await simw(250); await release("act"); await simw(300); }
    for (const k of ["trick1", "trick2", "bark"]) { await press(k); await simw(200); await release(k); await simw(2600); }
    continue;
  }
  if (st.target) {
    const t = st.target;
    await G((tt) => { const c = window.__game.ctx; const a = Math.atan2(c.player.x - tt.x, c.player.z - tt.z); c.place(tt.x + Math.sin(a) * 1.0, tt.z + Math.cos(a) * 1.0); }, t);
    await simw(500);
    continue;
  }
  await simw(500);
}
console.log("errors:", errs.filter((e) => !/GPU stall|GL Driver|404/.test(e)).slice(0, 12).join("\n"));
await browser.close();

// node tools/moments.mjs outDir — gameplay screenshots of key moments (for visual review)
const pw = await import("playwright").catch(() => import("/opt/node22/lib/node_modules/playwright/index.mjs"));
const { chromium } = pw.default ?? pw;
const [,, dir] = process.argv;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1100, height: 640 } });
const errs = []; page.on("pageerror", (e) => errs.push(e.message));
await page.goto("http://localhost:8140/index.html?autostart");
await page.waitForFunction(() => window.__game && window.__game.phase === "play", null, { timeout: 180000 });
const G = (f, a) => page.evaluate(f, a);
async function moment(name, beat, setup) {
  await G((b) => window.__game.jumpTo(b), beat);
  for (let i = 0; i < 8; i++) { await G(() => window.__game.skipCut()); await G(() => window.__sim(0.3)); }
  if (setup) await G(setup);
  await G(() => window.__sim(2.5));
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${dir}/m_${name}.png` });
}
await moment("trail_sniff", "the-trail-through-the-rain", () => { const c = window.__game.ctx; c.input.press("sniff"); c.place(70, -37.5, -Math.PI / 2); c.player.camYaw = c.player.moveYaw = Math.PI / 2; });
await G(() => window.__game.ctx.input.release("sniff"));
await moment("night_alley", "first-night-alive", () => { const c = window.__game.ctx; c.place(20, -6, Math.PI / 2); c.player.camYaw = c.player.moveYaw = -Math.PI / 2; });
await moment("morning_crowd", "crossing-the-grid", null);
await moment("noon_bakery", "making-a-name", () => { const c = window.__game.ctx; c.place(50, 43, Math.PI / 2); c.player.camYaw = c.player.moveYaw = -Math.PI / 2 - 0.4; });
await moment("park_day", "the-gate-opens", () => { const c = window.__game.ctx; c.place(-75, -8, -Math.PI / 2); c.player.camYaw = c.player.moveYaw = Math.PI / 2; });
console.log("errors:", errs.slice(0, 5).join("\n"));
await browser.close();

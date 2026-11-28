// node tools/play.mjs out-prefix [beat] [secs]  — boot the game, optionally jump to a beat, skip its cut, screenshot
const pw = await import("playwright").catch(() => import("/opt/node22/lib/node_modules/playwright/index.mjs"));
const { chromium } = pw.default ?? pw;
const [,, out, beat = "", secs = "3", w = "1100", h = "640"] = process.argv;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errs = []; page.on("pageerror", (e) => errs.push("PAGEERROR " + e.message + " " + (e.stack || "").split("\n")[1]));
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errs.push(m.text().slice(0, 300)); });
await page.goto("http://localhost:8140/index.html?autostart", { waitUntil: "load" });
await page.waitForFunction(() => window.__game && window.__game.phase === "play", null, { timeout: 180000 });
if (beat) await page.evaluate((b) => window.__game.jumpTo(b), beat);
await page.waitForTimeout(1500);
await page.screenshot({ path: out + "_cut.png" });
for (let i = 0; i < 6; i++) { await page.evaluate(() => window.__game.skipCut()); await page.waitForTimeout(400); }
await page.waitForTimeout(+secs * 1000);
await page.screenshot({ path: out + "_play.png" });
const st = await page.evaluate(() => ({ beat: window.__game.beat, step: window.__game.stepIndex(), target: window.__game.target(), now: window.__game.now(), p: { x: window.__player.x.toFixed(1), z: window.__player.z.toFixed(1) }, calls: window.__stage.renderer.info.render.calls, tris: window.__stage.renderer.info.render.triangles }));
console.log(JSON.stringify(st));
console.log(errs.filter((e) => !/GPU stall|GL Driver/.test(e)).slice(0, 15).join("\n"));
await browser.close();

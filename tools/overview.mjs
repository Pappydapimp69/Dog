// node tools/overview.mjs out.png [sky] — top-down map overview via the game page
const pw = await import("playwright").catch(() => import("/opt/node22/lib/node_modules/playwright/index.mjs"));
const { chromium } = pw.default ?? pw;
const [,, out, sky = "noon", query = ""] = process.argv;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const errs = []; page.on("pageerror", (e) => errs.push(e.message)); page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") errs.push(m.text()); });
await page.goto(`http://localhost:8140/index.html?sky=${sky}${query}`);
await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
await page.evaluate(() => { document.getElementById("title").classList.add("hidden"); const s = window.__stage; s.camera.far = 2000; s.camera.updateProjectionMatrix(); window.__player.cutCam = true; window.__player.frozen = true;
  s.camera.position.set(-8, 300, 40); s.camera.lookAt(-8, 0, 0); s.scene.fog.density = 0; });
await page.waitForTimeout(3000);
await page.screenshot({ path: out });
console.log(JSON.stringify({ calls: await page.evaluate(() => window.__stage.renderer.info.render.calls), errs: errs.slice(0, 12) }));
await browser.close();

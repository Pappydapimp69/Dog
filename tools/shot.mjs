// node tools/shot.mjs "<url path+query>" out.png [w h waitMs]
// Screenshots a page served on :8140 with GPU emulation (SwiftShader).
const pw = await import("playwright").catch(() => import("/opt/node22/lib/node_modules/playwright/index.mjs"));
const { chromium } = pw.default ?? pw;
const [,, path, out, w = 1000, h = 640, wait = 2500] = process.argv;
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--use-gl=angle", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errs = [];
page.on("pageerror", (e) => errs.push(e.message));
page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
await page.goto("http://localhost:8140/" + path, { waitUntil: "load" });
await page.waitForFunction(() => window.__ready || window.__game, null, { timeout: 60000 }).catch(() => errs.push("never ready"));
await page.waitForTimeout(+wait);
await page.screenshot({ path: out });
const stats = await page.evaluate(() => window.__stats || null).catch(() => null);
console.log(JSON.stringify({ stats, errs }));
await browser.close();

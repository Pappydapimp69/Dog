// tests_world.mjs — the new branch's pure logic: palette, map, collisions,
// movement, traffic signals, and that every story beat has a way to play.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ramp, hexToHsl, P } from "../src/art/palette.js";
import * as M from "../src/world/map.js";
import { createCollider } from "../src/world/collide.js";
import { stepVelocity, SPEED, ACCEL } from "../src/game/player.js";
import { signalFor } from "../src/game/traffic.js";
import { NARRATIVE } from "../src/core/narrative-data.js";

test("a ramp's shadows lean cool and its highlights lean warm, not just darker and lighter", () => {
  const r = ramp(P.brickRed, 7);
  const [h0, , l0] = hexToHsl(r[0]), [h3, , l3] = hexToHsl(r[3]), [h6, , l6] = hexToHsl(r[6]);
  assert.ok(l0 < l3 && l3 < l6, "lightness rises along the ramp");
  const toward = (h, t) => Math.abs(((t - h + 540) % 360) - 180);
  assert.ok(toward(h0, 250) < toward(h3, 250), "shadow hue moves toward violet");
  assert.ok(toward(h6, 55) <= toward(h3, 55), "highlight hue moves toward warm yellow");
});

test("no building stands on a street", () => {
  for (const b of M.buildings()) {
    const half = Math.max(b.w || 8, b.d || 12) / 2 - 0.5;
    for (const s of Object.values(M.STREETS)) {
      const d = s.axis === "x" ? Math.abs(b.z - s.at) : Math.abs(b.x - s.at);
      const along = s.axis === "x" ? b.x : b.z;
      if (along < s.from || along > s.to) continue;
      assert.ok(d + 0.01 >= M.ROAD_W / 2 + Math.min(half, 6) - 0.5, `${b.type} at ${b.x.toFixed(1)},${b.z.toFixed(1)} is on ${s.name}`);
    }
  }
});

test("special buildings never overlap each other", () => {
  const sp = M.buildings().filter((b) => b.type !== "rowHouse");
  for (let i = 0; i < sp.length; i++) for (let j = i + 1; j < sp.length; j++) {
    const a = sp[i], b = sp[j];
    assert.ok(!(Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1 && Math.abs(a.z - b.z) < 10), `${a.type} overlaps ${b.type}`);
  }
});

test("every story place is inside the playable bounds", () => {
  for (const [id, p] of Object.entries(M.PLACES)) {
    assert.ok(p.x > M.BOUNDS.x0 && p.x < M.BOUNDS.x1 && p.z > M.BOUNDS.z0 && p.z < M.BOUNDS.z1, id);
  }
});

test("a crate lets a dog clear a fence it cannot jump from the ground", () => {
  const c = createCollider();
  c.wall(0, -5, 0, 5, 0.2, 2.0, "fence");
  c.box(1, 0, 0.9, 0.9, 0.96, "crate");
  const apex = (v, g) => (v * v) / (2 * g);
  const jump = apex(6.1, 15);
  assert.ok(0 + jump < 2.0, "from the ground the jump peaks below the fence");
  assert.ok(0.96 + jump > 2.0, "from the crate it clears the fence");
  assert.ok(c.hits(-0.1, 0, 0.3, 0.5), "the fence blocks a dog at kerb height");
  assert.equal(c.hits(-0.1, 0, 0.3, 2.1), null, "and not one above it");
  assert.equal(c.floorAt(1, 0, 0.3, 1.0), 0.96, "the crate top is a floor once above it");
});

test("move slides along a wall instead of stopping dead", () => {
  const c = createCollider();
  c.box(0, 2, 10, 1, Infinity);
  const r = c.move(0, 1, 1, 0.5, 0.3, 0);
  assert.equal(r.hitZ, true);
  assert.equal(r.hitX, false);
  assert.ok(r.x > 0.9);
});

test("velocity ramps up instead of snapping to top speed", () => {
  let v = { x: 0, z: 0 };
  v = stepVelocity(v, { x: 0, z: 1 }, SPEED.trot, 1 / 60);
  assert.ok(Math.hypot(v.x, v.z) <= ACCEL / 60 + 1e-9);
  for (let i = 0; i < 120; i++) v = stepVelocity(v, { x: 0, z: 1 }, SPEED.trot, 1 / 60);
  assert.ok(Math.abs(v.z - SPEED.trot) < 1e-6);
  // a hard turn sheds the old sideways velocity quickly
  for (let i = 0; i < 20; i++) v = stepVelocity(v, { x: 1, z: 0 }, SPEED.trot, 1 / 60);
  assert.ok(Math.abs(v.z) < 0.01, "sideways speed is gone in a third of a second");
});

test("the two street directions are never green at once", () => {
  for (let t = 0; t < 60; t += 0.1) {
    const a = signalFor("x", t), b = signalFor("z", t);
    assert.ok(!(a === "g" && b === "g") && !(a === "g" && b === "y") && !(a === "y" && b === "g"), `t=${t.toFixed(1)}: ${a}/${b}`);
  }
});

test("every narrative beat has a playable definition", () => {
  const src = readFileSync(new URL("../src/game/beats.js", import.meta.url), "utf8");
  for (const act of NARRATIVE.acts) for (const b of act.beats) assert.ok(src.includes(`B["${b.id}"]`), `beat ${b.id} has no play in beats.js`);
});

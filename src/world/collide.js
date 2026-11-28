// collide.js — the world's solid shapes, on a uniform grid.
//
// Shapes are axis-aligned boxes and circles with a height. Anything lower than
// the dog can step or jump onto becomes a floor (a crate by the fence is how a
// dog gets over it); anything taller is a wall. Pure maths: Node-testable.

export function createCollider(cell = 8) {
  const grid = new Map();
  const shapes = [];
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  function insert(s) {
    shapes.push(s);
    const i0 = Math.floor(s.minX / cell), i1 = Math.floor(s.maxX / cell);
    const j0 = Math.floor(s.minZ / cell), j1 = Math.floor(s.maxZ / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(s);
    }
    return s;
  }
  function near(x, z, r) {
    const out = new Set();
    const i0 = Math.floor((x - r) / cell), i1 = Math.floor((x + r) / cell);
    const j0 = Math.floor((z - r) / cell), j1 = Math.floor((z + r) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const l = grid.get(key(i, j)); if (l) for (const s of l) out.add(s);
    }
    return out;
  }
  const api = {
    shapes,
    /** Axis-aligned box, centre (x,z), size (w,d), height h (Infinity = building). */
    box(x, z, w, d, h = Infinity, tag = null) {
      return insert({ kind: "box", x, z, w, d, h, tag, minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, on: true });
    },
    /** A rotated box, stored as its axis-aligned bounds (rotations here are right angles). */
    rbox(x, z, w, d, rot, h = Infinity, tag = null) {
      const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
      return api.box(x, z, w * c + d * s, w * s + d * c, h, tag);
    },
    circle(x, z, r, h = Infinity, tag = null) {
      return insert({ kind: "circle", x, z, r, h, tag, minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, on: true });
    },
    /** A thin wall from a to b. */
    wall(ax, az, bx, bz, thick = 0.25, h = Infinity, tag = null) {
      const x = (ax + bx) / 2, z = (az + bz) / 2;
      const w = Math.abs(bx - ax) + thick, d = Math.abs(bz - az) + thick;
      return api.box(x, z, w, d, h, tag);
    },
    /** Height of the floor under a circle (the tallest shape top the dog is above). */
    floorAt(x, z, r, y) {
      let f = 0;
      for (const s of near(x, z, r)) {
        if (!s.on || s.h === Infinity || s.h > y + 0.05) continue;
        if (overlaps(s, x, z, r * 0.5)) f = Math.max(f, s.h);
      }
      return f;
    },
    /** Does a circle of radius r at height y hit anything it cannot pass over? */
    hits(x, z, r, y = 0) {
      for (const s of near(x, z, r)) {
        if (!s.on || s.h <= y + 0.02) continue;
        if (overlaps(s, x, z, r)) return s;
      }
      return null;
    },
    /**
     * Move a circle from (x,z) by (dx,dz), sliding along what it hits.
     * Returns { x, z, hitX, hitZ }.
     */
    move(x, z, dx, dz, r, y = 0) {
      let nx = x + dx, nz = z, hitX = false, hitZ = false;
      if (api.hits(nx, nz, r, y)) { nx = x; hitX = true; }
      nz = z + dz;
      if (api.hits(nx, nz, r, y)) { nz = z; hitZ = true; }
      return { x: nx, z: nz, hitX, hitZ };
    },
    /** First shape blocking the segment a→b (sampled), for camera pull-in and line of sight. */
    rayBlocked(ax, az, bx, bz, y = 1.5, steps = 12) {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        for (const s of near(x, z, 0.1)) if (s.on && s.h > y && overlaps(s, x, z, 0.05)) return t;
      }
      return 1;
    },
  };
  return api;
}

function overlaps(s, x, z, r) {
  if (s.kind === "circle") return (x - s.x) ** 2 + (z - s.z) ** 2 < (s.r + r) ** 2;
  const cx = Math.max(s.minX, Math.min(x, s.maxX)), cz = Math.max(s.minZ, Math.min(z, s.maxZ));
  return (x - cx) ** 2 + (z - cz) ** 2 < r * r;
}

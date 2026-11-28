// materials.js — shared materials and the geometry baker.
//
// Two jobs:
//  1. One cached material per look, so a thousand bricks share one shader.
//  2. bake(group): merge every mesh in a built asset into ONE mesh per
//     material, with world-space box-projected UVs for textured surfaces.
//     Assets are authored as readable hierarchies of primitives at high
//     segment counts; baking makes them cheap to draw (draw calls, not
//     triangles, are what the old game was really paying for — dog-47).

import * as THREE from "three";
import { mergeGeometries } from "../../vendor/addons/BufferGeometryUtils.js";
import * as TX from "./textures.js";
import { P } from "./palette.js";

const cache = new Map();

/**
 * mat("brick:brickRed") / mat("color", { color, roughness }) …
 * Textured looks set userData.tile = metres per texture tile; bake() uses it
 * to write world-space UVs so a tile is the same size on every wall.
 */
export function mat(kind, o = {}) {
  const key = kind + JSON.stringify(o);
  if (cache.has(key)) return cache.get(key);
  let m;
  const [k, arg] = kind.split(":");
  const tex = (pair, tile, extra = {}) => {
    const mm = new THREE.MeshStandardMaterial({ map: pair.map, bumpMap: pair.bump, bumpScale: o.bump ?? 1.2, roughness: o.roughness ?? 0.9, metalness: 0, color: o.color ?? 0xffffff, ...extra });
    mm.userData.tile = o.tile ?? tile;
    return mm;
  };
  switch (k) {
    case "asphalt": m = tex(TX.asphalt(arg === "wet"), 6, { roughness: arg === "wet" ? 0.35 : 0.92 }); break;
    case "sidewalk": m = tex(TX.sidewalk(), 3); break;
    case "brick": m = tex(TX.brick(arg || "brickRed"), 3); break;
    case "clapboard": m = tex(TX.clapboard(arg || "clapboardBlue"), 2.2, { roughness: 0.8 }); break;
    case "stucco": m = tex(TX.stucco(arg || "stuccoSage"), 3); break;
    case "concrete": m = tex(TX.concrete(), 3); break;
    case "grass": m = tex(TX.grass(), 5, { roughness: 1 }); break;
    case "chips": m = tex(TX.cedarChips(), 2.5, { roughness: 1 }); break;
    case "dirt": m = tex(TX.dirt(), 3, { roughness: 1 }); break;
    case "wood": m = tex(TX.wood(arg || "barkBrown"), 1.6, { roughness: 0.75 }); break;
    case "shingles": m = tex(TX.shingles(arg || "roofShingle"), 2.2); break;
    case "bark": m = tex(TX.bark(arg || "barkBrown"), 1.5, { roughness: 1 }); break;
    case "fur": m = tex(TX.fur(), 0.35, { roughness: 0.95, vertexColors: true, bumpScale: o.bump ?? 0.6 }); break;
    case "cloth": m = tex(TX.cloth(), 0.25, { roughness: 0.92, bumpScale: o.bump ?? 0.4 }); break;
    case "glass":
      m = new THREE.MeshStandardMaterial({ color: o.color ?? P.glassDay, roughness: o.roughness ?? 0.08, metalness: 0.6, emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1 });
      break;
    case "metal":
      m = new THREE.MeshStandardMaterial({ color: o.color ?? P.steel, roughness: o.roughness ?? 0.4, metalness: o.metalness ?? 0.85 });
      break;
    case "glow":
      m = new THREE.MeshBasicMaterial({ color: o.color ?? P.windowWarm, toneMapped: false, transparent: !!o.opacity, opacity: o.opacity ?? 1 });
      break;
    case "vcolor":
      m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.roughness ?? 0.85, metalness: o.metalness ?? 0 });
      break;
    default: // "color"
      m = new THREE.MeshStandardMaterial({ color: o.color ?? 0xff00ff, roughness: o.roughness ?? 0.8, metalness: o.metalness ?? 0, emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1, flatShading: !!o.flat, side: o.side ?? THREE.FrontSide, transparent: !!o.transparent, opacity: o.opacity ?? 1 });
  }
  m.name = key;
  cache.set(key, m);
  return m;
}

/** Shorthand for a plain coloured material. */
export const color = (hex, roughness = 0.8, extra = {}) => mat("color", { color: hex, roughness, ...extra });

/** Rewrite UVs by box projection in world space (after the geometry is in world coords). */
export function boxUV(geo, tile) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x; v = z; }
    else if (ax >= az) { u = z; v = y; }
    else { u = x; v = y; }
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/**
 * Merge every Mesh under `root` into one mesh per material. Geometry is moved
 * into root's local space. Returns a new Group holding the merged meshes.
 * Meshes flagged userData.keep stay separate (anything that animates).
 */
export function bake(root, { castShadow = true, receiveShadow = true, name } = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const keep = [];
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    if (o.userData.keep) { keep.push(o); return; }
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const m = o.material;
    if (m.userData && m.userData.tile && !o.userData.ownUV) boxUV(g, m.userData.tile);
    // normalise attribute sets so everything merges
    if (!g.attributes.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (m.vertexColors && !g.attributes.color) {
      const c = new Float32Array(g.attributes.position.count * 3).fill(1);
      g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    }
    if (!m.vertexColors && g.attributes.color) g.deleteAttribute("color");
    for (const k of Object.keys(g.attributes)) if (!["position", "normal", "uv", "color"].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {};
    if (!buckets.has(m)) buckets.set(m, []);
    buckets.get(m).push(g);
  });
  const out = new THREE.Group();
  out.name = name || root.name;
  for (const [m, list] of buckets) {
    const merged = mergeGeometries(list, false);
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, m);
    mesh.castShadow = castShadow && !m.userData.noShadow; mesh.receiveShadow = receiveShadow;
    out.add(mesh);
  }
  for (const k of keep) {
    k.parent.updateMatrixWorld(true);
    const mtx = new THREE.Matrix4().multiplyMatrices(inv, k.matrixWorld);
    k.removeFromParent();
    mtx.decompose(k.position, k.quaternion, k.scale);
    out.add(k);
  }
  out.userData = { ...root.userData };
  return out;
}

/** Make a mesh with shadows on. */
export function mesh(geo, material, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, material);
  m.castShadow = cast; m.receiveShadow = receive;
  return m;
}

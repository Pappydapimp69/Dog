# Art direction and asset contract

The old game drew everything from unbevelled boxes in a dozen flat colours. This
branch replaces all of it. The target is **stylised realism, a warm storybook
city at night and dawn**: soft rounded forms, believable proportions, real
detail where the camera looks (stoops, windows, faces, paws), and a broad,
hue-shifted palette.

## Rules every asset follows

1. **Units are metres.** +Y is up. An asset's origin sits on the ground at its
   footprint centre, and it faces **+Z** (its front, door or face looks toward +Z).
2. **Colour only from `src/art/palette.js`.** Use `P.<name>` swatches or
   `P.ramp(name, n)[i]` for darker/lighter shades (ramps are hue-shifted: shadows
   go cool, highlights go warm). Use `vary(hex, rnd)` with a seeded `rng(seed)`
   for per-instance variety. No raw hex literals in asset code except via the palette.
   You may ADD swatches to `BASE` in palette.js if a colour is truly missing.
3. **Materials only from `src/art/materials.js`**: `mat("brick:brickRed")`,
   `mat("clapboard:clapboardCream")`, `mat("wood:barkBrown")`, `mat("glass")`,
   `mat("metal", {color})`, `color(hex, roughness)` … Textured materials get
   world-space UVs automatically when baked.
4. **Higher poly, smooth shading.** Curved things use real curves: spheres 24–48
   segments, cylinders 16–32 radial segments, `LatheGeometry` for turned shapes
   (hydrants, bins, posts, bottles, lamp heads), `RoundedBoxGeometry` from
   `vendor/addons/RoundedBoxGeometry.js` for anything boxy that should not look
   like a crate (bevel radius 0.02–0.08). `TubeGeometry` / `CatmullRomCurve3` for
   rails, cables, tails, handles. No `flatShading` except deliberate faceting.
5. **Bake static assets.** Build a readable hierarchy, then return
   `bake(group)` so the asset costs one draw call per material. Anything that
   must move (a lid, a gate leaf, a door, a limb) is a separate mesh flagged
   `mesh.userData.keep = true` (bake keeps it as a child), or the asset is
   simply not baked (characters).
6. **Budgets** (triangles, before instancing): small prop ≤ 4k, large prop ≤ 12k,
   building ≤ 40k, character ≤ 25k. Draw calls matter more than triangles:
   aim for ≤ 8 materials per baked asset.
7. **Shadows**: `castShadow`/`receiveShadow` on (bake does it).
8. **Night matters as much as day.** Windows use emissive glass materials whose
   `emissiveIntensity` the stage drives (register through the returned
   `userData.windows` array of materials); lamps expose `userData.lamps` entries
   `{ light?, glow: material, base, col }` for `stage.addLamp`. Use
   `mat("glass", { emissive: P.windowWarm, emissiveIntensity: 0 })` style
   materials, one shared per look (cache by passing identical options).
9. **Determinism**: every random choice comes from `rng(seed)`.
10. **Gallery**: each module exports `galleryItems = { name: () => Object3D }`.
    Preview with the local server on :8140:
    `node tools/shot.mjs "gallery.html?m=src/art/props.js&item=hydrant&sky=noon&yaw=0.6&dist=3&h=0.4" out.png 900 600`
    (`sky` = noon | morning | dawn | dusk | night | rain-night | storm | overcast;
    omit `item` to lay all items in a row with `gap` metres between them;
    `window.__stats` reports triangles and draw calls).

## Palette mood by place

- Delancey blocks: brick reds/browns/plum, sodium-orange street lamps at night,
  teal and mustard storefront accents, wet asphalt reflections.
- Marigold Bakery: warm gold window light, green-and-cream awning, flour white.
- Wren Street: cream and ochre brick walk-ups, iron stoop rails, window plants.
- Peralta Street: wooden clapboard houses (blue, cream, sage), front yards, trees.
- Peralta Dog Run: cedar chips, chain-link, a big shade oak, green bench, pavilion.
- City Animal Services: pale concrete, institutional blue, white van.

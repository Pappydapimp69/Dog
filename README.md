# Biscuit — a dog story

A third-person 3D browser game in three acts. Biscuit, a nine-year-old mutt
going gray at the muzzle, is left in the rain under the Delancey underpass. He
follows the one scent in the city that still smells like home: Maya, a
night-shift baker who used to care for his late owner, Errol. Built with
three.js r160 (vendored), no build step, no downloaded assets: every model,
texture and sound is generated in code.

This `gptbs` branch is a rebuild from an orphan commit. It keeps only the
logic that already worked (the narrative and its controller, the story chain,
the cutscene compiler, the scent field, reputation, and the procedural audio
engine, all with their tests) and replaces everything that drew or played the
world.

## Play

The game opens on a ZP Studios splash; the first key, click, tap or pad
button dismisses it and starts the sound, so the rain and score play over
the title while the city loads.

```bash
python3 -m http.server 8000     # ES modules need http, not file://
# open http://localhost:8000
```

| Action | Keyboard / mouse | Touch | Pad |
| --- | --- | --- | --- |
| Move | WASD / arrows | left thumb | left stick |
| Look | drag or move the mouse | drag right side | right stick |
| Run | Shift | RUN | RT |
| Act (the prompt says what) | E | ACT | A |
| Smell (Scent View) | hold F | SNIFF | LT |
| Bark | B | BARK | X |
| Tricks: Sit, Shake, Curtain Call | T, or 1 2 3 | TRICK | Y menu, or D-pad ◀ ▲ ▶ |
| Lie down | C | — | RB |
| Jump | Space | JUMP | B |
| Pause, options | Esc / P | II | Menu |
| In the pause menu | ↑ ↓ choose, E select, Esc back | tap | D-pad or stick ▲▼, A select, B back |
| Cutscenes | E next shot, hold X skip | tap | A next shot, hold B skip |
| Start from the title | E / Enter | tap Begin | A or Start |

## How the game guides you

The scent is the main way to find things: hold F and the trail you are
following glows as a ribbon that flows toward where it leads. On top of
that, the active step of the story always has:

- an **objective card** (top left) with the beat's steps as a checklist and
  a distance line;
- a **light pillar** over the target, visible above the rooftops, a pulsing
  ground ring when you are close, and a bobbing marker over people;
- **glowing paw prints** along the walkable route to the target;
- the target, scents, people and danger on the **compass** strip;
- an **edge arrow** with the distance when the target is off-screen;
- the route and a pin on the **minimap**;
- a **toast** when the objective changes, and one context **prompt** for the
  act button.

Everything but the card and the prompt can be switched off in Pause → Quest
markers, for players who want to navigate by nose alone. Restart story in
the same menu asks for a second press, because it erases the save.

## The map

One hand-planned neighbourhood built around the story's places: the rail
underpass on Delancey Ave where it begins, the service alley with the
laundromat's warm dryer vent, 44 Wren Street, Marigold Bakery on the corner of
Grand and Wren, Errol's clapboard house on Peralta Street, the Peralta Street
Dog Run across from it, and City Animal Services with its kennel runs.

## Files

- `index.html`, `style.css` — page, HUD and cinema overlay
- `src/main.js` — boot and frame loop
- `src/world/` — `stage.js` (renderer, directed sky presets, sun shadows,
  rain, lightning), `map.js` (the layout as data), `build.js` (ground,
  streets, blocks, placement, chunk merging), `collide.js`
- `src/art/` — `palette.js` (hue-shifted ramps), `textures.js` (procedural
  canvas textures with bump maps), `materials.js` (material cache and the
  geometry baker), `sculpt.js`, `dog.js`, `human.js`, `buildings.js`,
  `props.js`, `vehicles.js`
- `src/game/` — `game.js` (engine and shared systems), `beats.js` (how each
  story beat plays), `cues.js`, `cinema.js`, `cast.js`, `traffic.js`,
  `scentview.js`, `player.js`, `input.js`
- `src/core/` — carried over unchanged: `narrative-data.js` (generated from
  `design/narrative-fable-draft.json` by `scripts/gen-narrative.mjs`),
  `narrative.js`, `story.js`, `cutscene.js`, `scent.js`, `reputation.js`,
  `audio.js`
- `gallery.html` — asset viewer: `gallery.html?m=src/art/props.js&item=hydrant&sky=dusk`
- `tools/` — `shot.mjs` (gallery screenshot), `play.mjs` (boot and
  screenshot a beat), `walkthrough.mjs` (plays the whole story headlessly),
  `overview.mjs` (top-down map)
- `docs/ART.md` — the art contract every asset follows

## Tests

```bash
node --test tests/*.mjs                       # pure logic
python3 -m http.server 8140 &                 # then the browser checks:
node tools/walkthrough.mjs                    # plays every beat to the end
```

# Biscuit (Dog) — working notes

Read `README.md` for the layout and `docs/ART.md` before touching any asset.

- Run `node --test tests/*.mjs` and, with `python3 -m http.server 8140`
  running, `node tools/walkthrough.mjs` before calling work done. The
  walkthrough plays every story beat from the cold open to the end and fails
  on a beat that does not advance.
- Headless Chromium renders with SwiftShader and runs at a few frames per
  second; drive game time with `window.__sim(seconds)` instead of waiting.
- Story order, titles and cutscenes live in the narrative data; how a beat
  plays lives in `src/game/beats.js`. One function, `now()` in
  `src/game/game.js`, decides what the act button does; every prompt comes
  from it.

## GPTBS
Before planning or editing, use the gptbs skill: recall with `--project Dog`, read `read_first`, `watch` and `open`, and record what was learned before finishing. GPTBS is the `GPTBS` branch of Pappydapimp69/BS, linked into this environment. If it is missing, attach and clone it (gptbs skill, Step 0); say so only if that fails.

// cues.js — every way the game tells the player where to go and what to do.
//
// One resolved "now" drives all of them (GPTBS: resolve what the player can do
// in one place and draw every prompt from it). Layers, from most diegetic to
// least, after the Ghost of Tsushima "weenie" taxonomy (flags, breadcrumbs,
// modifiers) and Xbox Accessibility Guideline 109 (optional markers):
//   - a light pillar ("flag") over the current target, visible above roofs,
//     a pulsing ground ring when near, and a bobbing marker on people;
//   - glowing paw-print breadcrumbs along the walkable route to the target;
//   - the compass strip with the target, scents and people on it;
//   - an edge arrow when the target is off-screen, with distance;
//   - the minimap with the route and the pin;
//   - the objective card with step checklist, and a toast when it changes.
// The pillar/compass/arrow/route can be switched off (Pause → Quest markers);
// the objective card and prompts always stay.

import * as THREE from "three";
import { P } from "../art/palette.js";
import { glowDot } from "../art/textures.js";
import * as M from "../world/map.js";

const $ = (id) => document.getElementById(id);

export function createCues({ stage, world, input }) {
  const { scene, camera } = stage;
  const el = {
    hud: $("hud"), quest: $("quest"), act: $("quest-act"), title: $("quest-title"), steps: $("quest-steps"), dist: $("quest-dist"),
    prompt: $("prompt"), toast: $("toast"), compass: $("compass-strip"), off: $("offscreen"), labels: $("labels"), hint: $("hint"),
    mini: $("minimap"), warm: $("m-warm"), stam: $("m-stam"), notice: $("m-notice"),
  };
  let guides = true;

  // ---- light pillar + ground ring + top diamond
  const beacon = new THREE.Group();
  const pillarMat = new THREE.ShaderMaterial({
    uniforms: { col: { value: new THREE.Color(P.questGold) }, t: { value: 0 }, op: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 col; uniform float t; uniform float op; varying vec2 vUv;
      void main(){ float edge = pow(1.0 - abs(vUv.x - 0.5) * 2.0, 2.0); float fade = (1.0 - vUv.y) * smoothstep(0.0, 0.06, vUv.y);
        float bands = 0.75 + 0.25 * sin(vUv.y * 40.0 - t * 4.0);
        gl_FragColor = vec4(col * 1.6, edge * fade * bands * 0.75 * op); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 60, 24, 1, true), pillarMat);
  pillar.position.y = 30; beacon.add(pillar);
  const ringMat = new THREE.MeshBasicMaterial({ color: P.questGold, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.0, 64).rotateX(-Math.PI / 2), ringMat);
  ring.position.y = 0.2; beacon.add(ring);
  const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.48, 48).rotateX(-Math.PI / 2), ringMat);
  ring2.position.y = 0.21; beacon.add(ring2);
  const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), new THREE.MeshStandardMaterial({ color: P.questGold, emissive: P.questGold, emissiveIntensity: 1.4, roughness: 0.3, metalness: 0.2 }));
  diamond.scale.y = 1.5; beacon.add(diamond);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowDot(), color: P.questGold, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  glow.scale.setScalar(2.2); beacon.add(glow);
  beacon.visible = false; scene.add(beacon);

  // ---- paw-print breadcrumbs (instanced decals)
  const PAWS = 40;
  const pawTex = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.beginPath(); x.ellipse(32, 40, 13, 11, 0, 0, Math.PI * 2); x.fill();
    for (const [px, py, r] of [[17, 22, 6], [27, 15, 6], [38, 15, 6], [48, 22, 6]]) { x.beginPath(); x.ellipse(px, py, r, r * 1.2, 0, 0, Math.PI * 2); x.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const paws = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.34, 0.34).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: pawTex, color: P.questGold, transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }), PAWS);
  paws.frustumCulled = false; paws.count = 0; scene.add(paws);
  const dummy = new THREE.Object3D();

  // ---- route on a walkability grid (2 m cells), recomputed when needed
  const CELL = 2, X0 = M.BOUNDS.x0 - 4, Z0 = M.BOUNDS.z0 - 4, NX = Math.ceil((M.BOUNDS.x1 - X0 + 4) / CELL), NZ = Math.ceil((M.BOUNDS.z1 - Z0 + 4) / CELL);
  let walk = null;
  function buildGrid() {
    walk = new Uint8Array(NX * NZ);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const x = X0 + (i + 0.5) * CELL, z = Z0 + (j + 0.5) * CELL;
      walk[j * NX + i] = world.col.hits(x, z, 0.55, 0.3) ? 0 : 1;
    }
  }
  function route(ax, az, bx, bz) {
    if (!walk) buildGrid();
    const ci = (x) => Math.max(0, Math.min(NX - 1, Math.floor((x - X0) / CELL))), cj = (z) => Math.max(0, Math.min(NZ - 1, Math.floor((z - Z0) / CELL)));
    const s = cj(az) * NX + ci(ax), g = cj(bz) * NX + ci(bx);
    const open = [s], came = new Int32Array(NX * NZ).fill(-1), gs = new Float32Array(NX * NZ).fill(1e9);
    gs[s] = 0; const fs = new Map([[s, 0]]);
    const h = (k) => Math.hypot((k % NX) - (g % NX), Math.floor(k / NX) - Math.floor(g / NX));
    let iter = 0;
    while (open.length && iter++ < 9000) {
      let bi = 0; for (let k = 1; k < open.length; k++) if ((fs.get(open[k]) ?? 1e9) < (fs.get(open[bi]) ?? 1e9)) bi = k;
      const cur = open.splice(bi, 1)[0];
      if (cur === g) break;
      const cx = cur % NX, cz = Math.floor(cur / NX);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= NX || nz >= NZ) continue;
        const n = nz * NX + nx;
        if (!walk[n] && n !== g) continue;
        if (dx && dz && (!walk[cz * NX + nx] || !walk[nz * NX + cx])) continue;
        const ng = gs[cur] + (dx && dz ? 1.414 : 1);
        if (ng < gs[n]) { gs[n] = ng; came[n] = cur; fs.set(n, ng + h(n)); if (!open.includes(n)) open.push(n); }
      }
    }
    if (came[g] < 0 && g !== s) return null;
    const pts = [];
    for (let k = g; k !== -1 && k !== s; k = came[k]) pts.push({ x: X0 + ((k % NX) + 0.5) * CELL, z: Z0 + (Math.floor(k / NX) + 0.5) * CELL });
    pts.reverse();
    return pts;
  }
  let routePts = null, routeFor = null, routeAt = { x: 1e9, z: 1e9 }, routeT = 0;

  // ---- minimap background, drawn once
  const MINI_R = 70;   // metres shown from centre to edge
  const bg = document.createElement("canvas"); bg.width = bg.height = 1024;
  const MW = 280; // metres across the background canvas (-140..140)
  function drawBg() {
    const x = bg.getContext("2d"), k = bg.width / MW, ox = bg.width / 2, oz = bg.height / 2;
    const X = (v) => ox + v * k, Z = (v) => oz + v * k;
    x.fillStyle = "#2a2d36"; x.fillRect(0, 0, bg.width, bg.height);
    // blocks
    x.fillStyle = "#3b3e48"; x.fillRect(0, 0, bg.width, bg.height);
    x.fillStyle = "#4e5260";
    for (const b of world.buildings) {
      const fp = (b.ud && b.ud.footprint) || { w: b.w, d: b.d || 12 };
      const c = Math.abs(Math.cos(b.rot)), s = Math.abs(Math.sin(b.rot));
      const w = fp.w * c + fp.d * s, d = fp.w * s + fp.d * c;
      x.fillRect(X(b.x - w / 2), Z(b.z - d / 2), w * k, d * k);
    }
    // park
    x.fillStyle = "#4f7a3c"; x.fillRect(X(M.PARK.x0), Z(M.PARK.z0), (M.PARK.x1 - M.PARK.x0) * k, (M.PARK.z1 - M.PARK.z0) * k);
    // streets
    x.fillStyle = "#1a1c22";
    for (const s of Object.values(M.STREETS)) {
      if (s.axis === "x") x.fillRect(X(-140), Z(s.at - M.ROAD_W / 2), MW * k, M.ROAD_W * k);
      else x.fillRect(X(s.at - M.ROAD_W / 2), Z(-140), M.ROAD_W * k, MW * k);
    }
    x.fillStyle = "#24262e"; x.fillRect(X(M.ALLEY.x0), Z(M.ALLEY.z - M.ALLEY.half), (M.ALLEY.x1 - M.ALLEY.x0) * k, M.ALLEY.half * 2 * k);
    x.fillStyle = "#555"; x.fillRect(X(M.RAIL_X - 3), Z(-140), 10 * k, MW * k);
    x.font = "bold 18px system-ui"; x.fillStyle = "rgba(255,255,255,0.55)"; x.textAlign = "center";
    for (const s of Object.values(M.STREETS)) {
      x.save();
      if (s.axis === "x") { x.translate(X(-100), Z(s.at) + 6); }
      else { x.translate(X(s.at) + 6, Z(70)); x.rotate(-Math.PI / 2); }
      x.fillText(s.name.toUpperCase(), 0, 0); x.restore();
    }
  }

  // ---- compass
  const ticks = [];
  for (let d = 0; d < 360; d += 15) {
    const t = document.createElement("div");
    const lab = { 0: "N", 90: "E", 180: "S", 270: "W" }[d];
    t.className = "tick" + (lab ? "" : " minor"); t.textContent = lab || "·";
    el.compass.appendChild(t); ticks.push([d, t]);
  }
  const markerPool = [];
  function compassMarkers(list, yaw) {
    const W = el.compass.clientWidth || 400;
    // camera forward heading (0 = north/-z, clockwise)
    const fwd = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));   // direction camera looks (x,z)
    const bearingOf = (dx, dz) => Math.atan2(dx, -dz);         // 0 = north, + = east
    const camB = bearingOf(-Math.sin(yaw), -Math.cos(yaw));
    const FOV = Math.PI * 0.75;
    const place = (b) => { let d = ((b - camB + Math.PI * 3) % (Math.PI * 2)) - Math.PI; return d; };
    for (const [deg, t] of ticks) {
      const d = place(deg * Math.PI / 180);
      t.style.display = Math.abs(d) > FOV / 2 ? "none" : "";
      t.style.left = (W / 2 + (d / (FOV / 2)) * (W / 2)) + "px";
    }
    let i = 0;
    for (const m of list) {
      let e = markerPool[i];
      if (!e) { e = document.createElement("div"); el.compass.appendChild(e); markerPool.push(e); }
      const d = place(bearingOf(m.dx, m.dz));
      const clamped = Math.max(-FOV / 2, Math.min(FOV / 2, d));
      e.className = "mk " + m.kind; e.textContent = m.icon || "";
      e.style.display = ""; e.style.left = (W / 2 + (clamped / (FOV / 2)) * (W / 2 - 12)) + "px";
      e.style.opacity = Math.abs(d) > FOV / 2 ? 0.6 : 1;
      i++;
      void fwd;
    }
    for (; i < markerPool.length; i++) markerPool[i].style.display = "none";
  }

  // ---- people labels
  const labelEls = new Map();
  function label(key, x, y, z, html, cls) {
    let e = labelEls.get(key);
    if (!e) { e = document.createElement("div"); e.className = "lab"; el.labels.appendChild(e); labelEls.set(key, e); }
    const v = new THREE.Vector3(x, y, z).project(camera);
    const on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    e.style.display = on ? "" : "none";
    if (!on) return e;
    e.className = "lab " + cls;
    if (e._html !== html) { e.innerHTML = html; e._html = html; }
    e.style.left = ((v.x + 1) / 2 * innerWidth) + "px";
    e.style.top = ((1 - v.y) / 2 * innerHeight) + "px";
    e._seen = true;
    return e;
  }

  // ---- state
  let target = null;      // { x, z, y?, label, kind, actor? }
  let stepsSig = "";
  let toastT = 0, hintT = 0;
  const tmp = new THREE.Vector3();

  const api = {
    set guides(v) { guides = !!v; },
    get guides() { return guides; },
    route: (ax, az, bx, bz) => route(ax, az, bx, bz),
    show(v) { el.hud.classList.toggle("hidden", !v); },
    /** The objective card. steps: [{ text, done, active, count }] */
    objective(actLabel, title, steps) {
      const sig = actLabel + title + JSON.stringify(steps);
      if (sig === stepsSig) return;
      stepsSig = sig;
      el.act.textContent = actLabel; el.title.textContent = title;
      el.steps.innerHTML = "";
      for (const s of steps) {
        const li = document.createElement("li");
        li.className = (s.done ? "done" : "") + (s.active ? " active" : "");
        li.textContent = s.text;
        if (s.count) { const c = document.createElement("span"); c.className = "count"; c.textContent = s.count; li.appendChild(c); }
        el.steps.appendChild(li);
      }
      el.quest.classList.toggle("hidden", !title);
      el.quest.classList.add("pulse"); setTimeout(() => el.quest.classList.remove("pulse"), 450);
    },
    toast(kicker, text, secs = 3.2) {
      el.toast.querySelector(".toast-kicker").textContent = kicker;
      el.toast.querySelector(".toast-text").textContent = text;
      el.toast.classList.remove("hidden");
      el.toast.style.animation = "none"; void el.toast.offsetWidth; el.toast.style.animation = "";
      toastT = secs;
    },
    hint(text, secs = 4) { el.hint.textContent = text; el.hint.classList.toggle("hidden", !text); hintT = secs; },
    prompt(action, text) {
      if (!text) { el.prompt.classList.add("hidden"); return; }
      el.prompt.classList.remove("hidden");
      el.prompt.querySelector("kbd").textContent = input.glyph(action);
      el.prompt.querySelector("span").textContent = text;
    },
    setTarget(t) { target = t; if (!t) { routePts = null; } },
    get target() { return target; },
    meters({ warm = null, stamina = 1, notice = null }) {
      el.warm.classList.toggle("hidden", warm == null);
      if (warm != null) { el.warm.querySelector("b").style.width = Math.round(warm * 100) + "%"; el.warm.classList.toggle("low", warm < 0.3); }
      el.stam.querySelector("b").style.width = Math.round(stamina * 100) + "%";
      el.notice.classList.toggle("hidden", notice == null);
      if (notice != null) el.notice.querySelector("b").style.width = Math.round(notice * 100) + "%";
    },

    update(dt, t, player, { people = [], extraMarkers = [] } = {}) {
      if (toastT > 0) { toastT -= dt; if (toastT <= 0) el.toast.classList.add("hidden"); }
      if (hintT > 0) { hintT -= dt; if (hintT <= 0) el.hint.classList.add("hidden"); }
      pillarMat.uniforms.t.value = t;
      const tg = target && (target.actor ? { ...target, x: target.actor.x, z: target.actor.z } : target);

      // beacon
      let dist = 0;
      if (tg && guides) {
        dist = Math.hypot(tg.x - player.x, tg.z - player.z);
        const gy = world.groundAt(tg.x, tg.z);
        beacon.visible = true;
        beacon.position.set(tg.x, gy, tg.z);
        const near = dist < 4;
        pillar.visible = !tg.actor && dist > 6;
        pillarMat.uniforms.op.value = Math.min(1, (dist - 6) / 10);
        const ry = (tg.actor ? 2.35 : 1.1) + Math.sin(t * 2.4) * 0.12;
        diamond.position.y = ry; glow.position.y = ry; diamond.rotation.y = t * 1.6;
        const ps = 1 + ((t * 0.8) % 1) * 0.8;
        ring.scale.setScalar(tg.r ? tg.r * ps * 0.8 : ps); ring2.scale.setScalar(tg.r ? tg.r : 1);
        ringMat.opacity = near ? 0.9 : 0.55 * (1 - ((t * 0.8) % 1));
        ring.visible = ring2.visible = !tg.actor;
      } else beacon.visible = false;

      // breadcrumbs: recompute route when the player has moved or the target changed
      routeT -= dt;
      const key = tg ? Math.round(tg.x) + "," + Math.round(tg.z) : null;
      if (tg && guides && !tg.noRoute && (key !== routeFor || (routeT <= 0 && Math.hypot(player.x - routeAt.x, player.z - routeAt.z) > 5))) {
        routeFor = key; routeAt = { x: player.x, z: player.z }; routeT = 0.8;
        routePts = dist > 7 ? route(player.x, player.z, tg.x, tg.z) : null;
      }
      if (!tg || !guides || tg.noRoute) routePts = null;
      let n = 0;
      if (routePts && routePts.length > 1) {
        // walk the polyline from the player, a paw every 1.1 m, alternating sides, fading out
        let acc = 0, side = 1, prev = { x: player.x, z: player.z };
        for (let i = 0; i < routePts.length && n < PAWS; i++) {
          const p = routePts[i];
          const segL = Math.hypot(p.x - prev.x, p.z - prev.z);
          const hdg = Math.atan2(p.x - prev.x, p.z - prev.z);
          let s = 1.6 - acc;
          while (s <= segL && n < PAWS) {
            const f = s / (segL || 1);
            const x = prev.x + (p.x - prev.x) * f + Math.cos(hdg) * 0.13 * side, z = prev.z + (p.z - prev.z) * f - Math.sin(hdg) * 0.13 * side;
            dummy.position.set(x, world.groundAt(x, z) + 0.03, z); dummy.rotation.set(0, hdg, 0);
            const wave = 0.5 + 0.5 * Math.sin(t * 5 - n * 0.6);
            dummy.scale.setScalar((1 - n / PAWS) * (0.75 + wave * 0.35));
            dummy.updateMatrix(); paws.setMatrixAt(n++, dummy.matrix);
            side = -side; s += 1.1;
          }
          acc = (segL - (s - 1.1));
          prev = p;
        }
      }
      paws.count = n; paws.instanceMatrix.needsUpdate = true;

      // distance line
      el.dist.textContent = tg && tg.label ? `${tg.label} · ${Math.round(dist)} m` : "";

      // off-screen arrow
      if (tg && guides) {
        tmp.set(tg.x, world.groundAt(tg.x, tg.z) + 1.2, tg.z).project(camera);
        const behind = tmp.z > 1;
        let sx = tmp.x, sy = tmp.y;
        if (behind) { sx = -sx; sy = -sy; }
        const onScreen = !behind && Math.abs(sx) < 0.92 && Math.abs(sy) < 0.88;
        el.off.classList.toggle("hidden", onScreen);
        if (!onScreen) {
          const ang = Math.atan2(sy, sx);
          const m = Math.max(Math.abs(Math.cos(ang)) / 0.86, Math.abs(Math.sin(ang)) / 0.72);
          const ex = Math.cos(ang) / m, ey = Math.max(-0.6, Math.sin(ang) / m);
          el.off.style.left = ((ex + 1) / 2 * innerWidth) + "px";
          el.off.style.top = ((1 - ey) / 2 * innerHeight) + "px";
          el.off.querySelector(".arrow").style.transform = `rotate(${-ang}rad)`;
          el.off.querySelector(".lbl").textContent = `${Math.round(dist)} m`;
        }
      } else el.off.classList.add("hidden");

      // compass
      const marks = [];
      if (tg && guides) marks.push({ dx: tg.x - player.x, dz: tg.z - player.z, kind: "quest", icon: "★" });
      for (const m of extraMarkers) marks.push({ dx: m.x - player.x, dz: m.z - player.z, kind: m.kind, icon: m.icon });
      compassMarkers(marks, player.camYaw);

      // labels over people
      for (const e of labelEls.values()) e._seen = false;
      for (const p of people) {
        const d = Math.hypot(p.x - player.x, p.z - player.z);
        if (d > (p.always ? 60 : 22)) continue;
        const ic = p.icon ? `<span class="ic">${p.icon}</span>` : "";
        const nm = p.name ? `<span class="nm">${p.name}</span>` : "";
        const bar = p.bond != null ? `<span class="bar"><b style="width:${Math.round(p.bond * 100)}%"></b></span>` : "";
        const dd = p.icon && d > 8 ? `<span class="d">${Math.round(d)} m</span>` : "";
        label(p.key, p.x, p.y + (p.h || 2.1), p.z, ic + nm + bar + dd, p.cls || "person");
      }
      for (const e of labelEls.values()) if (!e._seen) e.style.display = "none";

      // minimap
      api.drawMini(player, tg, people);
    },

    drawMini(player, tg, people) {
      const c = el.mini, x = c.getContext("2d"), W = c.width, k = (W / 2) / MINI_R;
      if (!bg._drawn) { drawBg(); bg._drawn = true; }
      x.save();
      x.clearRect(0, 0, W, W);
      x.beginPath(); x.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2); x.clip();
      x.translate(W / 2, W / 2);
      x.rotate(player.camYaw - Math.PI);   // forward is up
      const bk = bg.width / MW;
      x.drawImage(bg, (-player.x - MW / 2) * k, (-player.z - MW / 2) * k, MW * k, MW * k);
      void bk;
      // route
      if (routePts && routePts.length) {
        x.strokeStyle = "rgba(255,207,74,0.85)"; x.lineWidth = 4; x.setLineDash([6, 6]); x.beginPath();
        x.moveTo(0, 0);
        for (const p of routePts) x.lineTo((p.x - player.x) * k, (p.z - player.z) * k);
        x.stroke(); x.setLineDash([]);
      }
      for (const p of people) {
        if (!p.mini) continue;
        x.fillStyle = p.mini; x.beginPath(); x.arc((p.x - player.x) * k, (p.z - player.z) * k, 5, 0, Math.PI * 2); x.fill();
      }
      if (tg && guides) {
        let tx = (tg.x - player.x) * k, tz = (tg.z - player.z) * k;
        const L = Math.hypot(tx, tz), R = W / 2 - 14;
        if (L > R) { tx *= R / L; tz *= R / L; }
        x.fillStyle = "#ffcf4a"; x.strokeStyle = "#2a1d00"; x.lineWidth = 3;
        x.beginPath(); x.arc(tx, tz, 11, 0, Math.PI * 2); x.fill(); x.stroke();
        x.fillStyle = "#2a1d00"; x.font = "bold 14px system-ui"; x.textAlign = "center"; x.textBaseline = "middle";
        x.save(); x.translate(tx, tz); x.rotate(-(player.camYaw - Math.PI)); x.fillText("★", 0, 1); x.restore();
      }
      x.restore();
      // the dog, always centre, pointing its heading relative to view
      x.save(); x.translate(W / 2, W / 2); x.rotate(-(player.heading - player.camYaw) + 0);
      x.rotate(Math.PI);
      x.fillStyle = "#fff"; x.strokeStyle = "#000"; x.lineWidth = 2;
      x.beginPath(); x.moveTo(0, -14); x.lineTo(9, 10); x.lineTo(0, 5); x.lineTo(-9, 10); x.closePath(); x.fill(); x.stroke();
      x.restore();
    },
  };
  return api;
}

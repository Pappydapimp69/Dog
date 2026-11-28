// player.js — Biscuit's body: movement, jumping, stamina, and the follow camera.
//
// Movement and camera are ported from the old game's world.js, where they had
// been playtested and tested: velocity is a vector that accelerates along the
// stick and sheds sideways speed fast (crisp steering, short skids), and the
// follow-cam eases behind the dog only after sustained travel, never steering
// the controls while the stick is held (the movement basis `moveYaw` is
// frozen while moving and re-syncs on release). Speeds are rescaled to metres:
// the dog is now a 0.55 m mutt, not a human-sized box.

export const SPEED = { walk: 3.6, trot: 5.0, sprint: 8.2 };
export const ACCEL = 14, DECEL = 34, TURN = 52, GRAVITY = 15, JUMP_V = 6.1, RADIUS = 0.32;

const TAU = Math.PI * 2;
const wrap = (a) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;

/**
 * One step of the planar velocity model. Pure: (vel, dir, target, dt) -> vel.
 * dir is a unit vector (or null for no input).
 */
export function stepVelocity(vel, dir, target, dt) {
  if (dir) {
    let along = vel.x * dir.x + vel.z * dir.z;
    let sx = vel.x - dir.x * along, sz = vel.z - dir.z * along;
    const side = Math.hypot(sx, sz);
    if (side > 0) { const k = Math.max(0, side - TURN * dt) / side; sx *= k; sz *= k; }
    if (along < target) along = Math.min(target, along + (along < 0 ? DECEL : ACCEL) * dt);
    else along = Math.max(target, along - DECEL * dt);
    return { x: dir.x * along + sx, z: dir.z * along + sz };
  }
  const sp = Math.hypot(vel.x, vel.z);
  if (sp === 0) return { x: 0, z: 0 };
  const k = Math.max(0, sp - DECEL * dt) / sp;
  return { x: vel.x * k, z: vel.z * k };
}

export const CAM = {
  FOLLOW_DELAY: 0.5, FOLLOW_RATE: 1.1, FOLLOW_EASE: 0.7, LOOK_HOLD: 1.4,
  ALIGNED: 0.08, RESYNC: 0.9, THETA: 0.35, THETA_ANALOG: 2.2,
  DIST: 3.7, PITCH: 0.28, MIN_PITCH: -0.05, MAX_PITCH: 1.1,
};

export function createPlayer({ col, groundAt, input, camera, audio }) {
  const p = {
    x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, heading: 0, speed: 0,
    onGround: true, stamina: 1, frozen: false, slow: 1, surrender: 1,
    sprinting: false, anim: null, animT: 0, noseDown: false,
    // camera
    camYaw: Math.PI, moveYaw: Math.PI, camPitch: CAM.PITCH, zoom: 1,
    followT: 0, lookHold: 0, camScale: 1, cutCam: null,
  };
  let lastFloor = 0;

  p.place = (x, z, heading = 0, y = null) => {
    p.x = x; p.z = z; p.vx = p.vz = p.vy = 0; p.heading = heading;
    p.y = y ?? groundAt(x, z); lastFloor = p.y; p.onGround = true;
    p.camYaw = p.moveYaw = heading + Math.PI;
    camera.position.set(x + Math.sin(p.camYaw) * CAM.DIST, p.y + 2, z + Math.cos(p.camYaw) * CAM.DIST);
  };
  /** Turn the view to face a direction (e.g. after a cutscene). */
  p.faceCamera = (heading) => { p.camYaw = p.moveYaw = heading + Math.PI; };

  p.update = (dt) => {
    // ---- look
    if (input.look.x || input.look.y) {
      p.camYaw -= input.look.x; p.moveYaw -= input.look.x;
      p.camPitch = Math.max(CAM.MIN_PITCH, Math.min(CAM.MAX_PITCH, p.camPitch + input.look.y));
      p.lookHold = CAM.LOOK_HOLD; p.followT = 0;
    }
    if (input.pressed("camreset")) { p.camYaw = p.moveYaw = p.heading + Math.PI; p.camPitch = CAM.PITCH; p.followT = 0; p.lookHold = 0; }
    if (input.zoom) p.zoom = Math.max(0.6, Math.min(1.8, p.zoom + input.zoom));

    // ---- move
    const ix = input.move.x, iz = input.move.y;
    if (Math.hypot(ix, iz) <= 0.01) p.moveYaw = p.camYaw;
    const fx = -Math.sin(p.moveYaw), fz = -Math.cos(p.moveYaw);
    const rx = -fz, rz = fx;   // right = forward × up
    let mx = fx * iz + rx * ix, mz = fz * iz + rz * ix;
    const mag = Math.min(1, Math.hypot(mx, mz));
    let dir = null;
    const canMove = !p.frozen && !p.lock;
    p.sprinting = false;
    if (canMove && mag > 0.01) {
      dir = { x: mx / Math.hypot(mx, mz), z: mz / Math.hypot(mx, mz) };
      p.heading = Math.atan2(dir.x, dir.z);
      p.anim = null;
    }
    // nose to the ground (sniff held): a slow, careful walk and no running
    const wantsSprint = input.held("sprint") && p.stamina > 0.02 && dir && !p.noseDown;
    if (wantsSprint) p.sprinting = true;
    const top = (p.noseDown ? SPEED.walk * 0.5 : p.sprinting ? SPEED.sprint : mag > 0.75 ? SPEED.trot : SPEED.walk) * p.slow * p.surrender;
    const v = canMove ? stepVelocity({ x: p.vx, z: p.vz }, dir, top * mag, dt) : { x: 0, z: 0 };
    p.vx = v.x; p.vz = v.z;
    if (p.vx || p.vz) {
      const r = col.move(p.x, p.z, p.vx * dt, p.vz * dt, RADIUS, p.y);
      if (r.hitX && p.onGround) p.vx = 0;
      if (r.hitZ && p.onGround) p.vz = 0;
      p.x = r.x; p.z = r.z;
    }
    p.speed = Math.hypot(p.vx, p.vz);

    // stamina
    if (p.sprinting) p.stamina = Math.max(0, p.stamina - dt * 0.16);
    else p.stamina = Math.min(1, p.stamina + dt * (p.speed > 0.5 ? 0.1 : 0.22));

    // ---- jump + floors (kerbs, crates)
    const floor = Math.max(groundAt(p.x, p.z), col.floorAt(p.x, p.z, RADIUS, p.y));
    if (canMove && input.pressed("jump") && p.onGround) {
      p.vy = JUMP_V; p.onGround = false; audio && audio.jump && audio.jump();
    }
    if (p.onGround && floor < p.y - 0.25) p.onGround = false;   // walked off a ledge
    if (!p.onGround) {
      p.vy -= GRAVITY * dt; p.y += p.vy * dt;
      if (p.y <= floor) {
        const impact = -p.vy;
        p.y = floor; p.vy = 0; p.onGround = true;
        if (impact > 3 && audio && audio.land) audio.land(Math.min(1.4, impact / 8));
      }
    } else {
      p.y += (floor - p.y) * Math.min(1, dt * 18);   // ease over kerbs
    }
    lastFloor = floor;
  };

  /** Follow camera; returns nothing, moves `camera`. */
  p.updateCamera = (dt, reduceMotion = false) => {
    if (p.cutCam) return;
    const ix = input.move.x, iz = input.move.y;
    const theta = Math.abs(Math.atan2(ix, iz));
    const gate = input.analog ? CAM.THETA_ANALOG : CAM.THETA;
    if (p.lookHold > 0) p.lookHold -= dt;
    else if (!p.frozen && !reduceMotion && p.speed > 0.1 && theta < gate) p.followT += dt;
    else p.followT = 0;
    if (p.followT > CAM.FOLLOW_DELAY) {
      const delta = wrap(p.heading + Math.PI - p.camYaw);
      const ramp = Math.min(1, (p.followT - CAM.FOLLOW_DELAY) / CAM.FOLLOW_EASE);
      p.camYaw += delta * Math.min(1, CAM.FOLLOW_RATE * ramp * dt);
      if (Math.abs(delta) < CAM.ALIGNED && theta < gate) p.moveYaw += wrap(p.camYaw - p.moveYaw) * Math.min(1, CAM.RESYNC * dt);
    }
    const dist = CAM.DIST * p.zoom;
    const horiz = dist * Math.cos(p.camPitch);
    const cx = p.x + Math.sin(p.camYaw) * horiz, cz = p.z + Math.cos(p.camYaw) * horiz;
    // pull in when a wall is between the dog and the camera (instant in, eased out)
    const t = col.rayBlocked(p.x, p.z, cx, cz, p.y + 1.2, 10);
    const raw = Math.max(0.3, t < 1 ? t - 0.08 : 1);
    if (raw < p.camScale) p.camScale = raw; else p.camScale += (raw - p.camScale) * (1 - Math.pow(0.05, dt));
    const h = horiz * p.camScale;
    const tx = p.x + Math.sin(p.camYaw) * h;
    const ty = p.y + 0.9 + dist * Math.sin(p.camPitch) * p.camScale;
    const tz = p.z + Math.cos(p.camYaw) * h;
    const k = 1 - Math.pow(0.0004, dt);
    camera.position.x += (tx - camera.position.x) * k;
    camera.position.y += (ty - camera.position.y) * k;
    camera.position.z += (tz - camera.position.z) * k;
    camera.lookAt(p.x, p.y + 0.5, p.z);
  };
  return p;
}

// Vehicles: procedural car model (instanced), arcade-sim physics, traffic + police AI
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { N, P, RHW, LANE, CITY, BOUNDS } from './city.js';
import { radialTex } from './tex.js';

export const CAR_L = 4.6, CAR_W = 1.84;

function extrudeProfile(pts, width, bevel) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) { const p = pts[i]; if (p.length === 5) s.absarc(p[0], p[1], p[2], p[3], p[4], true); else s.lineTo(p[0], p[1]); }
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2); // profile x (length) -> +z forward
  return g;
}

function carGeometry() {
  // side profile (x along length, front at +x)
  const body = extrudeProfile([
    [-2.25, 0.36], [-1.82, 0.36], [-1.42, 0.34, 0.41, Math.PI, 0, 0], [1.02, 0.36], [1.42, 0.34, 0.41, Math.PI, 0, 0],
    [2.2, 0.36], [2.3, 0.5], [2.27, 0.74], [1.95, 0.84], [0.95, 0.94], [-1.25, 0.98], [-2.15, 0.94], [-2.3, 0.75], [-2.3, 0.5],
  ], CAR_W, 0.07);
  const roof = extrudeProfile([[0.12, 1.36], [-0.72, 1.38], [-0.74, 1.40], [0.1, 1.38]], CAR_W - 0.3, 0.04);
  const glass = extrudeProfile([[0.98, 0.93], [0.15, 1.37], [-0.75, 1.39], [-1.42, 0.98]], CAR_W - 0.22, 0.05);
  const trim = mergeGeometries([
    new THREE.BoxGeometry(CAR_W + 0.02, 0.16, 0.2).translate(0, 0.42, 2.27),
    new THREE.BoxGeometry(CAR_W + 0.02, 0.16, 0.2).translate(0, 0.42, -2.27),
    new THREE.BoxGeometry(0.06, 0.1, 2.9).translate(CAR_W / 2 + 0.01, 0.45, 0.0),
    new THREE.BoxGeometry(0.06, 0.1, 2.9).translate(-CAR_W / 2 - 0.01, 0.45, 0.0),
    new THREE.BoxGeometry(0.22, 0.1, 0.12).translate(CAR_W / 2 + 0.08, 1.0, 0.85),
    new THREE.BoxGeometry(0.22, 0.1, 0.12).translate(-CAR_W / 2 - 0.08, 1.0, 0.85),
    new THREE.BoxGeometry(0.9, 0.12, 0.05).translate(0, 0.62, 2.31), // grille
  ].map(g => { g.deleteAttribute('uv'); return g; }));
  const head = mergeGeometries([new THREE.BoxGeometry(0.42, 0.11, 0.06).translate(0.6, 0.72, 2.27), new THREE.BoxGeometry(0.42, 0.11, 0.06).translate(-0.6, 0.72, 2.27)]);
  const tail = mergeGeometries([new THREE.BoxGeometry(0.42, 0.1, 0.06).translate(0.62, 0.8, -2.29), new THREE.BoxGeometry(0.42, 0.1, 0.06).translate(-0.62, 0.8, -2.29)]);
  for (const g of [body, roof, glass, head, tail]) { if (g.attributes.uv) g.deleteAttribute('uv'); }
  const bodyAll = mergeGeometries([body, roof]);
  const merged = mergeGeometries([bodyAll, glass, trim, head, tail].map(g => g.index ? g.toNonIndexed() : g), true);
  merged.computeBoundingSphere();
  return merged;
}
function wheelGeometry() {
  const tire = new THREE.CylinderGeometry(0.34, 0.34, 0.23, 20, 1).rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(0.22, 0.22, 0.235, 12, 1).rotateZ(Math.PI / 2);
  for (const g of [tire, rim]) g.deleteAttribute('uv');
  return mergeGeometries([tire.toNonIndexed(), rim.toNonIndexed()], true);
}

const PALETTE = [0x1b1d22, 0xd8d8d6, 0x6d7276, 0x7a0f12, 0x1d2f55, 0x9fa3a6, 0x2c3a2c, 0xb7a58a, 0x0e0e10, 0x3d4650, 0x5b1a1a, 0xe2e0d8];

export class CarRenderer {
  constructor(scene, max) {
    this.max = max;
    const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.55, roughness: 0.32, clearcoat: 1.0, clearcoatRoughness: 0.06 });
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0d10, metalness: 0.1, roughness: 0.04, clearcoat: 1 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 });
    this.headMat = new THREE.MeshStandardMaterial({ color: 0xeeeeee, emissive: 0xfff4e0, emissiveIntensity: 0.4, roughness: 0.1 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a10, emissiveIntensity: 0.6, roughness: 0.2 });
    // glass/trim/lights should not be tinted by instanceColor -> we keep their base colors dark/neutral; tint is acceptable
    this.body = new THREE.InstancedMesh(carGeometry(), [paint, glass, trim, this.headMat, this.tailMat], max);
    this.body.castShadow = true; this.body.receiveShadow = true;
    const tireM = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 });
    const rimM = new THREE.MeshStandardMaterial({ color: 0xb0b4b8, metalness: 1, roughness: 0.3 });
    this.wheels = new THREE.InstancedMesh(wheelGeometry(), [tireM, rimM], max * 4);
    this.wheels.castShadow = true;
    // police light bar
    this.barMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffffff, emissiveIntensity: 3 });
    this.bar = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.12, 0.28).translate(0, 1.47, -0.3), this.barMat, 12);
    this.bar.count = 0;
    // contact shadow (fake AO)
    const blob = new THREE.MeshBasicMaterial({ map: radialTex(0.35, 1.0, [0, 0, 0]), transparent: true, depthWrite: false, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -6 });
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(CAR_W * 1.5, CAR_L * 1.25).rotateX(-Math.PI / 2), blob, max);
    for (const o of [this.body, this.wheels, this.bar, this.blob]) { o.frustumCulled = false; o.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(o); }
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3(1, 1, 1);
    this.col = new THREE.Color();
  }
  update(cars, time) {
    const { m, q, e, v, s } = this; let bars = 0;
    if (cars.length > this.max) cars = cars.slice(0, this.max);
    cars.forEach((c, i) => {
      e.set(c.pitch, c.h, c.roll, 'YXZ'); q.setFromEuler(e); v.set(c.x, c.y, c.z); m.compose(v, q, s);
      this.body.setMatrixAt(i, m);
      this.body.setColorAt(i, this.col.setHex(c.color));
      // wheels
      const sh = Math.sin(c.h), ch = Math.cos(c.h);
      for (let w = 0; w < 4; w++) {
        const lx = w % 2 ? -0.8 : 0.8, lz = w < 2 ? 1.42 : -1.42;
        const steer = w < 2 ? c.steerVis : 0;
        e.set(c.spin, c.h + steer, 0, 'YXZ'); q.setFromEuler(e);
        v.set(c.x + lx * ch + lz * sh, c.y + 0.34, c.z - lx * sh + lz * ch); m.compose(v, q, s);
        this.wheels.setMatrixAt(i * 4 + w, m);
      }
      m.makeRotationY(c.h).setPosition(c.x, 0.03 + (c.y > 0.1 ? 0.15 : 0), c.z); this.blob.setMatrixAt(i, m);
      if (c.police && bars < 12) {
        e.set(c.pitch, c.h, c.roll, 'YXZ'); q.setFromEuler(e); v.set(c.x, c.y, c.z); m.compose(v, q, s);
        this.bar.setMatrixAt(bars, m);
        const ph = Math.floor(time * 6) % 2; this.bar.setColorAt(bars, this.col.setRGB(ph ? 1 : 0.05, 0.05, ph ? 0.05 : 1));
        bars++;
      }
    });
    this.body.count = cars.length; this.wheels.count = cars.length * 4; this.blob.count = cars.length; this.bar.count = bars;
    for (const o of [this.body, this.wheels, this.blob, this.bar]) o.instanceMatrix.needsUpdate = true;
    if (this.bar.instanceColor) this.bar.instanceColor.needsUpdate = true;
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
  }
}

let ID = 0;
export function makeCar(x, z, h, opts = {}) {
  return {
    id: ID++, x, y: 0, z, h, vx: 0, vz: 0, yawV: 0, spin: 0, steer: 0, steerVis: 0, pitch: 0, roll: 0,
    color: opts.color ?? PALETTE[Math.floor(Math.random() * PALETTE.length)], police: !!opts.police, parked: !!opts.parked,
    ai: opts.ai || null, inp: { thr: 0, brk: 0, steer: 0, hb: 0 }, topSpeed: opts.topSpeed || 48, accel: opts.accel || 9.5,
    stuck: 0, reverseT: 0, lastHit: 0, driver: !opts.parked,
  };
}

// ---------- physics ----------
export function stepCar(c, dt, world) {
  const fx = Math.sin(c.h), fz = Math.cos(c.h); // forward
  const rx = Math.cos(c.h), rz = -Math.sin(c.h); // right
  let vf = c.vx * fx + c.vz * fz, vl = c.vx * rx + c.vz * rz;
  const I = c.inp;
  // engine / brakes
  const speed = Math.abs(vf);
  if (I.thr > 0) {
    if (vf < -0.5) vf += 16 * I.thr * dt; // braking from reverse
    else vf += c.accel * I.thr * Math.max(0.15, 1 - vf / c.topSpeed) * dt;
  }
  if (I.brk > 0) {
    if (vf > 0.5) vf -= 17 * I.brk * dt;
    else vf -= 7 * I.brk * Math.max(0, 1 + vf / 12) * dt; // reverse
  }
  if (I.hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 6 * dt);
  // rolling resistance + aero drag
  vf -= Math.sign(vf) * Math.min(Math.abs(vf), (0.35 + (c.parked && !c.driver ? 6 : 0)) * dt) + vf * Math.abs(vf) * 0.0011 * dt * 6;
  // steering
  const maxSteer = 0.62 / (1 + speed / 16);
  c.steer += (I.steer * maxSteer - c.steer) * Math.min(1, dt * 8);
  c.steerVis = c.steer;
  const grip = I.hb ? 1.6 : (Math.abs(vl) > 6 ? 4.5 : 9);
  let yawRate = vf * Math.tan(c.steer) / 2.75;
  if (I.hb) yawRate *= 1.45;
  // lateral slip reduces steering authority a bit
  c.yawV += (yawRate - c.yawV) * Math.min(1, dt * (I.hb ? 4 : 10));
  c.h += c.yawV * dt;
  vl *= Math.exp(-grip * dt);
  // recompute in new heading frame (momentum preserved => drift)
  const nfx = Math.sin(c.h), nfz = Math.cos(c.h), nrx = Math.cos(c.h), nrz = -Math.sin(c.h);
  const wvx = fx * vf + rx * vl, wvz = fz * vf + rz * vl;
  const vf2 = wvx * nfx + wvz * nfz; let vl2 = wvx * nrx + wvz * nrz;
  // blend: tires pull velocity toward heading
  const pull = Math.min(1, dt * grip * 0.9);
  const vfN = vf2 + (Math.abs(vl2) * pull * 0.3) * Math.sign(vf2 || 1) * 0; vl2 *= (1 - pull * 0.5);
  c.vx = nfx * vfN + nrx * vl2; c.vz = nfz * vfN + nrz * vl2;
  c.slip = Math.abs(vl2);
  c.x += c.vx * dt; c.z += c.vz * dt;
  c.spin += vfN * dt / 0.34;
  c.speed = vfN;
  // body roll/pitch (visual)
  const accF = (vfN - (c.prevVf || 0)) / Math.max(dt, 1e-3); c.prevVf = vfN;
  c.pitch += ((-accF * 0.004) - c.pitch) * Math.min(1, dt * 6);
  c.roll += ((c.yawV * vfN * 0.0035) - c.roll) * Math.min(1, dt * 6);
  c.pitch = Math.max(-0.05, Math.min(0.05, c.pitch)); c.roll = Math.max(-0.06, Math.min(0.06, c.roll));
  // ground height: curbs
  c.y += (world.groundY(c.x, c.z) - c.y) * Math.min(1, dt * 12);
  // static collisions (3 circles along the body)
  let hit = 0;
  for (const off of [-1.45, 0, 1.45]) {
    const px = c.x + nfx * off, pz = c.z + nfz * off, r = 0.98;
    const res = world.collideCircle(px, pz, r);
    if (res) {
      c.x += res.nx * res.d; c.z += res.nz * res.d;
      const vn = c.vx * res.nx + c.vz * res.nz;
      if (vn < 0) { c.vx -= 1.3 * vn * res.nx; c.vz -= 1.3 * vn * res.nz; c.vx *= 0.8; c.vz *= 0.8; hit = Math.max(hit, -vn); c.yawV += off * vn * 0.08 * Math.sign(res.nx * nfz - res.nz * nfx); }
    }
  }
  // world bounds
  c.x = Math.max(BOUNDS.x0 + 6, Math.min(BOUNDS.x1 - 6, c.x)); c.z = Math.max(BOUNDS.z0 + 6, Math.min(BOUNDS.z1 - 6, c.z));
  return hit;
}

// car-car collisions (circle triples), returns list of impacts
export function collideCars(cars, onImpact) {
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      const dx = b.x - a.x, dz = b.z - a.z; if (dx * dx + dz * dz > 30) continue;
      const af = [Math.sin(a.h), Math.cos(a.h)], bf = [Math.sin(b.h), Math.cos(b.h)];
      let best = null;
      for (const oa of [-1.45, 0, 1.45]) for (const ob of [-1.45, 0, 1.45]) {
        const ax = a.x + af[0] * oa, az = a.z + af[1] * oa, bx = b.x + bf[0] * ob, bz = b.z + bf[1] * ob;
        const ddx = bx - ax, ddz = bz - az, d2 = ddx * ddx + ddz * ddz;
        if (d2 < 1.9 * 1.9 && (!best || d2 < best.d2)) best = { d2, ddx, ddz, oa, ob };
      }
      if (!best) continue;
      const d = Math.sqrt(best.d2) || 0.01, nx = best.ddx / d, nz = best.ddz / d, pen = 1.9 - d;
      const ma = a.parked && !a.driver ? 1.3 : 1, mb = b.parked && !b.driver ? 1.3 : 1, tot = ma + mb;
      a.x -= nx * pen * mb / tot; a.z -= nz * pen * mb / tot; b.x += nx * pen * ma / tot; b.z += nz * pen * ma / tot;
      const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rv < 0) {
        const jimp = -(1.3) * rv / tot;
        a.vx -= jimp * mb * nx; a.vz -= jimp * mb * nz; b.vx += jimp * ma * nx; b.vz += jimp * ma * nz;
        a.yawV += best.oa * rv * 0.05; b.yawV -= best.ob * rv * 0.05;
        if (-rv > 2) onImpact(a, b, -rv);
      }
    }
  }
}

// ---------- AI (traffic + police) on the grid road network ----------
const nodePos = (i, j) => [i * P, j * P];
export function newTrafficAI(rand) {
  const i = Math.floor(rand() * (N + 1)), j = Math.floor(rand() * (N + 1));
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => i + a >= 0 && i + a <= N && j + b >= 0 && j + b <= N);
  const d = dirs[Math.floor(rand() * dirs.length)];
  return { from: [i, j], to: [i + d[0], j + d[1]], cruise: 10 + rand() * 4, honk: 0 };
}
export function placeOnLane(c) {
  const a = c.ai, [x0, z0] = nodePos(...a.from), [x1, z1] = nodePos(...a.to);
  const dx = Math.sign(x1 - x0), dz = Math.sign(z1 - z0), t = 14 + Math.random() * 40;
  c.x = x0 + dx * t - dz * LANE; c.z = z0 + dz * t + dx * LANE; c.h = Math.atan2(dx, dz);
  c.vx = dx * 8; c.vz = dz * 8;
}
function laneInfo(a) {
  const [x0, z0] = nodePos(...a.from), [x1, z1] = nodePos(...a.to);
  const dx = Math.sign(x1 - x0), dz = Math.sign(z1 - z0);
  // right-hand traffic: right of direction (dx,dz) is (dz,-dx)
  return { x0: x0 - dz * LANE, z0: z0 + dx * LANE, dx, dz, len: P };
}
function pickNext(a, rand, target) {
  const [i, j] = a.to; const back = [a.from[0] - i, a.from[1] - j];
  let opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([p, q]) => i + p >= 0 && i + p <= N && j + q >= 0 && j + q <= N && !(p === back[0] && q === back[1]));
  if (!opts.length) opts = [back];
  let d;
  if (target) { // police: greedy toward target
    opts.sort((u, v) => Math.hypot((i + u[0]) * P - target.x, (j + u[1]) * P - target.z) - Math.hypot((i + v[0]) * P - target.x, (j + v[1]) * P - target.z));
    d = rand() < 0.85 ? opts[0] : opts[Math.floor(rand() * opts.length)];
  } else {
    const straight = opts.find(([p, q]) => p === -back[0] && q === -back[1]);
    d = straight && rand() < 0.55 ? straight : opts[Math.floor(rand() * opts.length)];
  }
  a.from = a.to; a.to = [i + d[0], j + d[1]];
}

export function driveAI(c, dt, game, rand) {
  const a = c.ai; const I = c.inp;
  const target = c.police ? game.playerPos() : null;
  let L = laneInfo(a);
  let prog = (c.x - L.x0) * L.dx + (c.z - L.z0) * L.dz;
  if (prog > L.len - RHW - 3) { pickNext(a, rand, target); L = laneInfo(a); prog = (c.x - L.x0) * L.dx + (c.z - L.z0) * L.dz; }
  const look = 7 + Math.abs(c.speed || 0) * 0.5;
  let tx = L.x0 + L.dx * (prog + look), tz = L.z0 + L.dz * (prog + look);
  let desired = a.cruise;
  if (c.police) {
    desired = 26;
    const p = game.playerPos(); const dpx = p.x - c.x, dpz = p.z - c.z, dist = Math.hypot(dpx, dpz);
    if (dist < 35) { tx = p.x + (p.vx || 0) * 0.5; tz = p.z + (p.vz || 0) * 0.5; desired = Math.min(26, dist * 0.9 + 3); }
  }
  // steering via pure pursuit
  const ang = Math.atan2(tx - c.x, tz - c.z); let da = ang - c.h; da = Math.atan2(Math.sin(da), Math.cos(da));
  const reversing = c.reverseT > 0;
  I.steer = Math.max(-1, Math.min(1, da * 2.2)) * (reversing ? -1 : 1);
  desired *= Math.abs(da) > 0.35 ? 0.55 : 1;
  // obstacle avoidance (cars, player, peds ahead)
  if (!c.police || Math.hypot(game.playerPos().x - c.x, game.playerPos().z - c.z) > 12) {
    const fx = Math.sin(c.h), fz = Math.cos(c.h);
    let block = 1e9;
    const check = (ox, oz, wid) => {
      const dx = ox - c.x, dz = oz - c.z, f = dx * fx + dz * fz, l = Math.abs(dx * fz - dz * fx);
      if (f > 0 && f < 22 && l < wid) block = Math.min(block, f);
    };
    for (const o of game.cars) if (o !== c) check(o.x, o.z, 2.3);
    for (const p of game.peds.list) if (!p.down) check(p.x, p.z, 1.6);
    if (!game.player.car) check(game.player.x, game.player.z, 1.8);
    if (block < 1e9) {
      desired = Math.min(desired, Math.max(0, (block - 6.5) * 0.9));
      if (block < 9 && game.player.car && Math.hypot(game.player.car.x - c.x, game.player.car.z - c.z) < 10) a.honk = 1;
    }
  }
  const v = c.speed || 0;
  if (reversing) { c.reverseT -= dt; I.thr = 0; I.brk = 0.7; I.hb = 0; return; }
  // unstick
  if (desired > 3 && Math.abs(v) < 0.6) { c.stuck += dt; if (c.stuck > (c.police ? 1.2 : 3)) { c.reverseT = 1.2; c.stuck = 0; } } else c.stuck = Math.max(0, c.stuck - dt);
  if (v < desired - 0.5) { I.thr = Math.min(1, (desired - v) * 0.35 + 0.2); I.brk = 0; }
  else if (v > desired + 1) { I.thr = 0; I.brk = Math.min(1, (v - desired) * 0.25); }
  else { I.thr = 0.1; I.brk = 0; }
  I.hb = 0;
}

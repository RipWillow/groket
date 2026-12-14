// Pedestrians + player character rig (instanced capsule humans, non-graphic reactions)
import * as THREE from 'three';
import { rng } from './tex.js';

const SKIN = [0xc68a64, 0x8d5a3b, 0xe0b49a, 0x5a3a26, 0xb57d55, 0xf1c9ae];
const TOPS = [0x2b3a55, 0x7a1e1e, 0xd9d4c8, 0x2f4f3a, 0x3a3a3a, 0x9a7b4f, 0x5b6f86, 0x1c1c1c, 0x8a8f96, 0x6b2f4a];
const PANTS = [0x1f2633, 0x2b2b2b, 0x4a4235, 0x3b4a5c, 0x6b6257, 0x161616];

export class Humans {
  constructor(scene, max) {
    this.max = max;
    const mk = (geo, color, rough = 0.85, mul = 1) => { const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: rough }), max * mul); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); return m; };
    this.torso = mk(new THREE.CapsuleGeometry(0.16, 0.36, 4, 10).scale(1.15, 1, 0.72));
    this.head = mk(new THREE.SphereGeometry(0.105, 14, 10).scale(0.9, 1.08, 1.0));
    this.hair = mk(new THREE.SphereGeometry(0.11, 12, 8, 0, Math.PI * 2, 0, 1.4).scale(0.92, 1.0, 1.03));
    this.leg = mk(new THREE.CapsuleGeometry(0.075, 0.74, 4, 8).translate(0, -0.44, 0), 0, 0.85, 2);
    this.arm = mk(new THREE.CapsuleGeometry(0.052, 0.56, 4, 8).translate(0, -0.33, 0), 0, 0.85, 2);
    this.parts = [this.torso, this.head, this.hair, this.leg, this.arm];
    this.m = new THREE.Matrix4(); this.root = new THREE.Matrix4(); this.loc = new THREE.Matrix4();
    this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.v = new THREE.Vector3(); this.one = new THREE.Vector3(1, 1, 1); this.c = new THREE.Color();
  }
  static look(r) { return { skin: SKIN[Math.floor(r() * SKIN.length)], top: TOPS[Math.floor(r() * TOPS.length)], pants: PANTS[Math.floor(r() * PANTS.length)], hair: [0x1a1410, 0x3b2a1e, 0x6b4a2b, 0x9a8a70, 0x0c0c0c][Math.floor(r() * 5)], h: 0.92 + r() * 0.14 }; }
  update(list) {
    const { m, root, loc, q, e, v, one } = this; let k = 0, kl = 0;
    for (const p of list) {
      if (p.hidden) continue; if (k >= this.max) break;
      const s = p.look.h;
      e.set(p.fall || 0, p.h, 0, 'YXZ'); q.setFromEuler(e); v.set(p.x, p.y || 0, p.z); root.compose(v, q, this.sc || (this.sc = new THREE.Vector3())); root.compose(v, q, this.sc.set(s, s, s));
      const sw = Math.sin(p.phase) * p.swing;
      const put = (mesh, idx, lm, col) => { m.multiplyMatrices(root, lm); mesh.setMatrixAt(idx, m); mesh.setColorAt(idx, this.c.setHex(col)); };
      loc.makeTranslation(0, 1.2, 0); put(this.torso, k, loc, p.look.top);
      loc.makeTranslation(0, 1.6, 0.01); put(this.head, k, loc, p.look.skin);
      loc.makeTranslation(0, 1.625, -0.005); put(this.hair, k, loc, p.look.hair);
      for (let side = -1; side <= 1; side += 2) {
        e.set(sw * side, 0, 0); q.setFromEuler(e); loc.compose(v.set(0.095 * side, 0.92, 0), q, one); put(this.leg, kl, loc, p.look.pants);
        e.set(-sw * side * 0.8 + (p.armUp || 0), 0, side * 0.08); q.setFromEuler(e); loc.compose(v.set(0.235 * side, 1.43, 0), q, one); put(this.arm, kl, loc, p.look.top);
        kl++;
      }
      k++;
    }
    for (const mesh of [this.torso, this.head, this.hair]) { mesh.count = k; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
    for (const mesh of [this.leg, this.arm]) { mesh.count = kl; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
  }
}

// Sidewalk walkers
export class Peds {
  constructor(loops, count, seed) {
    const r = rng(seed); this.r = r; this.loops = loops; this.list = [];
    for (let i = 0; i < count; i++) {
      const L = loops[Math.floor(r() * loops.length)];
      const per = 2 * ((L.x1 - L.x0) + (L.z1 - L.z0));
      const p = { loop: L, s: r() * per, dir: r() < 0.5 ? 1 : -1, x: 0, z: 0, y: 0.15, h: 0, phase: r() * 6, swing: 0.4, speed: 1.2 + r() * 0.5, state: 'walk', t: 0, fall: 0, look: Humans.look(r), lane: (r() - 0.5) * 1.6 };
      this.place(p); this.list.push(p);
    }
  }
  loopPos(L, s, lane) {
    const w = L.x1 - L.x0, d = L.z1 - L.z0, per = 2 * (w + d); s = ((s % per) + per) % per;
    if (s < w) return [L.x0 + s, L.z0 - lane]; s -= w;
    if (s < d) return [L.x1 + lane, L.z0 + s]; s -= d;
    if (s < w) return [L.x1 - s, L.z1 + lane]; s -= w;
    return [L.x0 - lane, L.z1 - s];
  }
  place(p) { const [x, z] = this.loopPos(p.loop, p.s, p.lane); p.x = x; p.z = z; }
  nearestS(p) { // re-project onto loop
    const L = p.loop, w = L.x1 - L.x0, d = L.z1 - L.z0;
    const x = Math.max(L.x0, Math.min(L.x1, p.x)), z = Math.max(L.z0, Math.min(L.z1, p.z));
    const dl = [Math.abs(z - L.z0), Math.abs(x - L.x1), Math.abs(z - L.z1), Math.abs(x - L.x0)];
    const k = dl.indexOf(Math.min(...dl));
    return k === 0 ? x - L.x0 : k === 1 ? w + z - L.z0 : k === 2 ? w + d + (L.x1 - x) : 2 * w + d + (L.z1 - z);
  }
  update(dt, game) {
    for (const p of this.list) {
      p.t -= dt;
      // threat: fast player car nearby, or a car on the sidewalk
      const pc = game.player.car;
      if (p.state !== 'down' && pc) {
        const dx = p.x - pc.x, dz = p.z - pc.z, d = Math.hypot(dx, dz), sp = Math.hypot(pc.vx, pc.vz);
        if (d < 1.7 && sp > 3) { // struck: knocked over (no gore)
          p.state = 'down'; p.t = 4 + this.r() * 2; p.kx = (dx / (d || 1)) * sp * 0.5 + pc.vx * 0.3; p.kz = (dz / (d || 1)) * sp * 0.5 + pc.vz * 0.3; p.h = Math.atan2(-dx, -dz);
          game.onPedHit(p, sp);
        } else if (d < 14 && sp > 6 && p.state !== 'flee') {
          // flee perpendicular to the car's motion, away from it
          const vx = pc.vx / sp, vz = pc.vz / sp, side = Math.sign(dx * vz - dz * vx) || 1;
          p.state = 'flee'; p.t = 3 + this.r() * 2; p.fx = vz * side * 0.8 + (dx / d) * 0.6; p.fz = -vx * side * 0.8 + (dz / d) * 0.6;
          const l = Math.hypot(p.fx, p.fz); p.fx /= l; p.fz /= l; p.scream = true;
        }
      }
      if (p.state === 'walk') {
        p.s += p.dir * p.speed * dt; const [x, z] = this.loopPos(p.loop, p.s, p.lane);
        const dx = x - p.x, dz = z - p.z; if (dx * dx + dz * dz > 1e-6) p.h = Math.atan2(dx, dz);
        p.x = x; p.z = z; p.phase += dt * p.speed * 4.2; p.swing = 0.38; p.fall = 0; p.armUp = 0;
      } else if (p.state === 'flee') {
        const sp = 5.5; p.x += p.fx * sp * dt; p.z += p.fz * sp * dt; p.h = Math.atan2(p.fx, p.fz);
        p.phase += dt * 10; p.swing = 0.85; p.armUp = 0.3;
        if (p.t <= 0) { p.state = 'return'; }
      } else if (p.state === 'down') {
        p.x += p.kx * dt; p.z += p.kz * dt; p.kx *= Math.exp(-4 * dt); p.kz *= Math.exp(-4 * dt);
        p.fall = Math.min(Math.PI / 2, p.fall + dt * 7); p.swing = 0;
        if (p.t <= 0) { p.state = 'getup'; p.t = 1; }
      } else if (p.state === 'getup') {
        p.fall = Math.max(0, p.fall - dt * 2.2); if (p.fall <= 0) p.state = 'return';
      } else if (p.state === 'return') {
        const s = this.nearestS(p); const [x, z] = this.loopPos(p.loop, s, p.lane); const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.3) { p.s = s; p.state = 'walk'; } else { p.x += dx / d * 1.8 * dt; p.z += dz / d * 1.8 * dt; p.h = Math.atan2(dx, dz); p.phase += dt * 7; p.swing = 0.5; }
      }
      // keep out of buildings
      const res = game.world.collideCircle(p.x, p.z, 0.3); if (res) { p.x += res.nx * res.d; p.z += res.nz * res.d; }
      p.y = game.world.groundY(p.x, p.z);
    }
  }
}

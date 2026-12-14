// City generation: roads, sidewalks, buildings, parks, trees, lamps, colliders
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './tex.js';

export const N = 6, P = 72, RHW = 6, SW = 4; // blocks, pitch, road half width, sidewalk width
export const CITY = N * P; // 432
export const LANE = 1.9;
export const BOUNDS = { x0: -40, x1: 700, z0: -40, z1: 472 };
export const FIELD = { x0: CITY + RHW, z0: -40, x1: 700, z1: 472 };
export const PARKS = [[1, 3], [4, 1], [2, 0]];
export const isPark = (i, j) => PARKS.some(p => p[0] === i && p[1] === j);

// --- simple geometry accumulators ---
class Acc {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = []; }
  quad(a, b, c, d, nrm, uva, uvb, uvc, uvd, col) {
    const o = this.p.length / 3;
    for (const [v, t] of [[a, uva], [b, uvb], [c, uvc], [d, uvd]]) { this.p.push(v[0], v[1], v[2]); this.n.push(nrm[0], nrm[1], nrm[2]); this.uv.push(t[0], t[1]); if (col) this.c.push(col[0], col[1], col[2]); }
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.idx); g.computeBoundingSphere(); return g;
  }
}
// box walls with facade uv (u: meters/su, v: meters/sv) and optional top
function boxWalls(acc, x0, z0, x1, z1, y0, y1, su, sv, uo = 0, vo = 0, col) {
  const V = (y) => (y - y0) / sv + vo;
  // south (z0) face normal -z
  acc.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [uo, V(y0)], [uo + (x1 - x0) / su, V(y0)], [uo + (x1 - x0) / su, V(y1)], [uo, V(y1)], col);
  acc.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [uo, V(y0)], [uo + (x1 - x0) / su, V(y0)], [uo + (x1 - x0) / su, V(y1)], [uo, V(y1)], col);
  acc.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [uo, V(y0)], [uo + (z1 - z0) / su, V(y0)], [uo + (z1 - z0) / su, V(y1)], [uo, V(y1)], col);
  acc.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [uo, V(y0)], [uo + (z1 - z0) / su, V(y0)], [uo + (z1 - z0) / su, V(y1)], [uo, V(y1)], col);
}
function boxTop(acc, x0, z0, x1, z1, y, s, col) {
  acc.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], [x0 / s, z1 / s], [x1 / s, z1 / s], [x1 / s, z0 / s], [x0 / s, z0 / s], col);
}

export function buildCity(scene, renderer) {
  const R = T.rng(1337);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const setA = (s) => { for (const k in s) if (s[k]) s[k].anisotropy = aniso; return s; };
  const colliders = []; // {x0,z0,x1,z1,h}
  const circles = []; // {x,z,r}
  const out = { colliders, circles, windowMats: [], lampMats: [], poolMats: [], grassRects: [], trees: [], walkLoops: [], parking: [] };

  // ---------- ground ----------
  const gs = setA(T.groundSet());
  
  const groundMat = new THREE.MeshStandardMaterial({ map: gs.map, normalMap: gs.normalMap, roughnessMap: gs.roughnessMap, normalScale: new THREE.Vector2(0.8, 0.8) });
  { // ground frame around the paved city (no overlap with asphalt => no z-fighting)
    const acc = new Acc(), E = 2400, a = -RHW, b = CITY + RHW, y = -0.01, s = 8;
    boxTop(acc, -E, -E, E, a, y, s); boxTop(acc, -E, b, E, E, y, s); boxTop(acc, -E, a, a, b, y, s); boxTop(acc, b, a, E, b, y, s);
    const ground = new THREE.Mesh(acc.geo(), groundMat); ground.receiveShadow = true; scene.add(ground);
  }
  out.groundMat = groundMat;

  // ---------- asphalt ----------
  const as = setA(T.asphaltSet());
  const asphaltMat = new THREE.MeshStandardMaterial({ map: as.map, normalMap: as.normalMap, roughnessMap: as.roughnessMap, normalScale: new THREE.Vector2(0.6, 0.6) });
  {
    const acc = new Acc(); const x0 = -RHW, x1 = CITY + RHW, s = 6;
    boxTop(acc, x0, x0, x1, x1, 0, s);
    const m = new THREE.Mesh(acc.geo(), asphaltMat); m.receiveShadow = true; scene.add(m);
  }

  // ---------- markings ----------
  {
    const acc = new Acc(); const y = 0.012;
    const W = [0.85, 0.85, 0.82], Y = [0.75, 0.55, 0.08];
    const strip = (x0, z0, x1, z1, col) => boxTop(acc, x0, z0, x1, z1, y, 1, col);
    for (let k = 0; k <= N; k++) for (let s = 0; s < N; s++) {
      const a = s * P + RHW + 3, b = (s + 1) * P - RHW - 3, c = k * P;
      // dashed center (yellow) double
      for (let t = a; t < b; t += 9) { const e = Math.min(b, t + 3.5); strip(c - 0.18, t, c - 0.06, e, Y); strip(c + 0.06, t, c + 0.18, e, Y); strip(t, c - 0.18, e, c - 0.06, Y); strip(t, c + 0.06, e, c + 0.18, Y); }
      // parking lane edge (white, solid)
      for (const o of [-3.75, 3.75]) { strip(c + o - 0.07, a, c + o + 0.07, b, W); strip(a, c + o - 0.07, b, c + o + 0.07, W); }
      // crosswalks near both ends
      for (const e of [a - 2.5, b + 2.5]) {
        for (let q = -RHW + 0.6; q < RHW - 0.5; q += 1.1) { strip(c + q, e - 1.4, c + q + 0.55, e + 1.4, W); strip(e - 1.4, c + q, e + 1.4, c + q + 0.55, W); }
        // stop bars
      }
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const m = new THREE.Mesh(acc.geo(), mat); m.receiveShadow = true; scene.add(m);
  }

  // ---------- sidewalks / park bases ----------
  const cs = setA(T.concreteSet());
  const concreteMat = new THREE.MeshStandardMaterial({ map: cs.map, normalMap: cs.normalMap, roughnessMap: cs.roughnessMap });
  const parkGroundMat = groundMat.clone(); parkGroundMat.map = gs.map.clone(); parkGroundMat.map.repeat.set(1 / 8, 1 / 8); parkGroundMat.map.needsUpdate = true;
  parkGroundMat.normalMap = gs.normalMap.clone(); parkGroundMat.normalMap.repeat.set(1 / 8, 1 / 8); parkGroundMat.normalMap.needsUpdate = true;
  parkGroundMat.roughnessMap = null; parkGroundMat.roughness = 0.95;
  const SH = 0.15;
  {
    const acc = new Acc(), pacc = new Acc();
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const x0 = i * P + RHW, z0 = j * P + RHW, x1 = (i + 1) * P - RHW, z1 = (j + 1) * P - RHW;
      boxWalls(acc, x0, z0, x1, z1, 0, SH, 4, 4);
      if (isPark(i, j)) {
        const ix0 = x0 + SW, iz0 = z0 + SW, ix1 = x1 - SW, iz1 = z1 - SW;
        boxTop(acc, x0, z0, x1, iz0, SH, 4); boxTop(acc, x0, iz1, x1, z1, SH, 4);
        boxTop(acc, x0, iz0, ix0, iz1, SH, 4); boxTop(acc, ix1, iz0, x1, iz1, SH, 4);
        boxTop(pacc, ix0, iz0, ix1, iz1, SH, 1);
        out.grassRects.push({ x0: ix0, z0: iz0, x1: ix1, z1: iz1, y: SH });
      } else boxTop(acc, x0, z0, x1, z1, SH, 4);
      // pedestrian loop on the middle of the sidewalk
      out.walkLoops.push({ x0: x0 + 1.8, z0: z0 + 1.8, x1: x1 - 1.8, z1: z1 - 1.8 });
    }
    const m = new THREE.Mesh(acc.geo(), concreteMat); m.receiveShadow = true; scene.add(m);
    const pm = new THREE.Mesh(pacc.geo(), parkGroundMat); pm.receiveShadow = true; scene.add(pm);
  }
  // outer verge + field grass areas (ground level)
  out.grassRects.push({ x0: FIELD.x0 + 1, z0: -36, x1: 696, z1: 468, y: 0 });
  out.grassRects.push({ x0: -36, z0: -36, x1: -RHW - 1, z1: CITY + RHW + 8, y: 0 });
  out.grassRects.push({ x0: -RHW - 1, z0: -36, x1: FIELD.x0 + 1, z1: -RHW - 1, y: 0 });
  out.grassRects.push({ x0: -RHW - 1, z0: CITY + RHW + 1, x1: FIELD.x0 + 1, z1: 468, y: 0 });

  // ---------- buildings ----------
  const facades = [];
  for (let st = 0; st < 4; st++) for (let v = 0; v < 2; v++) {
    const f = setA(T.facadeSet(st, 100 + st * 10 + v));
    const mat = new THREE.MeshStandardMaterial({ map: f.map, normalMap: f.normalMap, roughnessMap: f.roughnessMap, metalnessMap: f.roughnessMap, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, metalness: 1, roughness: 1, envMapIntensity: 1.0 });
    mat.normalScale.set(1.2, 1.2);
    facades.push({ mat, acc: new Acc() }); out.windowMats.push(mat);
  }
  const rs = setA(T.roofSet());
  const roofMat = new THREE.MeshStandardMaterial({ map: rs.map, normalMap: rs.normalMap, roughnessMap: rs.roughnessMap });
  const roofAcc = new Acc();
  const SU = 12, SV = 14; // facade texture covers 12m x 14m (4 bays x 4 floors 3.5m)
  const addBuilding = (x0, z0, x1, z1, h, st) => {
    const fi = st * 2 + (R() < 0.5 ? 0 : 1); const f = facades[fi];
    const uo = Math.floor(R() * 4) * 0.25, vo = Math.floor(R() * 4) * 0.25;
    const y0 = SH;
    let tower = null;
    if (h > 38 && R() < 0.6) {
      const ph = 3.5 * (3 + Math.floor(R() * 3)); const ins = 3 + R() * 4;
      boxWalls(f.acc, x0, z0, x1, z1, y0, y0 + ph, SU, SV, uo, vo);
      boxTop(roofAcc, x0, z0, x1, z1, y0 + ph, 8);
      tower = [x0 + ins, z0 + ins, x1 - ins, z1 - ins, y0 + ph];
      const f2 = facades[(fi + 2 * (1 + Math.floor(R() * 3))) % 8];
      boxWalls(f2.acc, tower[0], tower[1], tower[2], tower[3], tower[4], y0 + h, SU, SV, uo, 0);
      x0 = tower[0]; z0 = tower[1]; x1 = tower[2]; z1 = tower[3];
    } else boxWalls(f.acc, x0, z0, x1, z1, y0, y0 + h, SU, SV, uo, vo);
    // parapet
    const top = y0 + h, pw = 0.3;
    boxWalls(roofAcc, x0, z0, x1, z1, top, top + 1.0, 8, 8);
    boxTop(roofAcc, x0, z0, x1, z0 + pw, top + 1, 8); boxTop(roofAcc, x0, z1 - pw, x1, z1, top + 1, 8);
    boxTop(roofAcc, x0, z0, x0 + pw, z1, top + 1, 8); boxTop(roofAcc, x1 - pw, z0, x1, z1, top + 1, 8);
    boxTop(roofAcc, x0, z0, x1, z1, top, 8);
    // rooftop units
    const nu = 1 + Math.floor(R() * 4);
    for (let u = 0; u < nu; u++) {
      const w = 1.5 + R() * 3, d = 1.5 + R() * 3, hx = x0 + 1 + R() * Math.max(0.1, x1 - x0 - w - 2), hz = z0 + 1 + R() * Math.max(0.1, z1 - z0 - d - 2), hh = 1 + R() * 2;
      boxWalls(roofAcc, hx, hz, hx + w, hz + d, top, top + hh, 4, 4); boxTop(roofAcc, hx, hz, hx + w, hz + d, top + hh, 4);
    }
  };
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (isPark(i, j)) continue;
    const x0 = i * P + RHW + SW, z0 = j * P + RHW + SW, x1 = (i + 1) * P - RHW - SW, z1 = (j + 1) * P - RHW - SW;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const center = Math.max(0, 1 - Math.hypot(cx - 216, cz - 252) / 260);
    const split = R(); const lots = [];
    const mx = (x0 + x1) / 2 + (R() - 0.5) * 10, mz = (z0 + z1) / 2 + (R() - 0.5) * 10, g = 1.5;
    if (split < 0.25) lots.push([x0, z0, x1, z1]);
    else if (split < 0.55) { if (R() < 0.5) lots.push([x0, z0, mx - g, z1], [mx + g, z0, x1, z1]); else lots.push([x0, z0, x1, mz - g], [x0, mz + g, x1, z1]); }
    else lots.push([x0, z0, mx - g, mz - g], [mx + g, z0, x1, mz - g], [x0, mz + g, mx - g, z1], [mx + g, mz + g, x1, z1]);
    for (const L of lots) {
      const sb = R() < 0.3 ? 1.5 : 0.3;
      const bx0 = L[0] + sb, bz0 = L[1] + sb, bx1 = L[2] - sb, bz1 = L[3] - sb;
      const floors = Math.round(3 + R() * 5 + center * center * (10 + R() * 18));
      const h = floors * 3.5;
      const st = center > 0.55 ? (R() < 0.6 ? 0 : 2) : (R() < 0.45 ? 1 : R() < 0.5 ? 3 : 2);
      addBuilding(bx0, bz0, bx1, bz1, h, st);
      colliders.push({ x0: bx0, z0: bz0, x1: bx1, z1: bz1, h: h + SH });
    }
  }
  for (const f of facades) { if (!f.acc.p.length) continue; const m = new THREE.Mesh(f.acc.geo(), f.mat); m.castShadow = m.receiveShadow = true; scene.add(m); }
  { const m = new THREE.Mesh(roofAcc.geo(), roofMat); m.castShadow = m.receiveShadow = true; scene.add(m); }

  // ---------- trees ----------
  const bark = setA(T.barkSet());
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 4.2, 7, 1).translate(0, 2.1, 0);
  const canopyParts = [];
  const cr = T.rng(77);
  for (let k = 0; k < 6; k++) {
    const ico = new THREE.IcosahedronGeometry(1.3 + cr() * 0.8, 2);
    const p = ico.attributes.position; const cols = [];
    for (let v = 0; v < p.count; v++) {
      const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
      const d = 1 + (Math.sin(x * 4.1 + z * 2.3) * Math.cos(y * 3.7 + x) * 0.18) + (cr() - 0.5) * 0.12;
      p.setXYZ(v, x * d, y * d * 0.85, z * d);
      const sh = 0.75 + (y > 0 ? 0.25 : 0) + (cr() - 0.5) * 0.15; cols.push(0.10 * sh, 0.17 * sh, 0.05 * sh);
    }
    ico.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    const a = cr() * 6.28, rr = k === 0 ? 0 : 1.1 + cr() * 0.6;
    ico.translate(Math.cos(a) * rr, 4.8 + cr() * 1.6 + (k === 0 ? 0.8 : 0), Math.sin(a) * rr);
    ico.deleteAttribute('uv'); canopyParts.push(ico);
  }
  const canopyGeo = mergeGeometries(canopyParts); canopyGeo.computeVertexNormals();
  { // soften: blend face normals with a spherical normal from the canopy centre (fluffy foliage look)
    const p = canopyGeo.attributes.position, n = canopyGeo.attributes.normal;
    for (let v = 0; v < p.count; v++) {
      let sx = p.getX(v), sy = (p.getY(v) - 5.4) * 1.3, sz = p.getZ(v); const l = Math.hypot(sx, sy, sz) || 1;
      let nx = n.getX(v) * 0.35 + sx / l * 0.65, ny = n.getY(v) * 0.35 + sy / l * 0.65, nz = n.getZ(v) * 0.35 + sz / l * 0.65; const m = Math.hypot(nx, ny, nz) || 1;
      n.setXYZ(v, nx / m, ny / m, nz / m);
    }
  }
  const trees = [];
  const addTree = (x, z, s) => { trees.push([x, z, s, R() * 6.28]); circles.push({ x, z, r: 0.35 * s }); };
  for (const [i, j] of PARKS) {
    const x0 = i * P + RHW + SW + 3, z0 = j * P + RHW + SW + 3, w = P - 2 * (RHW + SW) - 6;
    for (let k = 0; k < 14; k++) addTree(x0 + R() * w, z0 + R() * w, 0.8 + R() * 0.6);
  }
  // field: groves and lone trees, leaving an open meadow in the middle
  for (let k = 0; k < 9; k++) { const gx = 460 + R() * 230, gz = -30 + R() * 490; if (Math.hypot(gx - 580, gz - 216) < 120) continue; for (let q = 0; q < 8; q++) addTree(gx + (R() - 0.5) * 30, gz + (R() - 0.5) * 30, 0.8 + R() * 0.8); }
  // boundary tree lines
  for (let x = -38; x < 700; x += 7 + R() * 4) { addTree(x, -34 + R() * 3, 0.9 + R() * 0.6); addTree(x, 470 - R() * 3, 0.9 + R() * 0.6); }
  for (let z = -30; z < 470; z += 7 + R() * 4) { addTree(-34 + R() * 3, z, 0.9 + R() * 0.6); addTree(697 - R() * 3, z, 0.9 + R() * 0.6); }
  // street trees in sidewalks
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (isPark(i, j) || R() < 0.4) continue;
    const x0 = i * P + RHW + 1.2, z0 = j * P + RHW + 1.2, x1 = (i + 1) * P - RHW - 1.2, z1 = (j + 1) * P - RHW - 1.2;
    for (let t = x0 + 12; t < x1 - 8; t += 16) { addTree(t, z0, 0.75); addTree(t, z1, 0.75); }
  }
  {
    const trunkMat = new THREE.MeshStandardMaterial({ map: bark.map, normalMap: bark.normalMap, roughness: 0.95 });
    const canopyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const it = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length), ic = new THREE.InstancedMesh(canopyGeo, canopyMat, trees.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    trees.forEach(([x, z, s, a], k) => { q.setFromAxisAngle(up, a); sv.set(s, s * (0.9 + (k % 5) * 0.06), s); pv.set(x, x > CITY + 4 || x < -4 || z < -4 || z > CITY + 4 ? 0 : SH, z); m.compose(pv, q, sv); it.setMatrixAt(k, m); ic.setMatrixAt(k, m); });
    for (const o of [it, ic]) { o.castShadow = true; o.receiveShadow = true; scene.add(o); }
    out.canopyMat = canopyMat;
  }
  out.trees = trees;

  // ---------- street lamps ----------
  {
    const lamps = [];
    for (let k = 0; k <= N; k++) for (let s = 0; s < N; s++) for (const t of [0.3, 0.7]) {
      const c = k * P, a = s * P + P * t;
      lamps.push([c - RHW - 0.6, a, 1], [c + RHW + 0.6, a + 12, -1]); // along z roads, arms toward road
      lamps.push([a, c - RHW - 0.6, 2], [a + 12, c + RHW + 0.6, -2]);
    }
    const valid = lamps.filter(([x, z]) => x > -RHW && z > -RHW && x < CITY + RHW && z < CITY + RHW);
    const poleParts = [new THREE.CylinderGeometry(0.07, 0.11, 7.5, 6).translate(0, 3.75, 0), new THREE.BoxGeometry(0.08, 0.08, 1.8).translate(0, 7.4, 0.9), new THREE.BoxGeometry(0.35, 0.12, 0.6).translate(0, 7.33, 1.8)];
    const poleGeo = mergeGeometries(poleParts);
    const bulbGeo = new THREE.BoxGeometry(0.28, 0.04, 0.5).translate(0, 7.26, 1.8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3d40, metalness: 0.8, roughness: 0.45 });
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffd9a0, emissiveIntensity: 0 });
    const poolMat = new THREE.MeshBasicMaterial({ map: T.radialTex(0.0, 1.0, [255, 200, 140]), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4 });
    const ip = new THREE.InstancedMesh(poleGeo, poleMat, valid.length), ib = new THREE.InstancedMesh(bulbGeo, bulbMat, valid.length);
    const poolGeo = new THREE.PlaneGeometry(16, 16).rotateX(-Math.PI / 2);
    const io = new THREE.InstancedMesh(poolGeo, poolMat, valid.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    valid.forEach(([x, z, d], k) => {
      const ang = d === 1 ? Math.PI / 2 : d === -1 ? -Math.PI / 2 : d === 2 ? 0 : Math.PI;
      q.setFromAxisAngle(up, ang); m.compose(new THREE.Vector3(x, SH, z), q, one); ip.setMatrixAt(k, m); ib.setMatrixAt(k, m);
      const dx = Math.sin(ang) * 2.2, dz = Math.cos(ang) * 2.2; m.compose(new THREE.Vector3(x + dx, 0.2, z + dz), new THREE.Quaternion(), one); io.setMatrixAt(k, m);
      circles.push({ x, z, r: 0.15 });
    });
    ip.castShadow = true; scene.add(ip, ib, io);
    out.lampMats.push(bulbMat); out.poolMats.push(poolMat);
  }

  // ---------- parking spots ----------
  for (let k = 0; k <= N; k++) for (let s = 0; s < N; s++) {
    const c = k * P;
    for (let a = s * P + RHW + 8; a < (s + 1) * P - RHW - 8; a += 6.5) {
      if (R() < 0.72) continue;
      const side = R() < 0.5 ? -1 : 1;
      if (R() < 0.5) out.parking.push({ x: c + side * 4.75, z: a, h: side > 0 ? 0 : Math.PI }); else out.parking.push({ x: a, z: c + side * 4.75, h: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  out.parking = out.parking.filter(p => p.x > -RHW && p.z > -RHW && p.x < CITY + RHW && p.z < CITY + RHW);

  // ---------- collision grid ----------
  const CS = 24, gw = Math.ceil((BOUNDS.x1 - BOUNDS.x0) / CS) + 1, gh = Math.ceil((BOUNDS.z1 - BOUNDS.z0) / CS) + 1;
  const grid = Array.from({ length: gw * gh }, () => ({ b: [], c: [] }));
  const cell = (x, z) => { const i = Math.floor((x - BOUNDS.x0) / CS), j = Math.floor((z - BOUNDS.z0) / CS); return i < 0 || j < 0 || i >= gw || j >= gh ? null : grid[j * gw + i]; };
  for (const b of colliders) for (let x = b.x0; x <= b.x1 + CS; x += CS) for (let z = b.z0; z <= b.z1 + CS; z += CS) { const c = cell(Math.min(x, b.x1), Math.min(z, b.z1)); if (c && !c.b.includes(b)) c.b.push(b); }
  for (const c of circles) { const g = cell(c.x, c.z); if (g) g.c.push(c); }
  out.query = (x, z) => cell(x, z);
  out.CS = CS;

  // ---------- minimap image (1px = 1m) ----------
  {
    const W = BOUNDS.x1 - BOUNDS.x0, H = BOUNDS.z1 - BOUNDS.z0;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
    g.fillStyle = '#2e4424'; g.fillRect(0, 0, W, H);
    const X = (x) => x - BOUNDS.x0, Z = (z) => z - BOUNDS.z0;
    g.fillStyle = '#5a5d60'; g.fillRect(X(-RHW), Z(-RHW), CITY + 2 * RHW, CITY + 2 * RHW);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      g.fillStyle = '#9a9890'; g.fillRect(X(i * P + RHW), Z(j * P + RHW), P - 2 * RHW, P - 2 * RHW);
      if (isPark(i, j)) { g.fillStyle = '#3f6a2c'; g.fillRect(X(i * P + RHW + SW), Z(j * P + RHW + SW), P - 2 * (RHW + SW), P - 2 * (RHW + SW)); }
    }
    g.fillStyle = '#2b2f36'; for (const b of colliders) g.fillRect(X(b.x0), Z(b.z0), b.x1 - b.x0, b.z1 - b.z0);
    g.fillStyle = '#24391c'; for (const [x, z, s] of trees) { g.beginPath(); g.arc(X(x), Z(z), 2.5 * s, 0, 7); g.fill(); }
    out.minimap = cv;
  }
  return out;
}

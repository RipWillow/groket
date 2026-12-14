// Instanced, chunked grass with wind, LOD fade, color variation, translucency and trampling
import * as THREE from 'three';
import { rng } from './tex.js';
import { BOUNDS } from './city.js';

const TILE = 8;

function bladePatch(count, seed) {
  const R = rng(seed);
  const pos = [], nrm = [], blade = [], idx = [];
  const SEG = 3;
  for (let b = 0; b < count; b++) {
    const rx = (R() - 0.5) * TILE, rz = (R() - 0.5) * TILE;
    const h = 0.32 + R() * 0.45, w = 0.035 + R() * 0.03;
    const ang = R() * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
    const lean = (R() - 0.3) * 0.35; const rank = b / count; const rnd = R();
    const nx = -sa, nz = ca; // blade facing normal (horizontal)
    const o = pos.length / 3;
    for (let s = 0; s <= SEG; s++) {
      const t = s / SEG; const wt = w * (1 - t * 0.92);
      const bend = lean * t * t * h; // forward curl
      const cx = rx + nx * bend, cz = rz + nz * bend, y = t * h * (1 - 0.15 * Math.abs(lean) * t);
      if (s < SEG) {
        pos.push(cx - ca * wt, y, cz - sa * wt, cx + ca * wt, y, cz + sa * wt);
        for (let k = 0; k < 2; k++) { nrm.push(nx, 0.0, nz); blade.push(rx, rz, t, rank); }
      } else {
        pos.push(cx, y, cz); nrm.push(nx, 0.0, nz); blade.push(rx, rz, 1, rank);
      }
    }
    for (let s = 0; s < SEG - 1; s++) { const a = o + s * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    const a = o + (SEG - 1) * 2; idx.push(a, a + 1, a + 2);
    // aRnd stored in normal.y slot is wasteful; use separate attribute
    void rnd;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(blade, 4));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), TILE);
  return g;
}

const NOISE = /* glsl */ `
float gHash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float gNoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(gHash(i),gHash(i+vec2(1,0)),u.x), mix(gHash(i+vec2(0,1)),gHash(i+vec2(1,1)),u.x), u.y); }
`;

export class Grass {
  constructor(scene, rects, trample) {
    this.scene = scene; this.rects = rects; this.trample = trample;
    this.uniforms = {
      uTime: { value: 0 }, uWind: { value: new THREE.Vector2(0.8, 0.6).normalize() }, uWindStr: { value: 1 },
      uCam: { value: new THREE.Vector3() }, uDens: { value: new THREE.Vector4(12, 20, 55, 110) },
      uSunView: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 1, 1) },
      uTrample: { value: trample.tex }, uTrampleRect: { value: new THREE.Vector4(BOUNDS.x0, BOUNDS.z0, BOUNDS.x1 - BOUNDS.x0, BOUNDS.z1 - BOUNDS.z0) },
      uWidthMul: { value: 1 },
    };
    this.material = this.makeMaterial();
    // tiles
    this.tiles = [];
    for (const r of rects) {
      const nx = Math.max(1, Math.round((r.x1 - r.x0) / TILE)), nz = Math.max(1, Math.round((r.z1 - r.z0) / TILE));
      const sx = (r.x1 - r.x0) / nx, sz = (r.z1 - r.z0) / nz;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) this.tiles.push({ x: r.x0 + (i + 0.5) * sx, z: r.z0 + (j + 0.5) * sz, y: r.y, sx: sx / TILE, sz: sz / TILE, v: (i * 7 + j * 13) % 4 });
    }
    this.meshes = [];
    this.setQuality('med');
  }
  setQuality(q) {
    for (const m of this.meshes) { this.scene.remove(m); m.geometry.dispose(); }
    this.meshes = [];
    const base = q === 'high' ? 2600 : q === 'med' ? 1500 : 650;
    const rs = q === 'high' ? 1.0 : q === 'med' ? 0.85 : 0.6;
    const d = [12 * rs, 20 * rs, 55 * rs, 110 * rs];
    this.uniforms.uDens.value.set(...d);
    this.bands = [[0, d[1] + 4], [d[1] - 4, d[2] + 6], [d[2] - 6, d[3] + 8]];
    const fracs = [1, 0.36, 0.11];
    this.uniforms.uWidthMul.value = q === 'low' ? 1.25 : 1;
    for (let l = 0; l < 3; l++) {
      const geo = bladePatch(Math.round(base * fracs[l]), 999); // same seed => LODs are prefixes (consistent ranks)
      const maxInst = l === 0 ? 40 : l === 1 ? 160 : 600;
      const m = new THREE.InstancedMesh(geo, this.material, maxInst);
      m.frustumCulled = false; m.receiveShadow = true; m.castShadow = false; m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.meshes.push(m); this.scene.add(m);
    }
    this.quality = q;
  }
  makeMaterial() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    const U = this.uniforms;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + `
        attribute vec4 aBlade;
        uniform float uTime, uWindStr, uWidthMul; uniform vec2 uWind; uniform vec3 uCam; uniform vec4 uDens; uniform sampler2D uTrample; uniform vec4 uTrampleRect;
        varying float vT; varying vec3 vGCol; varying vec3 vGN; varying float vAO;
      ` + NOISE).replace('#include <beginnormal_vertex>', `
        vec3 root = vec3(aBlade.x, 0.0, aBlade.y);
        vec4 wr4 = modelMatrix * instanceMatrix * vec4(root, 1.0);
        vec2 wr = wr4.xz;
        float t = aBlade.z; vT = t;
        float rnd = gHash(wr * 3.17);
        float dist = distance(wr, uCam.xz);
        // density fade by rank
        float dens = dist < uDens.x ? 1.0 : dist < uDens.y ? mix(1.0, 0.36, (dist-uDens.x)/(uDens.y-uDens.x)) : dist < uDens.z ? mix(0.36, 0.11, (dist-uDens.y)/(uDens.z-uDens.y)) : mix(0.11, 0.0, clamp((dist-uDens.z)/(uDens.w-uDens.z),0.0,1.0));
        float vis = smoothstep(dens, dens - 0.06, aBlade.w);
        // height variation from world noise (clumps, mown patches)
        float hn = gNoise(wr * 0.09) * 0.7 + gNoise(wr * 0.6) * 0.3;
        float hs = mix(0.55, 1.35, hn) * (0.85 + rnd * 0.3);
        vec2 tuv = (wr - uTrampleRect.xy) / uTrampleRect.zw;
        float tr = texture2D(uTrample, tuv).r;
        hs *= vis * (1.0 - tr * 0.55);
        float wmul = uWidthMul * clamp(1.0 / sqrt(max(dens, 0.05)), 1.0, 3.2) * vis;
        vec3 lp = position - root;
        lp.xz *= wmul; lp.y *= hs; lp.xz *= mix(1.0, hs, 0.5);
        float h = lp.y;
        // wind: big rolling gusts + small flutter
        float gust = gNoise(wr * 0.035 - uWind * uTime * 0.45) ;
        gust = gust * gust * 1.6 + gNoise(wr * 0.13 - uWind * uTime * 1.3) * 0.35;
        float flutter = sin(uTime * (2.0 + rnd * 1.5) + rnd * 6.28 + wr.x * 0.4) * 0.12;
        float bendAmt = (0.12 + gust * 0.55) * uWindStr + flutter * uWindStr;
        vec2 bdir = uWind;
        // trample: lie down along a per-blade direction
        vec2 tdir = vec2(cos(rnd * 6.28), sin(rnd * 6.28));
        float b = bendAmt * (1.0 - tr) ;
        vec2 off = bdir * b * t * t * h * 1.4 + tdir * tr * t * h * 1.6;
        lp.xz += off; lp.y -= (dot(off, off) / max(h, 0.05)) * 0.5 * t;
        lp.y = max(lp.y, 0.0);
        vec3 gpos = root + lp;
        // color: patches of fresh green vs dry straw, darker roots
        float patchN = gNoise(wr * 0.045 + 31.0);
        float dry = smoothstep(0.52, 0.85, patchN) * 0.85 + rnd * 0.12;
        vec3 tipG = mix(vec3(0.16, 0.25, 0.045), vec3(0.24, 0.30, 0.06), gNoise(wr*0.21));
        vec3 tipD = vec3(0.38, 0.32, 0.12);
        vec3 tip = mix(tipG, tipD, clamp(dry,0.0,1.0)) * (0.8 + rnd * 0.4);
        vec3 rootC = vec3(0.025, 0.045, 0.012);
        vGCol = mix(rootC, tip, smoothstep(0.0, 0.9, t));
        vAO = mix(0.35, 1.0, smoothstep(0.0, 0.7, t)) * (1.0 - tr * 0.3);
        vec3 bn = normalize(normal + vec3(off.x, 0.0, off.y) * 0.5);
        vec3 objectNormal = normalize(vec3(bn.x * 0.45, 1.0, bn.z * 0.45));
        vGN = normalize(normalMatrix * mat3(instanceMatrix) * objectNormal);
      `).replace('#include <begin_vertex>', 'vec3 transformed = gpos;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + `
        varying float vT; varying vec3 vGCol; varying vec3 vGN; varying float vAO; uniform vec3 uSunView; uniform vec3 uSunCol;
      `).replace('#include <color_fragment>', 'diffuseColor.rgb = vGCol;')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vGN); nonPerturbedNormal = normal;')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vAO; reflectedLight.directDiffuse *= mix(0.6,1.0,vAO);')
        .replace('#include <opaque_fragment>', `
          vec3 vdir = normalize(-vViewPosition);
          float back = pow(max(dot(-vdir, uSunView), 0.0), 3.0);
          outgoingLight += diffuseColor.rgb * uSunCol * (back * 1.6 + 0.12) * vT * vT * vAO;
          #include <opaque_fragment>`);
    };
    mat.customProgramCacheKey = () => 'grass-v1';
    return mat;
  }
  update(cam, frustum, time) {
    this.uniforms.uTime.value = time;
    this.uniforms.uCam.value.copy(cam.position);
    const m = new THREE.Matrix4(), sph = new THREE.Sphere(new THREE.Vector3(), TILE * 0.8);
    const counts = [0, 0, 0];
    const cx = cam.position.x, cz = cam.position.z;
    const maxR = this.bands[2][1];
    for (const t of this.tiles) {
      const dx = t.x - cx, dz = t.z - cz; const d = Math.hypot(dx, dz) - TILE * 0.7;
      if (d > maxR) continue;
      sph.center.set(t.x, t.y + 0.4, t.z);
      if (!frustum.intersectsSphere(sph) && d > 6) continue;
      for (let l = 0; l < 3; l++) {
        const [a, b] = this.bands[l];
        const dn = Math.hypot(dx, dz);
        if (dn + TILE * 0.7 < a || dn - TILE * 0.7 > b) continue;
        const mesh = this.meshes[l]; if (counts[l] >= mesh.instanceMatrix.count) continue;
        m.makeScale(t.sx, 1, t.sz).setPosition(t.x, t.y, t.z);
        mesh.setMatrixAt(counts[l]++, m);
      }
    }
    for (let l = 0; l < 3; l++) { this.meshes[l].count = counts[l]; this.meshes[l].instanceMatrix.needsUpdate = true; }
    this.drawn = counts;
  }
}

// Top-down trample map (R8), decays over time
export class Trample {
  constructor() {
    this.W = 1024; this.H = Math.round(1024 * (BOUNDS.z1 - BOUNDS.z0) / (BOUNDS.x1 - BOUNDS.x0));
    this.data = new Uint8Array(this.W * this.H);
    this.tex = new THREE.DataTexture(this.data, this.W, this.H, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter; this.tex.needsUpdate = true;
    this.active = new Set(); this.dirty = false; this.acc = 0;
  }
  stamp(x, z, r, amt = 255) {
    const sx = this.W / (BOUNDS.x1 - BOUNDS.x0), sz = this.H / (BOUNDS.z1 - BOUNDS.z0);
    const px = (x - BOUNDS.x0) * sx, pz = (z - BOUNDS.z0) * sz, pr = Math.max(1, r * sx);
    for (let j = Math.floor(pz - pr); j <= Math.ceil(pz + pr); j++) for (let i = Math.floor(px - pr); i <= Math.ceil(px + pr); i++) {
      if (i < 0 || j < 0 || i >= this.W || j >= this.H) continue;
      const d = Math.hypot(i - px, j - pz) / pr; if (d > 1) continue;
      const k = j * this.W + i, v = Math.min(255, Math.max(this.data[k], amt * (1 - d * d)));
      if (v > this.data[k]) { this.data[k] = v; this.active.add(k); this.dirty = true; }
    }
  }
  update(dt) {
    this.acc += dt;
    if (this.acc > 0.25) {
      const dec = Math.max(1, Math.round(this.acc * 10)); this.acc = 0;
      for (const k of this.active) { const v = this.data[k] - dec; if (v <= 0) { this.data[k] = 0; this.active.delete(k); } else this.data[k] = v; }
      if (this.active.size) this.dirty = true;
    }
    if (this.dirty) { this.tex.needsUpdate = true; this.dirty = false; }
  }
}

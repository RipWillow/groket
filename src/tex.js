// Procedural textures (no external assets)
import * as THREE from 'three';

export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

// tileable value noise on a grid of period p
function makeNoise(seed, p) {
  const r = rng(seed); const g = new Float32Array(p * p);
  for (let i = 0; i < g.length; i++) g[i] = r();
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const a = ((xi % p) + p) % p, b = ((yi % p) + p) % p, a1 = (a + 1) % p, b1 = (b + 1) % p;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const v00 = g[b * p + a], v10 = g[b * p + a1], v01 = g[b1 * p + a], v11 = g[b1 * p + a1];
    return (v00 * (1 - u) + v10 * u) * (1 - v) + (v01 * (1 - u) + v11 * u) * v;
  };
}
export function fbmTile(seed, size, baseP, oct) {
  const ns = []; for (let o = 0; o < oct; o++) ns.push(makeNoise(seed + o * 101, baseP << o));
  return (x, y) => { // x,y in 0..size
    let sum = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < oct; o++) { const p = baseP << o; sum += ns[o](x / size * p, y / size * p) * amp; tot += amp; amp *= 0.5; }
    return sum / tot;
  };
}

function canvasTex(w, h, data, srgb, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); const id = ctx.createImageData(w, h); id.data.set(data); ctx.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  return t;
}

export function normalFromHeight(hgt, w, h, strength) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const xl = hgt[y * w + ((x - 1 + w) % w)], xr = hgt[y * w + ((x + 1) % w)];
    const yu = hgt[((y - 1 + h) % h) * w + x], yd = hgt[((y + 1) % h) * w + x];
    let nx = (xl - xr) * strength, ny = (yd - yu) * strength, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * w + x) * 4; out[i] = (nx * 0.5 + 0.5) * 255; out[i + 1] = (ny * 0.5 + 0.5) * 255; out[i + 2] = (nz * 0.5 + 0.5) * 255; out[i + 3] = 255;
  }
  return out;
}

// Generic builder: fn(x,y) => {r,g,b,h,ro,e?} (0..1 colors, sRGB)
export function buildSet(w, h, fn, nStrength, withEmissive = false) {
  const col = new Uint8ClampedArray(w * h * 4), rough = new Uint8ClampedArray(w * h * 4), hgt = new Float32Array(w * h);
  const em = withEmissive ? new Uint8ClampedArray(w * h * 4) : null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = fn(x, y); const i = (y * w + x) * 4;
    col[i] = s.r * 255; col[i + 1] = s.g * 255; col[i + 2] = s.b * 255; col[i + 3] = 255;
    // roughnessMap uses G channel, metalness B
    rough[i] = 255; rough[i + 1] = s.ro * 255; rough[i + 2] = (s.me || 0) * 255; rough[i + 3] = 255;
    hgt[y * w + x] = s.h;
    if (em) { const e = s.e || [0, 0, 0]; em[i] = e[0] * 255; em[i + 1] = e[1] * 255; em[i + 2] = e[2] * 255; em[i + 3] = 255; }
  }
  return {
    map: canvasTex(w, h, col, true), roughnessMap: canvasTex(w, h, rough, false),
    normalMap: canvasTex(w, h, normalFromHeight(hgt, w, h, nStrength), false),
    emissiveMap: em ? canvasTex(w, h, em, true) : null,
  };
}

export function asphaltSet() {
  const S = 512, n = fbmTile(11, S, 4, 6), g = fbmTile(12, S, 64, 2), r = rng(5);
  const spots = new Float32Array(S * S); for (let i = 0; i < 9000; i++) spots[(r() * S * S) | 0] = r();
  return buildSet(S, S, (x, y) => {
    const v = n(x, y), gr = g(x, y), sp = spots[y * S + x];
    let c = 0.20 + v * 0.10 + (gr - 0.5) * 0.10 + sp * 0.18;
    const patch = n((x * 0.37 + 100) % S, (y * 0.37 + 50) % S) > 0.62 ? -0.04 : 0;
    c += patch;
    return { r: c, g: c, b: c * 1.04, h: gr * 0.7 + sp * 0.8 + v * 0.3, ro: 0.82 - sp * 0.2 + v * 0.1 };
  }, 3.5);
}

export function concreteSet() { // sidewalk slabs, texture covers 4m x 4m (2x2 slabs)
  const S = 512, n = fbmTile(21, S, 4, 5), g = fbmTile(22, S, 64, 2);
  return buildSet(S, S, (x, y) => {
    const jx = Math.min(x % 256, 256 - (x % 256)), jy = Math.min(y % 256, 256 - (y % 256));
    const joint = Math.min(jx, jy) < 2 ? 1 : 0;
    const slab = ((x / 256) | 0) + ((y / 256) | 0) * 2;
    let c = 0.55 + n(x, y) * 0.12 + g(x, y) * 0.06 + slab * 0.012 - joint * 0.25;
    return { r: c, g: c * 0.98, b: c * 0.95, h: g(x, y) * 0.3 - joint * 1.0, ro: 0.88 };
  }, 4);
}

export function groundSet() { // grass-soil ground, tiles every 8m
  const S = 512, n = fbmTile(31, S, 4, 6), g = fbmTile(32, S, 128, 2), d = fbmTile(33, S, 8, 3);
  return buildSet(S, S, (x, y) => {
    const v = n(x, y), gr = g(x, y), dirt = Math.max(0, d(x, y) - 0.58) * 3;
    const gg = [0.16 + v * 0.10, 0.22 + v * 0.10, 0.07 + v * 0.03];
    const dd = [0.30 + gr * 0.1, 0.25 + gr * 0.08, 0.17 + gr * 0.05];
    const t = Math.min(1, dirt);
    const k = 0.85 + gr * 0.3;
    return { r: (gg[0] * (1 - t) + dd[0] * t) * k, g: (gg[1] * (1 - t) + dd[1] * t) * k, b: (gg[2] * (1 - t) + dd[2] * t) * k, h: gr * 0.6 + v * 0.4, ro: 0.95 };
  }, 3);
}

export function roofSet() {
  const S = 256, n = fbmTile(41, S, 4, 5), g = fbmTile(42, S, 64, 2);
  return buildSet(S, S, (x, y) => { const c = 0.33 + n(x, y) * 0.12 + g(x, y) * 0.1; return { r: c, g: c * 0.97, b: c * 0.93, h: g(x, y), ro: 0.9 }; }, 2);
}

// Facade: texture covers 4 bays x 4 floors. style 0 glass office, 1 brick, 2 concrete, 3 stucco
export function facadeSet(style, seed) {
  const W = 512, H = 512, bays = 4, floors = 4, bw = W / bays, fh = H / floors;
  const n = fbmTile(51 + style * 7, W, 8, 4), g = fbmTile(52 + style, W, 128, 2), r = rng(seed);
  const lit = []; for (let i = 0; i < bays * floors; i++) lit.push(r() < 0.45 ? 0.6 + r() * 0.4 : 0);
  const tint = []; for (let i = 0; i < bays * floors; i++) tint.push(r());
  const wall = [[0.20, 0.23, 0.26], [0.42, 0.20, 0.14], [0.55, 0.54, 0.51], [0.72, 0.66, 0.55]][style];
  return buildSet(W, H, (x, y) => {
    const bx = x % bw, fy = y % fh, bi = (x / bw) | 0, fi = (y / fh) | 0, idx = fi * bays + bi;
    // window rect
    let wx0, wx1, wy0, wy1;
    if (style === 0) { wx0 = 4; wx1 = bw - 4; wy0 = 10; wy1 = fh - 14; }
    else if (style === 1) { wx0 = 28; wx1 = bw - 28; wy0 = 26; wy1 = fh - 30; }
    else if (style === 2) { wx0 = 16; wx1 = bw - 16; wy0 = 30; wy1 = fh - 34; }
    else { wx0 = 34; wx1 = bw - 34; wy0 = 22; wy1 = fh - 36; }
    const inWin = bx >= wx0 && bx < wx1 && fy >= wy0 && fy < wy1;
    const frame = !inWin && bx >= wx0 - 4 && bx < wx1 + 4 && fy >= wy0 - 4 && fy < wy1 + 4;
    const v = n(x, y), gr = g(x, y);
    if (inWin) {
      // glass: dark reflective with interior hint; mullion
      const mull = style !== 0 ? Math.abs(bx - (wx0 + wx1) / 2) < 2 : (bx - wx0) % 30 < 2;
      const ty = (fy - wy0) / (wy1 - wy0);
      const L = lit[idx];
      const warm = tint[idx] > 0.3 ? [1.0, 0.78, 0.5] : [0.75, 0.85, 1.0];
      const inner = 0.04 + 0.03 * ty;
      const e = L > 0 && !mull ? [warm[0] * L * (0.7 + 0.3 * v), warm[1] * L * (0.7 + 0.3 * v), warm[2] * L * (0.7 + 0.3 * v)] : [0, 0, 0];
      if (mull) return { r: 0.12, g: 0.12, b: 0.13, h: 0.6, ro: 0.4, me: 0.8, e: [0, 0, 0] };
      const gb = style === 0 ? [0.10, 0.13, 0.16] : [inner, inner * 1.05, inner * 1.15];
      return { r: gb[0], g: gb[1], b: gb[2], h: 0.2, ro: 0.06, me: 0.3, e };
    }
    if (frame) { const c = style === 1 ? 0.75 : 0.18; return { r: c, g: c, b: c * 1.02, h: 0.85, ro: 0.5, me: style === 0 ? 0.7 : 0 }; }
    let c = wall.slice(), h = 0.5 + gr * 0.2, ro = 0.85;
    if (style === 1) { // bricks 0.25m x 0.07m => ~ 10x3 px at 512/12m
      const row = (y / 6) | 0, off = (row % 2) * 6, mx = (x + off) % 12 < 1, my = y % 6 < 1;
      const bv = (Math.sin((((x + off) / 12) | 0) * 12.9898 + row * 78.233) * 43758.5453) % 1;
      const k = 0.85 + Math.abs(bv) * 0.3;
      if (mx || my) { c = [0.55, 0.52, 0.48]; h = 0.2; } else { c = [c[0] * k, c[1] * k, c[2] * k]; h = 0.6 + gr * 0.2; }
    } else if (style === 0) { // metal spandrel panels
      c = [0.16 + v * 0.03, 0.19 + v * 0.03, 0.22 + v * 0.03]; ro = 0.35; h = fy > fh - 6 ? 0.9 : 0.5;
      if (fy > fh - 6) c = [0.25, 0.27, 0.29];
    } else {
      const k = 0.85 + v * 0.25 + (gr - 0.5) * 0.1; c = [c[0] * k, c[1] * k, c[2] * k];
      if (fy > fh - 10 && style === 2) { h = 0.9; c = c.map(q => q * 1.05); } // floor ledge
      const streak = Math.max(0, n(x * 0.2 % W, y) - 0.6) * (fy - wy1 > 0 && bx > wx0 && bx < wx1 ? 1.2 : 0.2);
      c = c.map(q => q * (1 - streak));
    }
    return { r: c[0], g: c[1], b: c[2], h, ro, me: style === 0 ? 0.6 : 0 };
  }, style === 1 ? 5 : 3, true);
}

export function radialTex(inner, outer, color = [255, 255, 255]) {
  const S = 128, d = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const r = Math.hypot(x - S / 2 + 0.5, y - S / 2 + 0.5) / (S / 2);
    const a = r < inner ? 1 : r > outer ? 0 : 1 - (r - inner) / (outer - inner);
    const i = (y * S + x) * 4; d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = a * a * 255;
  }
  return canvasTex(S, S, d, true, false);
}

export function barkSet() {
  const S = 128, n = fbmTile(61, S, 2, 4);
  return buildSet(S, S, (x, y) => { const v = n(x * 4 % S, y * 0.5); const c = 0.18 + v * 0.12; return { r: c, g: c * 0.82, b: c * 0.65, h: v, ro: 0.95 }; }, 6);
}

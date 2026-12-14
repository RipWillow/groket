// Groket — main game
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildCity, N, P, RHW, CITY, BOUNDS, LANE } from './city.js';
import { Grass, Trample } from './grass.js';
import { CarRenderer, makeCar, stepCar, collideCars, driveAI, newTrafficAI, placeOnLane } from './vehicles.js';
import { Humans, Peds } from './peds.js';
import { rng } from './tex.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const isTouch = ('ontouchstart' in window || navigator.maxTouchPoints > 0) && matchMedia('(pointer: coarse)').matches;

// ---------- renderer ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  $('err').classList.remove('hidden'); $('errS').textContent = 'Your browser could not create a WebGL 2 context (' + e.message + '). Try a recent Chrome, Edge, Firefox or Safari.';
  $('title').classList.add('hidden'); throw e;
}
const gl = renderer.getContext();
const GLVER = (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) ? 'WebGL 2' : 'WebGL 1';
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.6;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setSize(innerWidth, innerHeight);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.15, 3000);
scene.fog = new THREE.FogExp2(0xa8b8c8, 0.0032);

// ---------- sky / sun ----------
const sky = new Sky(); sky.scale.setScalar(2500); scene.add(sky);
const su = sky.material.uniforms;
su.turbidity.value = 4.5; su.rayleigh.value = 1.4; su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.82;
const envSky = new Sky(); envSky.scale.setScalar(900);
const eu = envSky.material.uniforms; for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) eu[k].value = su[k].value;
if (eu.showSunDisc) eu.showSunDisc.value = false;
const envScene = new THREE.Scene(); envScene.add(envSky);
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null, lastEnvSun = new THREE.Vector3(9, 9, 9);

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x4a4030, 0.4); scene.add(hemi);
const headLight = new THREE.SpotLight(0xfff1dc, 0, 60, 0.55, 0.5, 1.2); headLight.castShadow = false; scene.add(headLight, headLight.target);

// ---------- world ----------
const city = buildCity(scene, renderer);
const world = {
  groundY(x, z) {
    if (x < -RHW || z < -RHW || x > CITY + RHW || z > CITY + RHW) return 0;
    const lx = ((x % P) + P) % P, lz = ((z % P) + P) % P;
    return (lx > RHW && lx < P - RHW && lz > RHW && lz < P - RHW) ? 0.15 : 0;
  },
  collideCircle(x, z, r) {
    let best = null; const seen = new Set();
    for (const [ox, oz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const cell = city.query(x + ox, z + oz); if (!cell || seen.has(cell)) continue; seen.add(cell);
      for (const b of cell.b) {
        const cx = Math.max(b.x0, Math.min(b.x1, x)), cz = Math.max(b.z0, Math.min(b.z1, z));
        let dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
        if (d === 0) { // inside: push out along min axis
          const l = [x - b.x0, b.x1 - x, z - b.z0, b.z1 - z], m = Math.min(...l), k = l.indexOf(m);
          const n = [[-1, 0], [1, 0], [0, -1], [0, 1]][k];
          const res = { nx: n[0], nz: n[1], d: m + r }; if (!best || res.d > best.d) best = res; continue;
        }
        if (d < r) { const res = { nx: dx / d, nz: dz / d, d: r - d }; if (!best || res.d > best.d) best = res; }
      }
      for (const c of cell.c) {
        const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), rr = r + c.r;
        if (d < rr && d > 0) { const res = { nx: dx / d, nz: dz / d, d: rr - d }; if (!best || res.d > best.d) best = res; }
      }
    }
    return best;
  },
  // is world point blocked (for camera)
  solidAt(x, y, z) {
    const cell = city.query(x, z); if (!cell) return false;
    for (const b of cell.b) if (x > b.x0 - 0.3 && x < b.x1 + 0.3 && z > b.z0 - 0.3 && z < b.z1 + 0.3 && y < b.h + 1.2) return true;
    return false;
  },
};

const trample = new Trample();
const grass = new Grass(scene, city.grassRects, trample);

// mission destination prop: a weathered farm shed in the field
const DEST = { x: 640, z: 96 }, PICK = { x: 9.5, z: 4 * P + 30 };
{
  const shedMat = new THREE.MeshStandardMaterial({ color: 0x6b4a36, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5d6166, metalness: 0.7, roughness: 0.45 });
  const shed = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 8), shedMat); shed.position.set(DEST.x + 12, 2.5, DEST.z); shed.castShadow = shed.receiveShadow = true;
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 10.4, 3, 1).rotateZ(Math.PI / 2).rotateX(Math.PI / 6), roofMat); roof.scale.set(1, 0.45, 0.9); roof.position.set(DEST.x + 12, 6.2, DEST.z); roof.castShadow = true;
  scene.add(shed, roof);
  city.colliders.push({ x0: DEST.x + 7, z0: DEST.z - 4, x1: DEST.x + 17, z1: DEST.z + 4, h: 8 });
  const c = city.query(DEST.x + 12, DEST.z); if (c) c.b.push(city.colliders[city.colliders.length - 1]);
}
// beacon
const beaconMat = new THREE.MeshBasicMaterial({ color: 0xffc42e, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const beacon = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 140, 24, 1, true).translate(0, 70, 0), beaconMat);
const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd34a, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
const ring = new THREE.Mesh(new THREE.RingGeometry(3.2, 3.8, 48).rotateX(-Math.PI / 2), ringMat);
scene.add(beacon, ring);

// ---------- vehicles ----------
const R = rng(4242);
const cars = [];
const carR = new CarRenderer(scene, 170);
for (const s of city.parking) { const c = makeCar(s.x, s.z, s.h, { parked: true }); c.y = 0; cars.push(c); }
for (let i = 0; i < 28; i++) { const c = makeCar(0, 0, 0, { ai: newTrafficAI(R) }); placeOnLane(c); cars.push(c); }
// a nice starter car near the pickup
const starter = makeCar(4.75, PICK.z + 12, 0, { parked: true, color: 0x7a0f12 }); cars.push(starter);

// skid marks
const SKID_MAX = 700;
const skidMat = new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
const skids = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.24, 1).rotateX(-Math.PI / 2), skidMat, SKID_MAX);
skids.count = 0; skids.frustumCulled = false; scene.add(skids); let skidI = 0; const skidPrev = [null, null];

// ---------- humans ----------
const humans = new Humans(scene, 110);
const peds = new Peds(city.walkLoops, 70, 99);
const player = { x: PICK.x + 1.5, z: PICK.z + 6, y: 0.15, h: Math.PI, vx: 0, vz: 0, car: null, phase: 0, swing: 0, fall: 0, look: { skin: 0xb57d55, top: 0x2a2f36, pants: 0x1f2633, hair: 0x1a1410, h: 1.0 } };

// ---------- game state ----------
const G = {
  cars, peds, player, world, heat: 0, coolT: 0, bustT: 0, seenT: 0, mission: { state: 'idle', t: 0 }, timeOfDay: 15.5, cycle: false, paused: true, started: false,
  playerPos() { const c = player.car; return c ? { x: c.x, z: c.z, vx: c.vx, vz: c.vz } : { x: player.x, z: player.z, vx: player.vx, vz: player.vz }; },
  onPedHit(p, sp) { addHeat(1.0); sfx.thud(Math.min(1, sp / 15)); },
};
let quality = isTouch ? 'low' : 'med';
$('q').value = quality;

// ---------- post-processing ----------
let composer = null, bloomPass = null, gtaoPass = null;
function setupComposer() {
  if (composer) { composer.dispose?.(); composer = null; }
  if (quality === 'low') return;
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  gtaoPass = null;
  if (quality === 'high') {
    try {
      gtaoPass = new GTAOPass(scene, camera, size.x, size.y);
      gtaoPass.output = GTAOPass.OUTPUT.Default; gtaoPass.blendIntensity = 0.85;
      gtaoPass.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.5, thickness: 1.5, scale: 1.0, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
      gtaoPass.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 12 });
      composer.addPass(gtaoPass);
    } catch (e) { console.warn('GTAO unavailable', e); gtaoPass = null; }
  }
  bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.25, 0.5, 1.4);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  if (G.night !== undefined) { bloomPass.threshold = THREE.MathUtils.lerp(9, 0.9, G.night); bloomPass.strength = THREE.MathUtils.lerp(0.12, 0.45, G.night); }
}
function applyQuality(q) {
  quality = q; $('q').value = q; $('q2').value = q;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(q === 'high' ? dpr : q === 'med' ? Math.min(dpr, 1.25) : Math.min(dpr, 1) * 0.8);
  const ms = q === 'high' ? 4096 : q === 'med' ? 2048 : 1024;
  sun.shadow.mapSize.set(ms, ms); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  shadowRange = q === 'high' ? 90 : q === 'med' ? 70 : 50;
  const cam = sun.shadow.camera; cam.left = cam.bottom = -shadowRange; cam.right = cam.top = shadowRange; cam.near = 1; cam.far = 600; cam.updateProjectionMatrix();
  sun.shadow.radius = q === 'low' ? 1 : 2;
  grass.setQuality(q);
  setupComposer();
  onResize();
}
let shadowRange = 70;
function onResize() {
  renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  if (composer) { const s = renderer.getDrawingBufferSize(new THREE.Vector2()); composer.setSize(innerWidth, innerHeight); }
}
addEventListener('resize', onResize);

// ---------- time of day ----------
const sunDir = new THREE.Vector3();
function updateSky(force) {
  const t = G.timeOfDay;
  const ang = (t - 5.8) / 13.6 * Math.PI; // sunrise ~5:50, sunset ~19:25
  const el = Math.sin(ang) * 1.05; // radians-ish elevation
  const az = Math.PI * 0.25 + ang * 0.8;
  sunDir.set(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el)).normalize();
  su.sunPosition.value.copy(sunDir); eu.sunPosition.value.copy(sunDir);
  const day = THREE.MathUtils.smoothstep(sunDir.y, -0.08, 0.18); // 0 night .. 1 day
  const golden = THREE.MathUtils.smoothstep(sunDir.y, 0.35, 0.02) * day;
  const sunCol = new THREE.Color(1, 0.96, 0.9).lerp(new THREE.Color(1, 0.55, 0.28), golden);
  sun.color.copy(sunCol);
  sun.intensity = 3.0 * THREE.MathUtils.smoothstep(sunDir.y, -0.02, 0.12);
  // moonlight at night
  if (sunDir.y < 0) { sun.color.setRGB(0.55, 0.65, 1.0); sun.intensity = 0.35 * (1 - day); }
  hemi.intensity = 0.08 + 0.25 * day; hemi.color.setRGB(0.6 + 0.15 * day, 0.7 + 0.12 * day, 1.0);
  hemi.groundColor.setRGB(0.25 * day + 0.03, 0.22 * day + 0.03, 0.17 * day + 0.04);
  scene.environmentIntensity = 0.06 + 0.34 * day;
  const fogDay = new THREE.Color(0.62, 0.70, 0.79), fogGold = new THREE.Color(0.85, 0.62, 0.45), fogNight = new THREE.Color(0.018, 0.024, 0.04);
  const fc = fogDay.clone().lerp(fogGold, golden).lerp(fogNight, 1 - day);
  scene.fog.color.copy(fc); scene.fog.density = 0.0021 + (1 - day) * 0.0015;
  renderer.toneMappingExposure = 0.5 + (1 - day) * 0.5;
  const night = 1 - day;
  for (const m of city.windowMats) m.emissiveIntensity = 0.05 + night * 2.2;
  for (const m of city.lampMats) m.emissiveIntensity = night * 8;
  for (const m of city.poolMats) m.opacity = night * 0.42;
  carR.headMat.emissiveIntensity = 0.3 + night * 5; carR.tailMat.emissiveIntensity = 0.5 + night * 3;
  headLight.intensity = night * 220;
  beaconMat.opacity = 0.22 + night * 0.25;
  G.night = night;
  if (bloomPass) { bloomPass.threshold = THREE.MathUtils.lerp(9, 0.9, night); bloomPass.strength = THREE.MathUtils.lerp(0.12, 0.45, night); }
  // grass uniforms
  grass.uniforms.uSunCol.value.copy(sun.color).multiplyScalar(sun.intensity / 3.0 * (sunDir.y > 0 ? 1 : 0.15));
  // env map refresh
  if (force || sunDir.distanceTo(lastEnvSun) > 0.03) {
    lastEnvSun.copy(sunDir);
    const nrt = pmrem.fromScene(envScene, 0, 1, 3000);
    if (envRT) envRT.dispose(); envRT = nrt; scene.environment = envRT.texture;
  }
}

// ---------- audio ----------
const sfx = (() => {
  let ac = null, eng = null, engGain = null, filt = null, siren = null, sirenGain = null, noiseBuf = null;
  function init() {
    if (ac) return; try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    const master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
    eng = [ac.createOscillator(), ac.createOscillator()]; eng[0].type = 'sawtooth'; eng[1].type = 'square';
    filt = ac.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 600; engGain = ac.createGain(); engGain.gain.value = 0;
    eng.forEach(o => { o.connect(filt); o.start(); }); filt.connect(engGain); engGain.connect(master);
    siren = ac.createOscillator(); siren.type = 'triangle'; sirenGain = ac.createGain(); sirenGain.gain.value = 0; siren.connect(sirenGain); sirenGain.connect(master); siren.start();
    noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.4, ac.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
    sfx.master = master;
  }
  function burst(vol, freq) { if (!ac) return; const s = ac.createBufferSource(); s.buffer = noiseBuf; const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; const g = ac.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(sfx.master); s.start(); }
  let hornT = 0;
  return {
    init,
    engine(on, speed, thr) { if (!ac) return; const gear = Math.min(5, Math.floor(Math.abs(speed) / 11)); const frac = (Math.abs(speed) - gear * 11) / 11; const rpm = 0.25 + frac * 0.75 + (gear === 0 ? 0 : 0.1); const f = 38 + rpm * 90 + thr * 12; eng[0].frequency.setTargetAtTime(f, ac.currentTime, 0.05); eng[1].frequency.setTargetAtTime(f * 0.501, ac.currentTime, 0.05); filt.frequency.setTargetAtTime(300 + rpm * 900 + thr * 600, ac.currentTime, 0.05); engGain.gain.setTargetAtTime(on ? 0.08 + thr * 0.06 : 0, ac.currentTime, 0.1); },
    siren(vol, t) { if (!ac) return; siren.frequency.setTargetAtTime(700 + Math.sin(t * 5) * 250, ac.currentTime, 0.02); sirenGain.gain.setTargetAtTime(vol * 0.08, ac.currentTime, 0.1); },
    thud(v) { burst(0.6 * v + 0.1, 400); },
    crash(v) { burst(Math.min(1, v), 1400); },
    horn(t) { if (!ac || t - hornT < 0.4) return; hornT = t; const o = ac.createOscillator(), o2 = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 415; o2.frequency.value = 523; o.type = o2.type = 'square'; g.gain.value = 0.05; o.connect(g); o2.connect(g); g.connect(sfx.master); o.start(); o2.start(); o.stop(ac.currentTime + 0.35); o2.stop(ac.currentTime + 0.35); },
    chime() { if (!ac) return; [523, 659, 784].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; g.gain.setValueAtTime(0.08, ac.currentTime + i * 0.1); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + i * 0.1 + 0.5); o.connect(g); g.connect(sfx.master); o.start(ac.currentTime + i * 0.1); o.stop(ac.currentTime + i * 0.1 + 0.6); }); },
  };
})();

// ---------- input ----------
const keys = {};
const touch = { x: 0, y: 0, b: false, r: false };
let camYaw = Math.PI, camPitch = 0.28, camDistIdx = 0, lastLook = -10, pointerLocked = false;
addEventListener('keydown', (e) => {
  if (e.repeat) { keys[e.code] = true; return; }
  keys[e.code] = true;
  if (!G.started) return;
  if (e.code === 'KeyE' || e.code === 'KeyF') toggleCar();
  if (e.code === 'KeyV') camDistIdx = (camDistIdx + 1) % 3;
  if (e.code === 'KeyT') G.cycle = !G.cycle;
  if (e.code === 'KeyH') sfx.horn(clock.elapsedTime);
  if (e.code === 'KeyP' || (e.code === 'Escape' && !pointerLocked)) togglePause();
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
let dragging = false, lx = 0, ly = 0;
canvas.addEventListener('mousedown', (e) => { dragging = true; lx = e.clientX; ly = e.clientY; if (G.started && !isTouch && !pointerLocked && e.button === 0) canvas.requestPointerLock?.(); });
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (pointerLocked) look(e.movementX, e.movementY);
  else if (dragging) { look(e.clientX - lx, e.clientY - ly); lx = e.clientX; ly = e.clientY; }
});
document.addEventListener('pointerlockchange', () => { pointerLocked = document.pointerLockElement === canvas; });
function look(dx, dy) { camYaw -= dx * 0.0042; camPitch = Math.max(-0.2, Math.min(1.1, camPitch + dy * 0.003)); lastLook = clock.elapsedTime; }
// touch controls
if (isTouch) {
  const stick = $('stick'), knob = $('knob'); let sid = null, cx = 0, cy = 0;
  stick.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; sid = t.identifier; const r = stick.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; e.preventDefault(); }, { passive: false });
  addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === sid) { let dx = (t.clientX - cx) / 55, dy = (t.clientY - cy) / 55; const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; } touch.x = dx; touch.y = dy; knob.style.transform = 'translate(' + dx * 45 + 'px,' + dy * 45 + 'px)'; } }, { passive: false });
  addEventListener('touchend', (e) => { for (const t of e.changedTouches) if (t.identifier === sid) { sid = null; touch.x = touch.y = 0; knob.style.transform = ''; } });
  const btn = (id, down, up) => { const b = $(id); b.addEventListener('touchstart', (e) => { e.preventDefault(); down(); }, { passive: false }); b.addEventListener('touchend', (e) => { e.preventDefault(); up && up(); }, { passive: false }); };
  btn('bE', () => toggleCar()); btn('bB', () => touch.b = true, () => touch.b = false); btn('bR', () => touch.r = true, () => touch.r = false);
  const cz = $('camzone'); let cid = null, px = 0, py = 0;
  cz.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; cid = t.identifier; px = t.clientX; py = t.clientY; e.preventDefault(); }, { passive: false });
  cz.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === cid) { look((t.clientX - px) * 1.4, (t.clientY - py) * 1.4); px = t.clientX; py = t.clientY; } e.preventDefault(); }, { passive: false });
}
function axis() {
  const k = keys;
  return {
    f: (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0) - touch.y,
    s: (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0) + touch.x,
    run: !!(k.ShiftLeft || k.ShiftRight || touch.r), hb: !!(k.Space || touch.r), brake: touch.b,
  };
}

// ---------- heat / police ----------
function addHeat(v) { if (!G.started) return; G.heat = Math.min(5.99, G.heat + v); G.coolT = 0; }
function stars() { return Math.floor(G.heat); }
function spawnPolice() {
  const p = G.playerPos();
  // pick a road node 90-170m away
  let best = null;
  for (let t = 0; t < 30; t++) { const i = Math.floor(R() * (N + 1)), j = Math.floor(R() * (N + 1)); const d = Math.hypot(i * P - p.x, j * P - p.z); if (d > 90 && d < 190) { best = [i, j]; break; } }
  if (!best) best = [p.x > CITY / 2 ? 0 : N, p.z > CITY / 2 ? 0 : N];
  const ai = newTrafficAI(R); ai.from = best; const [i, j] = best; const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => i + a >= 0 && i + a <= N && j + b >= 0 && j + b <= N);
  const d = nb[Math.floor(R() * nb.length)]; ai.to = [i + d[0], j + d[1]];
  const c = makeCar(0, 0, 0, { ai, police: true, color: 0xe8e8e8, topSpeed: 50, accel: 11 }); placeOnLane(c); cars.push(c);
}
function updateHeat(dt) {
  const s = stars(); const p = G.playerPos(); const sp = Math.hypot(p.vx || 0, p.vz || 0);
  const police = cars.filter(c => c.police && c.ai);
  let nearest = 1e9; for (const c of police) nearest = Math.min(nearest, Math.hypot(c.x - p.x, c.z - p.z));
  // speeding past police (police are always around a bit: also count any police car)
  if (player.car && sp > 22 && nearest < 30) addHeat(0.6 * dt);
  const want = s === 0 ? 0 : Math.min(6, s + 1);
  if (police.length < want && R() < dt * 1.5) spawnPolice();
  if (s > 0) {
    if (nearest < 75) { G.coolT = 0; G.seenT = 1; } else { G.coolT += dt; G.seenT = 0; }
    if (G.coolT > 7) G.heat = Math.max(0, G.heat - dt * 0.25);
    // busted
    if (sp < 1.5 && nearest < 6) { G.bustT += dt; if (G.bustT > 2.5) busted(); } else G.bustT = Math.max(0, G.bustT - dt);
  } else { G.bustT = 0; G.seenT = 0; }
  // police leave when heat is gone
  for (let i = cars.length - 1; i >= 0; i--) { const c = cars[i]; if (c.police && c.ai && s === 0 && Math.hypot(c.x - p.x, c.z - p.z) > 70) cars.splice(i, 1); }
  const sv = police.length && s > 0 ? Math.max(0, 1 - nearest / 160) : 0; sfx.siren(sv, clock.elapsedTime);
}
function busted() { toast('BUSTED', '#7fb2ff'); G.heat = 0; G.bustT = 0; if (G.mission.state === 'carrying') failMission('Busted by the patrol.'); for (let i = cars.length - 1; i >= 0; i--) if (cars[i].police && cars[i].ai) cars.splice(i, 1); }

// ---------- car enter/exit ----------
function toggleCar() {
  if (!G.started || G.paused) return;
  if (player.car) {
    const c = player.car; const rx = Math.cos(c.h), rz = -Math.sin(c.h);
    let ex = c.x - rx * 1.6, ez = c.z - rz * 1.6;
    if (world.collideCircle(ex, ez, 0.4)) { ex = c.x + rx * 1.6; ez = c.z + rz * 1.6; }
    player.x = ex; player.z = ez; player.h = c.h; c.parked = true; c.driver = false; c.inp = { thr: 0, brk: 0, steer: 0, hb: 1 }; player.car = null; player.hidden = false;
    camYaw = c.h + Math.PI;
    return;
  }
  let best = null, bd = 3.6;
  for (const c of cars) { const d = Math.hypot(c.x - player.x, c.z - player.z); if (d < bd) { bd = d; best = c; } }
  if (!best) return;
  if (best.ai) { // carjack: driver bails out and runs
    addHeat(best.police ? 2 : 1);
    const rx = Math.cos(best.h), rz = -Math.sin(best.h);
    const L = city.walkLoops.reduce((a, l) => { const d = Math.hypot((l.x0 + l.x1) / 2 - best.x, (l.z0 + l.z1) / 2 - best.z); return d < a[0] ? [d, l] : a; }, [1e9, null])[1];
    const d = { loop: L, s: 0, dir: 1, x: best.x + rx * 1.6, z: best.z + rz * 1.6, y: 0, h: best.h, phase: 0, swing: 0.8, speed: 1.4, state: 'flee', t: 4, fall: 0, look: Humans.look(R), lane: 0, fx: rx, fz: rz };
    peds.list.push(d); if (peds.list.length > 100) peds.list.splice(0, 1);
    best.ai = null; best.police = false;
  }
  best.parked = false; best.driver = true; best.topSpeed = 52; best.accel = 11; player.car = best; player.hidden = true;
  camYaw = best.h + Math.PI;
}

// ---------- mission ----------
function setBeacon(x, z) { beacon.position.set(x, 0, z); ring.position.set(x, world.groundY(x, z) + 0.06, z); beacon.visible = ring.visible = true; }
function resetMission() { G.mission = { state: 'idle', t: 0 }; setBeacon(PICK.x, PICK.z); }
function startMission() { G.mission = { state: 'carrying', t: 80, start: clock.elapsedTime }; setBeacon(DEST.x, DEST.z); toast('PARCEL PICKED UP', '#f4c430'); sfx.chime(); }
function winMission() { G.mission.state = 'done'; beacon.visible = ring.visible = false; sfx.chime(); showResult('DELIVERED', 'Time left ' + G.mission.t.toFixed(1) + 's · Heat ' + stars() + '★ · The client is impressed.'); }
function failMission(why) { G.mission.state = 'failed'; beacon.visible = ring.visible = false; showResult('FAILED', why); }
function showResult(t, s) { $('resT').textContent = t; $('resS').textContent = s; $('result').classList.remove('hidden'); G.paused = true; document.exitPointerLock?.(); }
function retry() {
  $('result').classList.add('hidden'); G.paused = false; G.heat = 0;
  for (let i = cars.length - 1; i >= 0; i--) if (cars[i].police && cars[i].ai) cars.splice(i, 1);
  if (player.car) { player.car.parked = true; player.car.driver = false; player.car = null; player.hidden = false; }
  player.x = PICK.x + 1.5; player.z = PICK.z + 6; player.h = Math.PI;
  starter.x = 4.75; starter.z = PICK.z + 12; starter.h = 0; starter.vx = starter.vz = 0; starter.yawV = 0;
  camYaw = Math.PI; resetMission();
}
$('retry').onclick = retry;
$('cont').onclick = () => { $('result').classList.add('hidden'); G.paused = false; resetMission(); };
function updateMission(dt) {
  const p = G.playerPos(); const m = G.mission;
  if (m.state === 'idle' || m.state === 'done' || m.state === 'failed') {
    if (m.state !== 'idle') return;
    if (Math.hypot(p.x - PICK.x, p.z - PICK.z) < 4) startMission();
  } else if (m.state === 'carrying') {
    m.t -= dt; if (m.t <= 0) { m.t = 0; failMission('Out of time. The parcel went cold.'); return; }
    if (Math.hypot(p.x - DEST.x, p.z - DEST.z) < 5.5) winMission();
  }
}

// ---------- HUD ----------
const mini = $('mini'), mctx = mini.getContext('2d');
let toastT = 0;
function toast(t, col) { const el = $('toast'); el.textContent = t; el.style.color = col || '#fff'; el.style.opacity = 1; toastT = performance.now() + 2200; }
function drawHUD(dt) {
  const p = G.playerPos(); const sp = Math.abs(player.car ? player.car.speed || 0 : Math.hypot(player.vx, player.vz));
  $('spd').textContent = Math.round(sp * 3.6); $('spdbar').style.width = Math.min(100, sp * 3.6 / 1.9) + '%';
  const s = stars(); const st = $('stars'); [...st.children].forEach((e, i) => e.classList.toggle('on', i < s)); st.classList.toggle('blink', s > 0 && G.seenT > 0);
  const m = G.mission, ms = $('mission');
  if (m.state === 'idle') ms.innerHTML = '<b>HOT PARCEL</b> · Reach the yellow beacon to pick up the package';
  else if (m.state === 'carrying') ms.innerHTML = '<b>DELIVER</b> to the farm shed in the east field<br><span class="t" style="color:' + (m.t < 15 ? '#ff5a4a' : '#fff') + '">' + m.t.toFixed(1) + 's</span>';
  else ms.innerHTML = 'Free roam · <b>R</b>etry from the menu';
  // arrow
  const tgt = m.state === 'idle' ? PICK : m.state === 'carrying' ? DEST : null; const arrow = $('arrow');
  if (tgt) {
    arrow.style.display = ''; const bearing = Math.atan2(tgt.x - p.x, tgt.z - p.z); const camH = Math.atan2(camLook.x, camLook.z);
    const rel = camH - bearing; arrow.style.transform = 'rotate(' + rel + 'rad)';
    const d = Math.hypot(tgt.x - p.x, tgt.z - p.z); arrow.setAttribute('data-d', Math.round(d) + ' m');
    $('hint').classList.toggle('hidden', !(d < 30 && m.state === 'idle' && !player.car)); $('hint').textContent = 'Walk into the beacon';
  } else arrow.style.display = 'none';
  // car hint
  if (!player.car && G.started) { let near = false; for (const c of cars) if (Math.hypot(c.x - player.x, c.z - player.z) < 3.6) { near = true; break; } if (near) { $('hint').classList.remove('hidden'); $('hint').textContent = (isTouch ? 'Tap E' : 'Press E') + ' to get in'; } else if (!(tgt && Math.hypot(tgt.x - p.x, tgt.z - p.z) < 30 && m.state === 'idle')) $('hint').classList.add('hidden'); }
  else if (player.car) $('hint').classList.add('hidden');
  // minimap (north-up rotated to camera)
  const W = 190, sc = 0.85, camH = Math.atan2(camLook.x, camLook.z);
  mctx.save(); mctx.fillStyle = '#1c2a17'; mctx.fillRect(0, 0, W, W);
  mctx.beginPath(); mctx.arc(W / 2, W / 2, W / 2, 0, 7); mctx.clip();
  mctx.translate(W / 2, W / 2); mctx.rotate(camH - Math.PI); mctx.scale(sc, sc);
  mctx.drawImage(city.minimap, BOUNDS.x0 - p.x, BOUNDS.z0 - p.z);
  const dot = (x, z, r, col) => { mctx.fillStyle = col; mctx.beginPath(); mctx.arc(x - p.x, z - p.z, r, 0, 7); mctx.fill(); };
  for (const c of cars) if (c.police && c.ai) dot(c.x, c.z, 5, Math.floor(clock.elapsedTime * 4) % 2 ? '#ff3b30' : '#3b7bff');
  if (tgt) { let dx = tgt.x - p.x, dz = tgt.z - p.z; const d = Math.hypot(dx, dz), lim = (W / 2 - 8) / sc; if (d > lim) { dx *= lim / d; dz *= lim / d; } dot(p.x + dx, p.z + dz, 7, '#f4c430'); }
  mctx.restore();
  // player arrow
  mctx.save(); mctx.translate(W / 2, W / 2); const ph = player.car ? player.car.h : player.h; mctx.rotate(camH - ph);
  mctx.fillStyle = '#fff'; mctx.strokeStyle = '#000'; mctx.beginPath(); mctx.moveTo(0, -8); mctx.lineTo(6, 7); mctx.lineTo(0, 3); mctx.lineTo(-6, 7); mctx.closePath(); mctx.fill(); mctx.stroke(); mctx.restore();
  if (toastT && performance.now() > toastT) { toastT = 0; $('toast').style.opacity = 0; }
}
// arrow distance label
{ const a = $('arrow'); const lbl = document.createElement('div'); lbl.className = 'd'; lbl.style.cssText = 'position:absolute;left:50%;top:140px;transform:translateX(-50%);font:700 12px ui-monospace,monospace;text-shadow:0 1px 3px #000'; $('hud').appendChild(lbl);
  new MutationObserver(() => { lbl.textContent = a.style.display === 'none' ? '' : a.getAttribute('data-d'); }).observe(a, { attributes: true }); }

// ---------- player on foot ----------
function updatePlayerFoot(dt) {
  const a = axis();
  const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  let mx = fwd.x * a.f + right.x * a.s, mz = fwd.z * a.f + right.z * a.s; const l = Math.hypot(mx, mz);
  const spd = a.run ? 6.2 : 2.4;
  if (l > 0.05) { mx /= Math.max(1, l); mz /= Math.max(1, l); const th = Math.atan2(mx, mz); let d = th - player.h; d = Math.atan2(Math.sin(d), Math.cos(d)); player.h += d * Math.min(1, dt * 12); }
  const tvx = mx * spd, tvz = mz * spd; player.vx += (tvx - player.vx) * Math.min(1, dt * 10); player.vz += (tvz - player.vz) * Math.min(1, dt * 10);
  player.x += player.vx * dt; player.z += player.vz * dt;
  const res = world.collideCircle(player.x, player.z, 0.35); if (res) { player.x += res.nx * res.d; player.z += res.nz * res.d; }
  for (const c of cars) { // push out of cars (oriented box approx)
    const dx = player.x - c.x, dz = player.z - c.z; if (dx * dx + dz * dz > 12) continue;
    const fx = Math.sin(c.h), fz = Math.cos(c.h); const lf = dx * fx + dz * fz, ll = dx * fz - dz * fx;
    const hf = 2.35, hl = 0.95 + 0.3; if (Math.abs(lf) < hf + 0.3 && Math.abs(ll) < hl) { const pl = hl - Math.abs(ll), pf = hf + 0.3 - Math.abs(lf); if (pl < pf) { const s = Math.sign(ll) || 1; player.x += fz * s * pl; player.z += -fx * s * pl; } else { const s = Math.sign(lf) || 1; player.x += fx * s * pf; player.z += fz * s * pf; } }
  }
  player.x = Math.max(BOUNDS.x0 + 4, Math.min(BOUNDS.x1 - 4, player.x)); player.z = Math.max(BOUNDS.z0 + 4, Math.min(BOUNDS.z1 - 4, player.z));
  player.y = world.groundY(player.x, player.z);
  const sp = Math.hypot(player.vx, player.vz); player.phase += dt * sp * (a.run ? 2.1 : 3.4); player.swing = Math.min(0.9, sp * 0.16); player.armUp = 0;
  trample.stamp(player.x, player.z, 0.45, 150);
}
function updatePlayerCar(dt) {
  const c = player.car, a = axis();
  const fwdSpeed = c.speed || 0;
  c.inp.steer = Math.max(-1, Math.min(1, -a.s));
  if (a.f > 0.1) { c.inp.thr = Math.min(1, a.f); c.inp.brk = 0; }
  else if (a.f < -0.1) { c.inp.thr = 0; c.inp.brk = Math.min(1, -a.f); }
  else { c.inp.thr = 0; c.inp.brk = 0; }
  if (a.brake) { c.inp.brk = 1; c.inp.thr = 0; }
  c.inp.hb = a.hb ? 1 : 0;
  // the steering sign: positive steer turns left in our heading convention
  void fwdSpeed;
}

// ---------- camera ----------
const camLook = new THREE.Vector3(0, 0, -1);
const camPos = new THREE.Vector3(PICK.x, 5, PICK.z + 14), camTgt = new THREE.Vector3();
function updateCamera(dt) {
  const k = keys; if (k.KeyQ) { camYaw += dt * 2; lastLook = clock.elapsedTime; } if (k.KeyR) { camYaw -= dt * 2; lastLook = clock.elapsedTime; }
  let target, dist, height;
  if (player.car) {
    const c = player.car; const sp = Math.abs(c.speed || 0);
    target = new THREE.Vector3(c.x, c.y + 1.3, c.z);
    dist = [7.2, 10.5, 4.8][camDistIdx] + sp * 0.06; height = 0;
    // auto-recenter behind the car's velocity
    if (clock.elapsedTime - lastLook > 1.6) { const vh = sp > 3 ? Math.atan2(c.vx, c.vz) : c.h; const back = (c.speed || 0) < -2 ? vh : vh + Math.PI; let d = back - camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); camYaw += d * Math.min(1, dt * 3.5); camPitch += (0.22 - camPitch) * Math.min(1, dt * 2); }
  } else {
    target = new THREE.Vector3(player.x, player.y + 1.55, player.z); dist = [4.6, 7, 3][camDistIdx]; height = 0;
  }
  const dir = new THREE.Vector3(Math.sin(camYaw) * Math.cos(camPitch), Math.sin(camPitch), Math.cos(camYaw) * Math.cos(camPitch));
  // collision: shorten if a building is in the way
  let dd = dist; for (let s = 0.5; s <= dist; s += 0.5) { const q = target.clone().addScaledVector(dir, s); if (world.solidAt(q.x, q.y, q.z)) { dd = Math.max(1.2, s - 0.6); break; } }
  const want = target.clone().addScaledVector(dir, dd); want.y = Math.max(want.y, world.groundY(want.x, want.z) + 0.4);
  camPos.lerp(want, Math.min(1, dt * (player.car ? 9 : 14)));
  camTgt.lerp(target, Math.min(1, dt * 20));
  camera.position.copy(camPos); camera.lookAt(camTgt);
  camLook.subVectors(camTgt, camPos).setY(0).normalize();
  const fovT = 62 + (player.car ? Math.min(14, Math.abs(player.car.speed || 0) * 0.3) : 0); camera.fov += (fovT - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix();
}

// ---------- skids ----------
const _m = new THREE.Matrix4();
function updateSkids(c) {
  const drifting = c.slip > 3.5 || (c.inp.hb && Math.abs(c.speed) > 6) || (c.inp.brk > 0.8 && c.speed > 14);
  const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = Math.cos(c.h), rz = -Math.sin(c.h);
  for (let w = 0; w < 2; w++) {
    const s = w ? 1 : -1; const px = c.x - fx * 1.42 + rx * 0.8 * s, pz = c.z - fz * 1.42 + rz * 0.8 * s;
    trample.stamp(px, pz, 0.45, 255); trample.stamp(c.x + fx * 1.42 + rx * 0.8 * s, c.z + fz * 1.42 + rz * 0.8 * s, 0.45, 255);
    const prev = skidPrev[w];
    if (drifting && prev) {
      const dx = px - prev[0], dz = pz - prev[1], len = Math.hypot(dx, dz);
      if (len > 0.05 && len < 3) { _m.makeRotationY(Math.atan2(dx, dz)); _m.scale(new THREE.Vector3(1, 1, len)); _m.setPosition((px + prev[0]) / 2, c.y + 0.02 + world.groundY(px, pz) * 0, (pz + prev[1]) / 2); skids.setMatrixAt(skidI, _m); skidI = (skidI + 1) % SKID_MAX; skids.count = Math.min(SKID_MAX, skids.count + 1); skids.instanceMatrix.needsUpdate = true; }
    }
    skidPrev[w] = drifting ? [px, pz] : null;
  }
}

// ---------- main loop ----------
const clock = { elapsedTime: 0, last: performance.now(), getDelta() { const n = performance.now(), d = (n - this.last) / 1000; this.last = n; this.elapsedTime += d; return d; } };
const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
let fpsAcc = 0, fpsN = 0, fps = 0, envT = 0;
function onImpact(a, b, v) {
  const pc = player.car;
  if (a === pc || b === pc) {
    const o = a === pc ? b : a; sfx.crash(v / 12);
    if (o.lastHit < clock.elapsedTime - 0.8) { o.lastHit = clock.elapsedTime; const psp = Math.hypot(pc.vx, pc.vz); if (psp > 6) { if (o.police) addHeat(1.2); else if (o.ai) addHeat(0.5); else if (v > 6) addHeat(0.25); } }
  }
}
function frame() {
  requestAnimationFrame(frame);
  const rawDt = clock.getDelta(); let dt = Math.min(0.05, rawDt); const t = clock.elapsedTime;
  fpsAcc += rawDt; fpsN++; if (fpsAcc > 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; $('fps').textContent = Math.round(fps) + ' fps · ' + GLVER + ' · ' + quality; }
  simulate(dt, t);
  render(dt, t);
}
function simulate(dt, t) {
  if (!G.paused) {
    if (G.cycle) { G.timeOfDay = (G.timeOfDay + dt / 30) % 24; }
    // sub-step physics for stability
    const steps = dt > 0.025 ? 2 : 1, h = dt / steps;
    for (let s = 0; s < steps; s++) {
      if (player.car) updatePlayerCar(h); else updatePlayerFoot(h);
      for (const c of cars) {
        if (c.ai) driveAI(c, h, G, R);
        else if (c !== player.car) { c.inp.thr = 0; c.inp.brk = 0; c.inp.hb = 1; c.inp.steer = 0; }
        const hit = stepCar(c, h, world);
        if (c === player.car && hit > 3) { sfx.crash(hit / 15); }
      }
      collideCars(cars, onImpact);
    }
    peds.update(dt, G);
    updateHeat(dt);
    updateMission(dt);
    if (player.car) { updateSkids(player.car); sfx.engine(true, player.car.speed || 0, player.car.inp.thr); } else sfx.engine(false, 0, 0);
    for (const c of cars) if (c.ai && c.ai.honk) { c.ai.honk = 0; if (Math.hypot(c.x - G.playerPos().x, c.z - G.playerPos().z) < 25) sfx.horn(t); }
    trample.update(dt);
  }
}
function render(dt, t) {
  // visuals
  envT += dt; if (G.cycle && envT > 0.5) { envT = 0; updateSky(false); }
  updateCamera(dt);
  const pc = player.car;
  if (pc) { const fx = Math.sin(pc.h), fz = Math.cos(pc.h); headLight.position.set(pc.x + fx * 2.2, 0.8, pc.z + fz * 2.2); headLight.target.position.set(pc.x + fx * 20, 0, pc.z + fz * 20); } else headLight.intensity = 0;
  if (pc && G.night > 0.1) headLight.intensity = G.night * 220;
  carR.update(cars, t);
  humans.update([player.car ? { ...player, hidden: true } : player, ...peds.list]);
  ring.rotation.y += dt; beacon.material.opacity = (0.22 + G.night * 0.25) * (0.8 + Math.sin(t * 3) * 0.2);
  // sun shadow follows the camera focus, snapped to texels
  const focus = camTgt; const ms = sun.shadow.mapSize.x, texel = (2 * shadowRange) / ms;
  const lightDir = sunDir.y > 0 ? sunDir : sunDir.clone().negate();
  const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
  sun.target.position.set(fx, 0, fz); sun.position.set(fx + lightDir.x * 250, lightDir.y * 250 + 0.1, fz + lightDir.z * 250);
  sky.position.copy(camera.position);
  // grass
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); frustum.setFromProjectionMatrix(pv);
  grass.uniforms.uSunView.value.copy(lightDir).transformDirection(camera.matrixWorldInverse);
  grass.update(camera, frustum, t);
  if (!G.paused || !G.started) drawHUD(dt);
  if (composer) composer.render(dt); else renderer.render(scene, camera);
}

// ---------- menus ----------
function togglePause() {
  if (!G.started || !$('result').classList.contains('hidden')) return;
  G.paused = !G.paused; $('pause').classList.toggle('hidden', !G.paused);
  $('tod2').value = G.timeOfDay; $('cyc').checked = G.cycle; $('q2').value = quality;
  if (G.paused) document.exitPointerLock?.();
}
$('resume').onclick = togglePause;
$('q').onchange = (e) => applyQuality(e.target.value); $('q2').onchange = (e) => applyQuality(e.target.value);
$('tod').oninput = (e) => { G.timeOfDay = +e.target.value; updateSky(true); };
$('tod2').oninput = (e) => { G.timeOfDay = +e.target.value; updateSky(true); };
$('cyc').onchange = (e) => { G.cycle = e.target.checked; };
$('gear').onclick = () => togglePause();
function start() {
  sfx.init(); G.started = true; G.paused = false;
  $('title').classList.add('hidden'); $('hud').classList.remove('hidden'); if (isTouch) $('touch').classList.remove('hidden');
  resetMission(); camYaw = Math.PI;
}
$('start').onclick = start;

applyQuality(quality);
updateSky(true);
resetMission();
// title-screen camera: slow orbit over the park/field edge
camYaw = 2.4; camPitch = 0.12;
frame();

// test/automation hooks
window.__groket = {
  G, cars, player, peds, glVersion: GLVER, start, toggleCar, retry, get fps() { return fps; }, get grassDrawn() { return grass.drawn; },
  setTime(h) { G.timeOfDay = h; updateSky(true); }, setQuality: applyQuality, addHeat,
  teleport(x, z, h = 0) { if (player.car) { player.car.x = x; player.car.z = z; player.car.h = h; player.car.vx = player.car.vz = 0; } else { player.x = x; player.z = z; player.h = h; } camYaw = h + Math.PI; camPos.set(x - Math.sin(h) * 6, 4, z - Math.cos(h) * 6); camTgt.set(x, 1.5, z); },
  look(yaw, pitch) { camYaw = yaw; camPitch = pitch; lastLook = clock.elapsedTime + 1e6; },
  info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }; },
  PICK, DEST, scene, city,
  sim(sec) { const h = 1 / 60; for (let i = 0; i < sec * 60; i++) { clock.elapsedTime += h; simulate(h, clock.elapsedTime); updateCamera(h); } },
  keys,
};

// pwr-loop-3d web viewer: orbit view of the primary loop and replay of one loop of the molecule.
// Frames: data files are in the Blender frame (z up); three.js is y up: (x, y, z) -> (x, z, -y). The glTF exporter does the same.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

window.__pwrStarted = true; // read by the inline guard in index.html

const THREE_VERSION = '0.170.0';
const DRACO_PATH = `https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/libs/draco/gltf/`;
const PARAMS = new URLSearchParams(location.search);
const IS_COARSE = window.matchMedia('(pointer: coarse)').matches;
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX_PIXEL_RATIO = 2;
const FOV = 32;
const TRAIL_POINTS = 110;
const TRAIL_SECONDS = 0.7;        // length of the comet trail, in simulated seconds
const SPEEDS = [0.25, 0.5, 1, 2];
const FOLLOW_TAU = 0.1;           // s, smoothing time constant of the follow camera at x1 (divided by the speed above x1)
const FOLLOW_DISTANCE = 17;       // m, camera distance when the follow mode is switched on from far away
const GAMMA_SECONDS = 1.0;        // life of the gamma shell, simulated seconds
const FLASH_SECONDS = 0.55;       // life of the birth / decay flash, simulated seconds
const GAMMA_RADIUS = 7.0;         // m, final radius of the gamma shell

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const NBSP = ' ';
const fr = (v, d = 1) => v.toFixed(d).replace('.', ',');
const toThree = (x, y, z) => new THREE.Vector3(x, z, -y);

// ---------------------------------------------------------------- loader and fatal errors

const loaderEl = $('loader');
const loaderFill = $('loader-fill');
const loaderText = $('loader-text');

function setProgress(ratio) {
  const bar = loaderFill.parentElement;
  if (ratio == null) { bar.classList.add('is-indeterminate'); return; }
  bar.classList.remove('is-indeterminate');
  loaderFill.style.width = `${Math.round(clamp(ratio, 0, 1) * 100)}%`;
}
function fatal(message) {
  loaderFill.parentElement.style.visibility = 'hidden';
  loaderText.textContent = message;
  loaderEl.classList.remove('is-done');
}
async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------- temperature colors (OKLCH between the palette stops)

const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const linToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}
function rgbToLch(rgb) {
  const [r, g, b] = rgb.map(srgbToLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  return [L, Math.hypot(a, bb), Math.atan2(bb, a)];
}
function lchToRgb([L, C, h]) {
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
  return lin.map((c) => clamp(linToSrgb(clamp(c, 0, 1)), 0, 1));
}
/** 256-entry table of sRGB triplets for t in [0, 1] along the palette stops. */
function makeTempLut(stops) {
  const lch = stops.map(([pos, hex]) => [pos, rgbToLch(hexToRgb(hex))]);
  const lut = [];
  for (let i = 0; i < 256; i++) {
    const u = i / 255;
    let k = 0;
    while (k < lch.length - 2 && u > lch[k + 1][0]) k++;
    const [p0, c0] = lch[k];
    const [p1, c1] = lch[k + 1];
    const f = clamp((u - p0) / (p1 - p0), 0, 1);
    let dh = c1[2] - c0[2];
    if (dh > Math.PI) dh -= 2 * Math.PI;
    if (dh < -Math.PI) dh += 2 * Math.PI;
    lut.push(lchToRgb([c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f, c0[2] + dh * f]));
  }
  return lut;
}

// ---------------------------------------------------------------- shaders

const POINT_VERT = `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPx;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPx;
  }`;
const POINT_FRAG = `
  uniform float uSoft;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = (1.0 - smoothstep(uSoft, 1.0, d)) * vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor, a);
    #include <colorspace_fragment>
  }`;
const SHELL_VERT = `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const SHELL_FRAG = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float rim = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float a = pow(rim, 3.6) * uOpacity;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`;

function makePointMaterial({ additive, soft, px }) {
  return new THREE.ShaderMaterial({
    uniforms: { uPx: { value: px }, uSoft: { value: soft } },
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
  });
}

// ---------------------------------------------------------------- main

async function main() {
  await Promise.race([document.fonts ? document.fonts.load('600 14px Inter') : Promise.resolve(), new Promise((r) => setTimeout(r, 1500))]);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch (err) {
    fatal('Votre navigateur ne sait pas afficher la 3D. Essayez Safari ou Chrome.');
    return;
  }
  let pixelRatio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.0;
  $('stage').appendChild(renderer.domElement);

  const [meta, mp, sl] = await Promise.all([
    fetchJSON('viewer.json'),
    fetchJSON('molecule_path.json'),
    fetchJSON('streamlines.json'),
  ]);
  if (meta.version !== 1) throw new Error(`Unsupported viewer.json version ${meta.version}`);
  const pal = meta.palette;
  const [tMin, tMax] = pal.temperature_range_c;
  const lut = makeTempLut(pal.temperature_stops);
  const tempRgb = (tc) => lut[Math.round(clamp((tc - tMin) / (tMax - tMin), 0, 1) * 255)];
  const linColor = (rgb) => new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace); // stored in the linear working space
  const hexColor = (hex) => new THREE.Color(hex);

  // temperature legend
  $('legend-bar').style.background = `linear-gradient(90deg, ${lut.filter((_, i) => i % 16 === 0 || i === 255).map((c, i, a) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')}) ${Math.round((i / (a.length - 1)) * 100)}%`).join(', ')})`;

  // ------------------------------------------------------------ scene, camera, lights

  const scene = new THREE.Scene();
  scene.background = hexColor(pal.background);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;
  const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.2, 600);

  const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
  const rimA = new THREE.DirectionalLight(0xbfd2ff, 1.5);
  const rimB = new THREE.DirectionalLight(0xbfd2ff, 1.5);
  scene.add(key, key.target, rimA, rimA.target, rimB, rimB.target, new THREE.HemisphereLight(0x8fa4c8, 0x10141c, 0.35));

  // ------------------------------------------------------------ the model

  loaderText.textContent = 'Chargement de la maquette 3D';
  const draco = new DRACOLoader();
  draco.setDecoderPath(DRACO_PATH);
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(draco);
  const gltf = await new Promise((resolve, reject) => {
    gltfLoader.load('scene.glb', resolve, (e) => {
      if (e.lengthComputable && e.total > 0) setProgress((e.loaded / e.total) * 0.9);
      else setProgress(null);
    }, reject);
  });
  draco.dispose();
  setProgress(0.95);
  loaderText.textContent = 'Construction de la scène';
  await new Promise((r) => setTimeout(r, 20));
  const model = gltf.scene;
  scene.add(model);

  const core = meta.core;
  model.traverse((o) => {
    if (!o.isMesh) return;
    const name = (o.userData && o.userData.name) || o.name;
    const mat = o.material;
    if (name.startsWith('cherenkov')) {
      // glow of the core: faint additive blue volume
      o.material = new THREE.MeshBasicMaterial({ color: hexColor(pal.cherenkov), transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      o.renderOrder = 3;
      return;
    }
    if (name === 'fuel' && core) {
      // spacer grids: lighter bands every `pitch` meters inside the active height (same rule as the Blender material)
      const grid = new THREE.Color(pal.spacer_grid);
      mat.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWorldY;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorldY = (modelMatrix * vec4(transformed, 1.0)).y;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWorldY;')
          .replace('#include <color_fragment>', `#include <color_fragment>
            float bandF = fract((vWorldY - ${core.first.toFixed(4)}) / ${core.pitch.toFixed(4)});
            float inBand = step(bandF, ${core.band.toFixed(4)}) * step(${core.z0.toFixed(4)}, vWorldY) * step(vWorldY, ${core.z1.toFixed(4)});
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${grid.r.toFixed(4)}, ${grid.g.toFixed(4)}, ${grid.b.toFixed(4)}), inBand);`);
      };
    }
  });
  const modelBox = new THREE.Box3();
  model.traverse((o) => { if (o.isMesh && !(o.userData.name || o.name).startsWith('cherenkov')) modelBox.expandByObject(o); });

  // ------------------------------------------------------------ molecule path

  const col = Object.fromEntries(mp.columns.map((c, i) => [c, i]));
  const N = mp.samples.length;
  const loopT = mp.loop_time_s;
  const S_T = new Float32Array(N), S_P = new Float32Array(N * 3), S_TEMP = new Float32Array(N), S_SPEED = new Float32Array(N);
  const S_SEG = new Uint8Array(N), S_STATE = new Uint8Array(N);
  mp.samples.forEach((r, i) => {
    S_T[i] = r[col.t_s];
    const p = toThree(r[col.x], r[col.y], r[col.z]);
    S_P[i * 3] = p.x; S_P[i * 3 + 1] = p.y; S_P[i * 3 + 2] = p.z;
    S_TEMP[i] = r[col.temp_c]; S_SPEED[i] = r[col.speed_ms];
    S_SEG[i] = r[col.segment_index]; S_STATE[i] = r[col.state];
  });
  const events = Object.fromEntries(mp.events.map((e) => [e.name, e]));
  const tBirth = events.n16_birth.t_s;
  const tDecay = events.n16_decay.t_s;

  const sample = { pos: new THREE.Vector3(), temp: 0, speed: 0, seg: 0, state: 0 };
  /** Fills `sample` with the molecule state at simulated time t (wraps around the loop). */
  function sampleAt(t, out = sample) {
    let u = t % loopT;
    if (u < 0) u += loopT;
    let i = Math.min(N - 1, Math.floor(u / (S_T[1] - S_T[0])));
    while (i > 0 && S_T[i] > u) i--;
    while (i < N - 1 && S_T[i + 1] <= u) i++;
    const j = (i + 1) % N;
    const tj = j === 0 ? loopT : S_T[j];
    const f = clamp((u - S_T[i]) / (tj - S_T[i]), 0, 1);
    out.pos.set(
      S_P[i * 3] + (S_P[j * 3] - S_P[i * 3]) * f,
      S_P[i * 3 + 1] + (S_P[j * 3 + 1] - S_P[i * 3 + 1]) * f,
      S_P[i * 3 + 2] + (S_P[j * 3 + 2] - S_P[i * 3 + 2]) * f);
    out.temp = S_TEMP[i] + (S_TEMP[j] - S_TEMP[i]) * f;
    out.speed = S_SPEED[i] + (S_SPEED[j] - S_SPEED[i]) * f;
    const near = f < 0.5 ? i : j;
    out.seg = S_SEG[near];
    out.state = S_STATE[near];
    return out;
  }

  // ------------------------------------------------------------ streamlines

  let cfdLines;
  {
    const pos = [], colors = [];
    const dim = 0.62;
    for (const ln of sl.lines) {
      const n = ln.t.length;
      for (let i = 0; i < n - 1; i++) {
        for (const k of [i, i + 1]) {
          const p = toThree(ln.p[k * 3], ln.p[k * 3 + 1], ln.p[k * 3 + 2]);
          pos.push(p.x, p.y, p.z);
          const c = linColor(tempRgb(ln.t[k]));
          colors.push(c.r * dim, c.g * dim, c.b * dim);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    cfdLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false }));
    cfdLines.renderOrder = 5;
    cfdLines.frustumCulled = false;
    scene.add(cfdLines);
  }

  // ------------------------------------------------------------ molecule, trail, gamma shell

  const molecule = new THREE.Group();
  scene.add(molecule);
  const coreColor = linColor(hexToRgb(pal.molecule));
  const magenta = linColor(hexToRgb(pal.n16_event));
  const headPx = IS_COARSE ? 15 : 13;

  // two draws (own blending each): a wide additive glow and a solid dot, both one point at the group origin
  const makeHeadGeo = (alpha) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute([1, 1, 1], 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute([headPx], 1));
    g.setAttribute('aAlpha', new THREE.Float32BufferAttribute([alpha], 1));
    return g;
  };
  const glowGeo = makeHeadGeo(0.55);
  const dotGeo = makeHeadGeo(1);
  const glow = new THREE.Points(glowGeo, makePointMaterial({ additive: true, soft: 0.0, px: pixelRatio }));
  const dot = new THREE.Points(dotGeo, makePointMaterial({ additive: false, soft: 0.82, px: pixelRatio }));
  for (const [pts, order] of [[glow, 20], [dot, 22]]) { pts.frustumCulled = false; pts.renderOrder = order; molecule.add(pts); }

  const trailGeo = new THREE.BufferGeometry();
  const trailPos = new Float32Array(TRAIL_POINTS * 3);
  const trailCol = new Float32Array(TRAIL_POINTS * 3);
  const trailSize = new Float32Array(TRAIL_POINTS);
  const trailAlpha = new Float32Array(TRAIL_POINTS);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('aColor', new THREE.BufferAttribute(trailCol, 3));
  trailGeo.setAttribute('aSize', new THREE.BufferAttribute(trailSize, 1));
  trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlpha, 1));
  const trailMat = makePointMaterial({ additive: false, soft: 0.5, px: pixelRatio });
  const trail = new THREE.Points(trailGeo, trailMat);
  trail.frustumCulled = false;
  trail.renderOrder = 18;
  scene.add(trail);
  const tmpSample = { pos: new THREE.Vector3(), temp: 0, speed: 0, seg: 0, state: 0 };
  for (let k = 0; k < TRAIL_POINTS; k++) {
    const f = k / (TRAIL_POINTS - 1);
    trailSize[k] = headPx * (0.62 - 0.24 * f);
    trailAlpha[k] = Math.pow(1 - f, 1.4) * 0.9;
  }

  const shellMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: magenta.clone() }, uOpacity: { value: 0 } },
    vertexShader: SHELL_VERT,
    fragmentShader: SHELL_FRAG,
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  });
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), shellMat);
  shell.renderOrder = 15;
  shell.visible = false;
  scene.add(shell);

  const decayPos = sampleAt(tDecay, { pos: new THREE.Vector3(), temp: 0, speed: 0, seg: 0, state: 0 }).pos.clone();
  const flashAt = (t, te) => {
    let d = (t - te) % loopT;
    if (d < 0) d += loopT;
    return d < FLASH_SECONDS ? 1 - d / FLASH_SECONDS : 0;
  };
  const gammaAt = (t) => {
    let d = (t - tDecay) % loopT;
    if (d < 0) d += loopT;
    return d < GAMMA_SECONDS ? d / GAMMA_SECONDS : -1;
  };

  function updateMolecule(t) {
    sampleAt(t);
    molecule.position.copy(sample.pos);
    const n16 = sample.state === 1;
    const flash = Math.max(flashAt(t, tBirth), flashAt(t, tDecay));
    const base = n16 ? magenta : coreColor;
    const gcol = glowGeo.attributes.aColor.array;
    const dcol = dotGeo.attributes.aColor.array;
    const glowTint = n16 ? magenta : tempColorLinear(sample.temp);
    gcol[0] = glowTint.r; gcol[1] = glowTint.g; gcol[2] = glowTint.b;
    dcol[0] = base.r; dcol[1] = base.g; dcol[2] = base.b;
    glowGeo.attributes.aColor.needsUpdate = true;
    dotGeo.attributes.aColor.needsUpdate = true;
    glowGeo.attributes.aSize.array[0] = headPx * (3.4 + 6 * flash);
    glowGeo.attributes.aAlpha.array[0] = 0.55 + 0.45 * flash;
    glowGeo.attributes.aSize.needsUpdate = true;
    glowGeo.attributes.aAlpha.needsUpdate = true;
    dotGeo.attributes.aSize.array[0] = headPx * (1 + 0.7 * flash);
    dotGeo.attributes.aAlpha.array[0] = 1;
    dotGeo.attributes.aSize.needsUpdate = true;
    dotGeo.attributes.aAlpha.needsUpdate = true;
    if (flash > 0) {
      // the flash is magenta whatever the state at that instant
      dcol[0] = magenta.r * flash + base.r * (1 - flash); dcol[1] = magenta.g * flash + base.g * (1 - flash); dcol[2] = magenta.b * flash + base.b * (1 - flash);
      gcol[0] = magenta.r; gcol[1] = magenta.g; gcol[2] = magenta.b;
    }
    // trail
    for (let k = 0; k < TRAIL_POINTS; k++) {
      sampleAt(t - (k / (TRAIL_POINTS - 1)) * TRAIL_SECONDS, tmpSample);
      trailPos[k * 3] = tmpSample.pos.x; trailPos[k * 3 + 1] = tmpSample.pos.y; trailPos[k * 3 + 2] = tmpSample.pos.z;
      const c = tmpSample.state === 1 ? magenta : tempColorLinear(tmpSample.temp);
      trailCol[k * 3] = c.r; trailCol[k * 3 + 1] = c.g; trailCol[k * 3 + 2] = c.b;
    }
    // the trail positions are absolute: the trail lives in the scene, not in the molecule group
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.aColor.needsUpdate = true;
    trailGeo.attributes.aSize.needsUpdate = true;
    trailGeo.attributes.aAlpha.needsUpdate = true;
    // gamma shell
    const g = gammaAt(t);
    if (g >= 0) {
      shell.visible = true;
      shell.position.copy(decayPos);
      shell.scale.setScalar(0.3 + GAMMA_RADIUS * Math.pow(g, 0.7));
      shellMat.uniforms.uOpacity.value = 0.9 * Math.pow(1 - g, 1.6);
    } else {
      shell.visible = false;
    }
  }
  const tempColorCache = Array.from({ length: 256 }, (_, i) => linColor(lut[i]));
  function tempColorLinear(tc) { return tempColorCache[Math.round(clamp((tc - tMin) / (tMax - tMin), 0, 1) * 255)]; }

  // ------------------------------------------------------------ controls and cameras

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.rotateSpeed = IS_COARSE ? 0.7 : 0.9;
  controls.zoomSpeed = 0.9;
  controls.screenSpacePanning = true;
  controls.minDistance = 2;
  controls.maxDistance = 140;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  const ov = meta.camera_overview || { target: [6.2, -2, 8.4], az: -82, el: 52, dist: 57 };
  const homeTarget = toThree(...ov.target);
  const azR = THREE.MathUtils.degToRad(ov.az);
  const elR = THREE.MathUtils.degToRad(ov.el);
  const homeDir = toThree(Math.cos(azR) * Math.cos(elR), Math.sin(azR) * Math.cos(elR), Math.sin(elR)).normalize();

  /** Overview distance that fits the loop (about 16 m wide, 25 m tall once seen from the overview angle) in the current aspect ratio. */
  function homeDistance() {
    const half = Math.tan(THREE.MathUtils.degToRad(FOV) / 2);
    const aspect = camera.aspect;
    const portrait = aspect < 0.9;
    const needH = (portrait ? 30 : 25) / (2 * half);   // the panels cover part of the screen on a phone
    const needW = 18 / (2 * half * aspect);
    return Math.max(needH, needW);
  }
  function homePose() {
    const d = homeDistance();
    const target = homeTarget.clone();
    if (camera.aspect < 0.9) {
      // phone: the title and the controls take more room at the bottom than at the top, move the loop up a little
      const up = new THREE.Vector3(0, 1, 0).addScaledVector(homeDir, -homeDir.y).normalize();
      target.addScaledVector(up, -0.05 * 2 * d * Math.tan(THREE.MathUtils.degToRad(FOV) / 2));
    }
    return { target, position: target.clone().addScaledVector(homeDir, d) };
  }
  const initial = homePose();
  camera.position.copy(initial.position);
  controls.target.copy(initial.target);
  controls.update();

  let tween = null;
  function flyTo(position, target, duration = 1.1) {
    const from = camera.position.clone().sub(controls.target);
    const to = position.clone().sub(target);
    tween = {
      t: 0, duration,
      fromTarget: controls.target.clone(), toTarget: target.clone(),
      fromSph: new THREE.Spherical().setFromVector3(from), toSph: new THREE.Spherical().setFromVector3(to),
    };
    let dTheta = tween.toSph.theta - tween.fromSph.theta;
    if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    tween.dTheta = dTheta;
  }
  const _sph = new THREE.Spherical();
  function stepTween(dt) {
    if (!tween) return false;
    tween.t += dt;
    const u = clamp(tween.t / tween.duration, 0, 1);
    const e = u * u * (3 - 2 * u);
    controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
    _sph.radius = tween.fromSph.radius + (tween.toSph.radius - tween.fromSph.radius) * e;
    _sph.phi = tween.fromSph.phi + (tween.toSph.phi - tween.fromSph.phi) * e;
    _sph.theta = tween.fromSph.theta + tween.dTheta * e;
    camera.position.setFromSpherical(_sph).add(controls.target);
    camera.lookAt(controls.target);
    if (u >= 1) tween = null;
    return true;
  }

  // ------------------------------------------------------------ state

  const state = {
    t: clamp(parseFloat(PARAMS.get('t') || '0') || 0, 0, loopT - 1e-3),
    playing: PARAMS.get('paused') !== '1' && !REDUCED_MOTION,
    speed: SPEEDS.includes(parseFloat(PARAMS.get('speed'))) ? parseFloat(PARAMS.get('speed')) : 1,
    follow: false,
    followEngage: 0,   // seconds since the follow mode was switched on (distance easing during the first moments)
    scrubbing: false,
    cfd: PARAMS.get('cfd') !== '0',
  };
  let dirty = true;
  const requestRender = () => { dirty = true; };
  controls.addEventListener('change', requestRender);
  controls.addEventListener('start', () => { tween = null; hideHint(); });

  // ------------------------------------------------------------ UI

  const els = {
    follow: $('btn-follow'), home: $('btn-home'), cfd: $('btn-cfd'), about: $('btn-about'),
    play: $('btn-play'), seek: $('seek'), ticks: $('ticks'),
    marker: $('legend-marker'), seg: $('live-seg'), stateChip: $('live-state'), time: $('live-time'), temp: $('live-temp'), speed: $('live-speed'),
    event: $('event'), eventText: $('event-text'), hint: $('hint'), hud: $('hud'), bottom: $('bottom'),
    sheet: $('about'),
  };
  const segLabels = mp.segments.map((s) => s.label_fr);

  function hideHint() { els.hint.classList.remove('is-on'); }
  setTimeout(hideHint, 9000);

  els.seek.max = String(loopT);
  els.seek.step = '0.01';
  for (const [name, ev] of Object.entries(events)) {
    const tick = document.createElement('div');
    tick.className = 'tick';
    tick.style.setProperty('--f', String(ev.t_s / loopT));
    tick.title = ev.label_fr;
    els.ticks.appendChild(tick);
  }

  function setPlaying(on) {
    state.playing = on;
    els.play.classList.toggle('is-playing', on);
    els.play.setAttribute('aria-label', on ? 'Pause' : 'Lecture');
    requestRender();
  }
  els.play.addEventListener('click', () => setPlaying(!state.playing));
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && els.sheet.hidden && e.target === document.body) { e.preventDefault(); setPlaying(!state.playing); }
  });

  els.seek.addEventListener('pointerdown', () => { state.scrubbing = true; hideHint(); });
  const endScrub = () => { if (state.scrubbing) { state.scrubbing = false; } };
  addEventListener('pointerup', endScrub);
  addEventListener('pointercancel', endScrub);
  els.seek.addEventListener('input', () => { state.t = clamp(parseFloat(els.seek.value), 0, loopT - 1e-3); requestRender(); });

  for (const btn of document.querySelectorAll('.speeds button')) {
    btn.addEventListener('click', () => setSpeed(parseFloat(btn.dataset.speed)));
  }
  function setSpeed(v) {
    state.speed = v;
    for (const btn of document.querySelectorAll('.speeds button')) btn.classList.toggle('is-on', parseFloat(btn.dataset.speed) === v);
  }
  setSpeed(state.speed);

  function setCfd(on) {
    state.cfd = on;
    cfdLines.visible = on;
    els.cfd.setAttribute('aria-pressed', String(on));
    requestRender();
  }
  els.cfd.addEventListener('click', () => setCfd(!state.cfd));
  setCfd(state.cfd);

  function setFollow(on) {
    state.follow = on;
    state.followEngage = 0;
    els.follow.setAttribute('aria-pressed', String(on));
    controls.enablePan = !on;
    tween = null;
    requestRender();
  }
  els.follow.addEventListener('click', () => setFollow(!state.follow));
  els.home.addEventListener('click', () => {
    setFollow(false);
    const p = homePose();
    flyTo(p.position, p.target, 1.2);
    requestRender();
  });

  els.about.addEventListener('click', () => { els.sheet.hidden = false; });
  $('about-close').addEventListener('click', () => { els.sheet.hidden = true; });
  els.sheet.addEventListener('click', (e) => { if (e.target === els.sheet) els.sheet.hidden = true; });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') els.sheet.hidden = true; });

  // about panel numbers and links
  const loopInfo = meta.loop;
  $('about-loop').textContent = String(Math.round(loopInfo.loop_time_s));
  $('about-tcold').textContent = String(Math.round(loopInfo.t_cold_c));
  $('about-thot').textContent = String(Math.round(loopInfo.t_hot_c));
  $('about-flow').textContent = fr(loopInfo.mass_flow_loop_kg_s / 1000, 1);
  $('about-n16').textContent = String(Math.round((loopInfo.n16_fraction_remaining.sg_inlet || 0.88) * 100));
  const srcList = $('about-sources');
  for (const s of meta.sources || []) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = s.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = s.title;
    li.appendChild(a);
    srcList.appendChild(li);
  }
  if (meta.video && meta.video.file) {
    $('about-video').hidden = false;
    $('about-video-link').href = meta.video.file;
  }

  let lastUi = '';
  let eventShownFor = null;
  function updateUi(t) {
    const segText = segLabels[sample.seg] || '';
    const n16 = sample.state === 1;
    const timeText = `${fr(t, 1)}${NBSP}s`;
    const tempText = `${Math.round(sample.temp)}${NBSP}°C`;
    const speedText = `${fr(sample.speed, 1)}${NBSP}m/s`;
    const sig = `${segText}|${timeText}|${tempText}|${speedText}|${n16}`;
    if (sig !== lastUi) {
      lastUi = sig;
      els.seg.textContent = segText.charAt(0).toUpperCase() + segText.slice(1);
      els.time.textContent = timeText;
      els.temp.textContent = tempText;
      els.speed.textContent = speedText;
      els.marker.style.left = `${clamp((sample.temp - tMin) / (tMax - tMin), 0, 1) * 100}%`;
      els.stateChip.textContent = n16 ? 'Azote 16' : 'Eau · oxygène 16';
      els.stateChip.classList.toggle('is-n16', n16);
      if (!state.scrubbing) els.seek.value = String(t);
    }
    // event captions
    const win = Math.max(3 * state.speed, 1.5);
    let active = null;
    for (const ev of mp.events) {
      const d = t - ev.t_s;
      if (d >= 0 && d < win) active = ev;
    }
    const name = active ? active.name : null;
    if (name !== eventShownFor) {
      eventShownFor = name;
      els.event.hidden = !active;
      if (active) els.eventText.textContent = active.label_fr;
      layoutHint();
    }
  }
  function layoutHint() {
    document.documentElement.style.setProperty('--bottom-h', `${els.bottom.offsetHeight + 12}px`);
  }

  // ------------------------------------------------------------ follow camera

  const _desired = new THREE.Vector3();
  const _ahead = { pos: new THREE.Vector3(), temp: 0, speed: 0, seg: 0, state: 0 };
  const _up = new THREE.Vector3();
  const _ndc = new THREE.Vector3();
  function stepFollow(dt) {
    state.followEngage += dt;
    const rate = state.playing && !state.scrubbing ? state.speed : 0;
    const tau = state.followEngage < 1.2 ? 0.35 : FOLLOW_TAU / Math.max(1, state.speed);
    // look ahead by tau seconds of motion so that the steady-state lag of the smoothing cancels out
    sampleAt(state.t + rate * tau, _ahead);
    const dist = camera.position.distanceTo(controls.target);
    const halfH = dist * Math.tan(THREE.MathUtils.degToRad(FOV) / 2);
    const portrait = camera.aspect < 0.9;
    _up.setFromMatrixColumn(camera.matrixWorld, 1);
    _desired.copy(_ahead.pos).addScaledVector(_up, -(portrait ? 0.2 : 0.06) * halfH);
    const k = 1 - Math.exp(-dt / tau);
    const delta = _desired.clone().sub(controls.target).multiplyScalar(k);
    controls.target.add(delta);
    camera.position.add(delta);
    // ease the distance down to a close view during the first seconds
    if (state.followEngage < 2.0 && dist > FOLLOW_DISTANCE) {
      const newDist = dist + (FOLLOW_DISTANCE - dist) * (1 - Math.exp(-dt / 0.6));
      camera.position.sub(controls.target).setLength(newDist).add(controls.target);
    }
    // safety net: if the molecule drifts toward the screen edge or under the panels, pull the target toward it
    camera.updateMatrixWorld();
    _ndc.copy(sample.pos).project(camera);
    const lo = portrait ? -0.25 : -0.55, hi = portrait ? 0.85 : 0.8;
    if (Math.abs(_ndc.x) > 0.55 || _ndc.y < lo || _ndc.y > hi) {
      const pull = sample.pos.clone().sub(controls.target).multiplyScalar(0.35);
      controls.target.add(pull);
      camera.position.add(pull);
    }
  }

  // ------------------------------------------------------------ lights follow the camera

  const _v = new THREE.Vector3();
  function updateLights() {
    const t = controls.target;
    _v.set(-18, 22, 8).applyQuaternion(camera.quaternion).add(t);
    key.position.copy(_v);
    key.target.position.copy(t);
    _v.set(-14, 6, -24).applyQuaternion(camera.quaternion).add(t);
    rimA.position.copy(_v);
    rimA.target.position.copy(t);
    _v.set(16, 8, -24).applyQuaternion(camera.quaternion).add(t);
    rimB.position.copy(_v);
    rimB.target.position.copy(t);
  }

  // ------------------------------------------------------------ resize

  function onResize() {
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    for (const m of [glow.material, dot.material, trailMat]) m.uniforms.uPx.value = pixelRatio;
    layoutHint();
    requestRender();
  }
  addEventListener('resize', onResize);
  onResize();
  if (!state.follow) {
    const p = homePose();
    camera.position.copy(p.position);
    controls.target.copy(p.target);
    controls.update();
  }
  if (PARAMS.get('follow') === '1') { setFollow(true); camera.position.sub(controls.target).setLength(FOLLOW_DISTANCE).add(controls.target); state.followEngage = 5; }
  setPlaying(state.playing);

  // ------------------------------------------------------------ loop

  let last = performance.now();
  let slowFrames = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    let moving = false;
    if (state.playing && !state.scrubbing) {
      state.t = (state.t + dt * state.speed) % loopT;
      moving = true;
    }
    if (stepTween(dt)) moving = true;
    updateMolecule(state.t);
    if (state.follow) { camera.updateMatrixWorld(); stepFollow(dt); moving = true; }
    if (controls.update()) dirty = true;
    updateUi(state.t);
    if (moving || dirty) {
      updateLights();
      renderer.render(scene, camera);
      dirty = false;
      // adaptive resolution: drop the pixel ratio if frames get slow
      const cost = performance.now() - now;
      if (cost > 30 && pixelRatio > 1) {
        if (++slowFrames > 20) { slowFrames = 0; pixelRatio = Math.max(1, pixelRatio - 0.25); onResize(); }
      } else slowFrames = 0;
    }
  }

  // reveal
  els.hud.hidden = false;
  layoutHint();
  setProgress(1);
  requestAnimationFrame((now) => { last = now; frame(now); });
  loaderEl.classList.add('is-done');
  setTimeout(() => { loaderEl.style.display = 'none'; }, 700);
  document.body.dataset.ready = '1';

  // debug and test hooks (screenshots): window.__pwr
  window.__pwr = {
    setTime: (t) => { state.t = clamp(t, 0, loopT - 1e-3); requestRender(); },
    setPlaying, setFollow, setSpeed, setCfd,
    snapshot: () => {
      sampleAt(state.t);
      camera.updateMatrixWorld();
      const ndc = sample.pos.clone().project(camera);
      return { t: state.t, follow: state.follow, ndc: [ndc.x, ndc.y], dist: camera.position.distanceTo(controls.target), seg: sample.seg, state: sample.state };
    },
  };
}

main().catch((err) => {
  console.error(err);
  fatal(`Erreur de chargement : ${err.message}`);
});

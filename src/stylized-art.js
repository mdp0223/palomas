import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function mulberry(s) {
  return function () {
    s |= 0;
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let sharedGradientMap = null;
let sharedWoodTex = null;

export function getSharedToonGradientMap() {
  if (!sharedGradientMap) {
    const data = new Uint8Array([
      82, 82, 82, 255,
      148, 148, 148, 255,
      208, 208, 208, 255,
      255, 255, 255, 255
    ]);
    const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.userData.shared = true;
    tex.needsUpdate = true;
    sharedGradientMap = tex;
  }
  return sharedGradientMap;
}

export function makeToonMat(opts = {}) {
  const params = {
    gradientMap: opts.gradientMap || getSharedToonGradientMap(),
    color: opts.color ?? 0xffffff,
    vertexColors: !!opts.vertexColors,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1.0,
    fog: opts.fog !== undefined ? opts.fog : true
  };
  if (opts.map) params.map = opts.map;
  if (opts.emissive !== undefined) params.emissive = opts.emissive;
  if (opts.emissiveMap) params.emissiveMap = opts.emissiveMap;
  if (opts.emissiveIntensity !== undefined) params.emissiveIntensity = opts.emissiveIntensity;
  if (opts.polygonOffset) {
    params.polygonOffset = true;
    params.polygonOffsetFactor = opts.polygonOffsetFactor ?? -1;
    params.polygonOffsetUnits = opts.polygonOffsetUnits ?? -2;
  }
  if (opts.side !== undefined) params.side = opts.side;
  if (opts.depthWrite !== undefined) params.depthWrite = opts.depthWrite;
  const mat = new THREE.MeshToonMaterial(params);
  if (opts.shared) mat.userData.shared = true;
  return mat;
}

function makeCanvasTex(w, h, aniso, drawFn, repeatX = 1, repeatY = 1, shared = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  drawFn(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.anisotropy = aniso;
  t.colorSpace = THREE.SRGBColorSpace;
  if (shared) t.userData.shared = true;
  t.needsUpdate = true;
  return t;
}

function drawWood(g, W, H, light = true) {
  const rng = mulberry(light ? 221 : 619);
  g.fillStyle = light ? '#cfa26a' : '#8d623b';
  g.fillRect(0, 0, W, H);
  const planks = 8;
  const ph = H / planks;
  for (let i = 0; i < planks; i++) {
    const y = i * ph;
    g.fillStyle = rng() < 0.5 ? 'rgba(255,235,202,0.12)' : 'rgba(24,14,6,0.14)';
    g.fillRect(0, y, W, ph);
    g.strokeStyle = 'rgba(34,18,8,0.42)';
    g.lineWidth = 1.6;
    for (let s = 0; s < 4; s++) {
      const gy = y + 8 + rng() * (ph - 16);
      g.beginPath();
      g.moveTo(0, gy);
      g.bezierCurveTo(W * 0.33, gy + (rng() - 0.5) * 12, W * 0.66, gy + (rng() - 0.5) * 12, W, gy);
      g.stroke();
    }
    g.strokeStyle = 'rgba(22,12,6,0.68)';
    g.lineWidth = 2.4;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
}

export function getSharedWoodTex(aniso = 4) {
  if (!sharedWoodTex) {
    sharedWoodTex = makeCanvasTex(256, 256, aniso, (g, W, H) => drawWood(g, W, H, true), 1, 1, true);
  }
  return sharedWoodTex;
}

function scaleBoxUVs(geo, w, h, d, tileU = 1, tileV = 1) {
  const uv = geo.attributes.uv;
  const dims = [
    [d, h], [d, h],
    [w, d], [w, d],
    [w, h], [w, h]
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = dims[f];
    const base = f * 4;
    for (let v = 0; v < 4; v++) {
      const idx = base + v;
      uv.setXY(idx, uv.getX(idx) * su * tileU, uv.getY(idx) * sv * tileV);
    }
  }
  uv.needsUpdate = true;
}

export function createGeometryBatcher() {
  const buckets = new Map();
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const sc = new THREE.Vector3();

  function normalizeGeo(rawGeo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shade = 1.0) {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
    euler.set(rx, ry, rz);
    quat.setFromEuler(euler);
    pos.set(x, y, z);
    sc.set(sx, sy, sz);
    m4.compose(pos, quat, sc);
    g.applyMatrix4(m4);

    if (!g.attributes.normal) g.computeVertexNormals();
    const count = g.attributes.position.count;
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = shade;
      cols[i * 3 + 1] = shade;
      cols[i * 3 + 2] = shade;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') {
        g.deleteAttribute(k);
      }
    }
    return g;
  }

  function pushBox(mat, w, h, d, x, y, z, opts = {}) {
    const { rx = 0, ry = 0, rz = 0, tileU = 0, tileV = 0, shade = 1.0 } = opts;
    const box = new THREE.BoxGeometry(w, h, d);
    if (tileU > 0 || tileV > 0) {
      scaleBoxUVs(box, w, h, d, tileU || 1, tileV || 1);
    }
    const g = normalizeGeo(box, x, y, z, rx, ry, rz, 1, 1, 1, shade);
    box.dispose();
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push(g);
  }

  function pushGeo(mat, geo, x, y, z, opts = {}) {
    const { rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, shade = 1.0 } = opts;
    const g = normalizeGeo(geo, x, y, z, rx, ry, rz, sx, sy, sz, shade);
    if (!buckets.has(mat)) buckets.set(mat, []);
    buckets.get(mat).push(g);
  }

  function flush(parent, opts = {}) {
    const { castShadow = false, receiveShadow = false } = opts;
    const meshes = [];
    for (const [mat, geos] of buckets.entries()) {
      if (!geos.length) continue;
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      meshes.push(mesh);
    }
    buckets.clear();
    return meshes;
  }

  return { pushBox, pushGeo, flush };
}

/* ---------------- Illustrated Plaza Textures ---------------- */

function drawPlazaTiles(g, W, H) {
  const rng = mulberry(4182);
  g.fillStyle = '#ddd0b9';
  g.fillRect(0, 0, W, H);
  const grid = 8;
  const s = W / grid;
  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const x = c * s;
      const y = r * s;
      const isAccent = (r + c) % 4 === 0;
      const t = rng();
      g.fillStyle = isAccent
        ? '#cf9c74'
        : t < 0.35
          ? '#e7dcc8'
          : t < 0.7
            ? '#dcd0ba'
            : '#d2c4ab';
      g.fillRect(x + 2, y + 2, s - 4, s - 4);
      g.fillStyle = 'rgba(255,250,238,0.28)';
      g.fillRect(x + 3, y + 3, s - 6, 4);
      g.strokeStyle = 'rgba(56,44,32,0.52)';
      g.lineWidth = 2;
      g.strokeRect(x + 1, y + 1, s - 2, s - 2);
    }
  }
  for (let i = 0; i < 200; i++) {
    g.fillStyle = rng() < 0.5 ? 'rgba(38,28,18,0.08)' : 'rgba(255,252,240,0.12)';
    g.fillRect(rng() * W, rng() * H, 2 + rng() * 3, 2 + rng() * 3);
  }
}

function drawStoneCurb(g, W, H) {
  const rng = mulberry(9123);
  g.fillStyle = '#dfd7c6';
  g.fillRect(0, 0, W, H);
  const rows = 8;
  const rh = H / rows;
  for (let r = 0; r < rows; r++) {
    let x = -(r % 2) * 44;
    const y = r * rh;
    while (x < W) {
      const bw = 68 + Math.floor(rng() * 56);
      const t = rng();
      g.fillStyle = t < 0.35 ? '#e7dfd0' : t < 0.7 ? '#d6ccb9' : '#c9bea9';
      g.fillRect(x + 2, y + 2, bw - 4, rh - 4);
      g.fillStyle = 'rgba(255,252,242,0.32)';
      g.fillRect(x + 3, y + 3, bw - 6, 4);
      g.strokeStyle = 'rgba(56,46,36,0.52)';
      g.lineWidth = 2.2;
      g.strokeRect(x + 1, y + 1, bw - 2, rh - 2);
      x += bw;
    }
  }
}

function drawGrassPark(g, W, H) {
  const rng = mulberry(2641);
  g.fillStyle = '#5a994d';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 55; i++) {
    g.fillStyle = rng() < 0.5 ? 'rgba(130,192,88,0.28)' : 'rgba(46,104,48,0.22)';
    g.beginPath();
    g.ellipse(rng() * W, rng() * H, 22 + rng() * 44, 14 + rng() * 28, rng() * 0.8, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(28,68,30,0.48)';
  g.lineWidth = 2;
  for (let i = 0; i < 80; i++) {
    const x = rng() * W;
    const y = rng() * H;
    g.beginPath();
    g.moveTo(x, y); g.lineTo(x - 4, y - 10);
    g.moveTo(x, y); g.lineTo(x + 3, y - 12);
    g.stroke();
  }
}

function drawBrickPlanter(g, W, H) {
  const rng = mulberry(1087);
  g.fillStyle = '#9c5742';
  g.fillRect(0, 0, W, H);
  const rows = 14;
  const cols = 8;
  const bh = H / rows;
  const bw = W / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (bw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * bw + off;
      const y = r * bh;
      const s = rng();
      g.fillStyle = s < 0.34 ? '#ba6449' : s < 0.68 ? '#a8563f' : '#c77355';
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      g.fillStyle = 'rgba(255,238,215,0.18)';
      g.fillRect(x + 3, y + 3, bw - 6, 3);
    }
  }
  g.strokeStyle = 'rgba(34,20,16,0.55)';
  g.lineWidth = 2;
  for (let r = 0; r <= rows; r++) {
    const y = r * bh;
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
  }
}

function drawFountainWater(g, W, H) {
  const rng = mulberry(511);
  g.fillStyle = '#2fa9ba';
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 18; i++) {
    g.strokeStyle = 'rgba(218,252,255,0.45)';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(W * 0.5, H * 0.5, 24 + i * 14, rng() * 0.4, Math.PI * 1.4 + rng() * 0.5);
    g.stroke();
  }
  for (let i = 0; i < 36; i++) {
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.beginPath();
    g.ellipse(rng() * W, rng() * H, 10 + rng() * 20, 4 + rng() * 8, 0, 0, Math.PI * 2);
    g.fill();
  }
}

function createPlazaFacadeMaterials(aniso, gradientMap) {
  const styles = [
    { wall: '#e5d4ba', awning: '#c44638' },
    { wall: '#c7816a', awning: '#2e658f' },
    { wall: '#9eb2c2', awning: '#c79538' }
  ];
  const rng = mulberry(8321);
  return styles.map((st, idx) => {
    const tex = makeCanvasTex(1024, 1024, aniso, (g, W, H) => {
      const cell = 128;
      g.fillStyle = st.wall;
      g.fillRect(0, 0, W, H);

      for (let y = 0; y < H; y += 32) {
        g.fillStyle = 'rgba(0,0,0,0.05)';
        g.fillRect(0, y + 30, W, 2);
      }
      for (let n = 0; n < 500; n++) {
        g.fillStyle = rng() < 0.5 ? 'rgba(24,20,16,0.08)' : 'rgba(255,252,244,0.12)';
        g.fillRect(rng() * W, rng() * H, 4 + rng() * 10, 2.5);
      }

      for (let r = 0; r < 8; r++) {
        const y = r * cell;
        g.fillStyle = 'rgba(30,26,22,0.28)';
        g.fillRect(0, y + cell - 9, W, 9);
        g.fillStyle = 'rgba(255,252,240,0.24)';
        g.fillRect(0, y, W, 4);
      }

      for (let r = 0; r < 8; r++) {
        const isGround = r === 7;
        for (let cx = 0; cx < 8; cx++) {
          const x = cx * cell + 22;
          const y = r * cell + 18;
          const ww = 84;
          const wh = 88;

          g.fillStyle = 'rgba(22,20,18,0.62)';
          g.fillRect(x - 5, y - 5, ww + 10, wh + 10);

          const gr = g.createLinearGradient(x, y, x + ww * 0.7, y + wh);
          gr.addColorStop(0, '#72a0c2');
          gr.addColorStop(0.55, '#3b5b78');
          gr.addColorStop(1, '#203347');
          g.fillStyle = gr;
          g.fillRect(x, y, ww, wh);

          // Daylight reflection streak
          g.fillStyle = 'rgba(232,248,255,0.34)';
          g.beginPath();
          g.moveTo(x + 10, y + 6);
          g.lineTo(x + 32, y + 6);
          g.lineTo(x + 14, y + wh - 8);
          g.lineTo(x + 4, y + wh - 8);
          g.closePath();
          g.fill();

          // Cozy sunlit curtains or wooden shutters
          if (rng() < 0.5) {
            g.fillStyle = 'rgba(248,240,224,0.65)';
            g.fillRect(x, y, 16, wh);
            g.fillRect(x + ww - 16, y, 16, wh);
          }

          // Window cross frame & sill
          g.fillStyle = '#f2ede3';
          g.fillRect(x + ww / 2 - 2.5, y, 5, wh);
          g.fillRect(x, y + wh * 0.45, ww, 4);
          g.fillStyle = '#e5dfd2';
          g.fillRect(x - 6, y + wh + 1, ww + 12, 7);

          // Ground-floor striped awning
          if (isGround && cx % 2 === 0) {
            g.fillStyle = st.awning;
            g.fillRect(x - 8, y - 4, ww + 16, 18);
            g.fillStyle = 'rgba(255,250,240,0.65)';
            for (let sx = x - 6; sx < x + ww + 6; sx += 16) {
              g.fillRect(sx, y - 4, 7, 18);
            }
          }

          g.strokeStyle = 'rgba(20,18,16,0.72)';
          g.lineWidth = 3;
          g.strokeRect(x, y, ww, wh);
        }
      }
    }, 1, 1);

    return makeToonMat({ gradientMap, map: tex, color: 0xffffff, vertexColors: true });
  });
}

function createIllustratedSkyDome(aniso) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const rng = mulberry(2026);

  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0.0, '#326fb0');
  gr.addColorStop(0.26, '#79b5e0');
  gr.addColorStop(0.46, '#d9e5dc');
  gr.addColorStop(0.54, '#cfe2eb');
  gr.addColorStop(1.0, '#cfe2eb');
  g.fillStyle = gr;
  g.fillRect(0, 0, W, H);

  // Warm afternoon sun disc & glow
  const sx = W * 0.68;
  const sy = H * 0.25;
  const glow = g.createRadialGradient(sx, sy, 6, sx, sy, 96);
  glow.addColorStop(0, '#fffce8');
  glow.addColorStop(0.35, 'rgba(255,244,200,0.45)');
  glow.addColorStop(1, 'rgba(255,244,200,0)');
  g.fillStyle = glow;
  g.beginPath();
  g.arc(sx, sy, 96, 0, Math.PI * 2);
  g.fill();

  g.fillStyle = '#fffbe8';
  g.beginPath();
  g.arc(sx, sy, 22, 0, Math.PI * 2);
  g.fill();

  // Fluffy graphic-novel cumulus clouds
  for (let i = 0; i < 18; i++) {
    const cx = rng() * W;
    const cy = H * (0.14 + rng() * 0.25);
    const cw = 72 + rng() * 130;
    const ch = 18 + rng() * 24;
    const puffs = 4 + Math.floor(rng() * 4);

    g.fillStyle = 'rgba(148, 178, 208, 0.5)';
    for (let k = 0; k < puffs; k++) {
      const px = cx + (k - puffs * 0.5) * (cw / puffs) * 0.72;
      const py = cy + 5 + Math.abs(k - puffs * 0.5) * 2.4;
      const pr = ch * (0.65 + rng() * 0.4);
      g.beginPath();
      g.ellipse(px, py, pr * 1.45, pr * 0.72, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(255, 252, 244, 0.88)';
    for (let k = 0; k < puffs; k++) {
      const px = cx + (k - puffs * 0.5) * (cw / puffs) * 0.72;
      const py = cy - Math.sin((k / Math.max(1, puffs - 1)) * Math.PI) * ch * 0.42;
      const pr = ch * (0.62 + rng() * 0.4);
      g.beginPath();
      g.ellipse(px, py, pr * 1.38, pr * 0.7, 0, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Painted distant hills & rooftops along horizon
  const horY = H * 0.495;
  g.fillStyle = 'rgba(130, 152, 170, 0.45)';
  g.beginPath();
  g.moveTo(0, horY + 14);
  for (let x = 0; x <= W; x += 24) {
    const h = Math.sin(x * 0.018) * 12 + Math.cos(x * 0.045) * 7 + 8;
    g.lineTo(x, horY - Math.abs(h));
  }
  g.lineTo(W, horY + 18);
  g.closePath();
  g.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;

  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(260, 28, 16),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false })
  );
  mesh.renderOrder = -10;
  return mesh;
}

export function buildIllustratedPlazaEnvironment(floorGroup, scene, aniso = 4) {
  const gradientMap = getSharedToonGradientMap();
  const envGroup = new THREE.Group();
  floorGroup.add(envGroup);

  const skyDome = createIllustratedSkyDome(aniso);
  scene.add(skyDome);

  const plazaTileTex = makeCanvasTex(512, 512, aniso, drawPlazaTiles, 1, 1);
  const stoneCurbTex = makeCanvasTex(512, 512, aniso, drawStoneCurb, 1, 1);
  const grassParkTex = makeCanvasTex(512, 512, aniso, drawGrassPark, 18, 18);
  const brickPlanterTex = makeCanvasTex(512, 512, aniso, drawBrickPlanter, 1, 1);
  const woodBenchTex = getSharedWoodTex(aniso);
  const fountainWaterTex = makeCanvasTex(512, 512, aniso, drawFountainWater, 1, 1);

  const plazaTileMat = makeToonMat({ gradientMap, map: plazaTileTex, color: 0xffffff, vertexColors: true });
  const plazaCourtyardMat = makeToonMat({ gradientMap, map: makeCanvasTex(512, 512, aniso, drawPlazaTiles, 4, 4), color: 0xffffff });
  const stoneMat = makeToonMat({ gradientMap, map: stoneCurbTex, color: 0xffffff, vertexColors: true });
  const grassMat = makeToonMat({ gradientMap, map: grassParkTex, color: 0xffffff });
  const brickMat = makeToonMat({ gradientMap, map: brickPlanterTex, color: 0xffffff, vertexColors: true });
  const woodMat = makeToonMat({ gradientMap, map: woodBenchTex, color: 0xffffff, vertexColors: true });
  const terracottaMat = makeToonMat({ gradientMap, color: 0xba583e, vertexColors: true });
  const foliageMat = makeToonMat({ gradientMap, color: 0x4b8f4c, vertexColors: true });
  const foliageDarkMat = makeToonMat({ gradientMap, color: 0x316b3b, vertexColors: true });
  const barkMat = makeToonMat({ gradientMap, map: woodBenchTex, color: 0x735036 });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x262d38, roughness: 0.46, metalness: 0.25 });
  const treeCrownMat = makeToonMat({ gradientMap, color: 0xffffff });
  const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false });
  const waterMat = new THREE.MeshStandardMaterial({
    map: fountainWaterTex,
    color: 0xffffff,
    roughness: 0.18,
    metalness: 0.35
  });
  const facadeMats = createPlazaFacadeMaterials(aniso, gradientMap);

  const ownedTextures = [
    plazaTileTex,
    plazaCourtyardMat.map,
    stoneCurbTex,
    grassParkTex,
    brickPlanterTex,
    fountainWaterTex,
    ...facadeMats.map((m) => m.map)
  ];
  const ownedMaterials = [
    plazaTileMat,
    plazaCourtyardMat,
    stoneMat,
    grassMat,
    brickMat,
    woodMat,
    terracottaMat,
    foliageMat,
    foliageDarkMat,
    barkMat,
    ironMat,
    treeCrownMat,
    lampGlowMat,
    waterMat,
    ...facadeMats
  ];

  // 1. Broad green park lawn + central tiled courtyard (r = 4.4m, completely clear for birds!)
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(110, 110).rotateX(-Math.PI / 2), grassMat);
  lawn.position.y = -0.045;
  lawn.receiveShadow = true;
  envGroup.add(lawn);

  const courtyard = new THREE.Mesh(new THREE.CylinderGeometry(4.45, 4.55, 0.08, 24), plazaCourtyardMat);
  courtyard.position.y = -0.04;
  courtyard.receiveShadow = true;
  envGroup.add(courtyard);

  const batch = createGeometryBatcher();

  // 4 radiating tiled walkways starting outside the courtyard (non-overlapping, zero z-fighting under player)
  batch.pushBox(plazaTileMat, 2.4, 0.06, 18, 0, -0.038, -13.45, { tileU: 0.45, tileV: 0.45 });
  batch.pushBox(plazaTileMat, 2.4, 0.06, 18, 0, -0.038, 13.45, { tileU: 0.45, tileV: 0.45 });
  batch.pushBox(plazaTileMat, 18, 0.06, 2.4, -13.45, -0.038, 0, { tileU: 0.45, tileV: 0.45 });
  batch.pushBox(plazaTileMat, 18, 0.06, 2.4, 13.45, -0.038, 0, { tileU: 0.45, tileV: 0.45 });

  // Stone plaza rim segments + brick flowerbed planters at r = 4.65m (between walkways)
  const bushGeo = new THREE.IcosahedronGeometry(0.45, 1);
  for (let q = 0; q < 4; q++) {
    const baseAng = (q * Math.PI) / 2 + Math.PI / 4;
    const px = Math.sin(baseAng) * 4.85;
    const pz = -Math.cos(baseAng) * 4.85;
    const yaw = -baseAng;

    batch.pushBox(brickMat, 2.5, 0.42, 0.85, px, 0.21, pz, { ry: yaw, tileU: 0.5, tileV: 0.5 });
    batch.pushBox(stoneMat, 2.62, 0.08, 0.94, px, 0.45, pz, { ry: yaw, tileU: 0.4, tileV: 0.4 });
    // Stylized shrubs in the brick planter
    for (const off of [-0.7, 0, 0.7]) {
      const sx = px + Math.cos(baseAng) * off;
      const sz = pz + Math.sin(baseAng) * off;
      batch.pushGeo(off === 0 ? foliageMat : foliageDarkMat, bushGeo, sx, 0.68, sz, {
        sx: off === 0 ? 0.95 : 0.72,
        sy: off === 0 ? 0.78 : 0.65,
        sz: off === 0 ? 0.95 : 0.72
      });
    }
  }
  bushGeo.dispose();

  // Park benches around outer plaza edge (away from -Z center sightline toward fountain)
  for (const angDeg of [-62, 62, -118, 118]) {
    const ang = (angDeg * Math.PI) / 180;
    const r = 4.9;
    const bx = Math.sin(ang) * r;
    const bz = -Math.cos(ang) * r;
    const yaw = -ang;
    batch.pushBox(woodMat, 1.55, 0.07, 0.48, bx, 0.42, bz, { ry: yaw, tileU: 0.5, tileV: 0.5 });
    // Backrest shifted slightly outward along radial vector
    batch.pushBox(woodMat, 1.55, 0.42, 0.06, bx + Math.sin(ang) * 0.22, 0.68, bz - Math.cos(ang) * 0.22, { ry: yaw, tileU: 0.5, tileV: 0.5 });
    batch.pushBox(ironMat, 0.1, 0.44, 0.44, bx - Math.cos(ang) * 0.6, 0.22, bz - Math.sin(ang) * 0.6, { ry: yaw });
    batch.pushBox(ironMat, 0.1, 0.44, 0.44, bx + Math.cos(ang) * 0.6, 0.22, bz + Math.sin(ang) * 0.6, { ry: yaw });
  }

  // Focal stone plaza fountain behind the landing cone at (0, 0, -7.6)
  const fx = 0;
  const fz = -7.6;
  const octOuter = new THREE.CylinderGeometry(1.9, 2.05, 0.46, 8);
  batch.pushGeo(stoneMat, octOuter, fx, 0.23, fz);
  octOuter.dispose();
  const colStem = new THREE.CylinderGeometry(0.28, 0.36, 1.25, 8);
  batch.pushGeo(stoneMat, colStem, fx, 0.85, fz);
  colStem.dispose();
  const upperBowl = new THREE.CylinderGeometry(0.88, 0.42, 0.26, 10);
  batch.pushGeo(stoneMat, upperBowl, fx, 1.48, fz);
  upperBowl.dispose();
  const finial = new THREE.ConeGeometry(0.2, 0.38, 8);
  batch.pushGeo(stoneMat, finial, fx, 1.78, fz);
  finial.dispose();

  // Encircling neighborhood apartment buildings (batched by facade style)
  const rng = mulberry(9931);
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2 + 0.08;
    const dist = 25 + (i % 3) * 4.5;
    const bx = Math.sin(ang) * dist;
    const bz = -Math.cos(ang) * dist;
    const bw = 9.0 + (i % 3) * 1.8;
    const bd = 7.6;
    const bh = 10.5 + (i % 4) * 3.4;
    const fMat = facadeMats[i % facadeMats.length];

    batch.pushBox(fMat, bw, bh, bd, bx, bh * 0.5, bz, { ry: -ang, tileU: 0.095, tileV: 0.095, shade: 0.95 });
    batch.pushBox(terracottaMat, bw + 0.4, 0.45, bd + 0.4, bx, bh + 0.22, bz, { ry: -ang, shade: 0.92 });
    if (rng() < 0.5) {
      batch.pushBox(stoneMat, 2.0, 1.1, 1.8, bx, bh + 0.95, bz, { ry: -ang, tileU: 0.35, tileV: 0.35 });
    }
  }

  // Distant horizon silhouette ring
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2;
    const dist = 82 + (i % 3) * 12;
    const bh = 18 + ((i * 7) % 18);
    batch.pushBox(stoneMat, 14, bh, 10, Math.sin(ang) * dist, bh * 0.45, -Math.cos(ang) * dist, {
      ry: -ang,
      shade: 0.62 + (i % 3) * 0.06
    });
  }

  batch.flush(envGroup, { receiveShadow: true });

  // Fountain water disc (MeshStandardMaterial)
  const fountainWater = new THREE.Mesh(new THREE.CircleGeometry(1.75, 16).rotateX(-Math.PI / 2), waterMat);
  fountainWater.position.set(fx, 0.42, fz);
  envGroup.add(fountainWater);

  // Instanced stylized park trees (2 draw calls)
  const treeSpots = [
    [-7.4, -3.2, 1.05], [7.4, -3.2, 0.95], [-8.2, -9.8, 1.15], [8.2, -9.8, 1.08],
    [-4.8, -13.5, 1.1], [4.8, -13.5, 1.0], [-9.5, 4.2, 1.02], [9.5, 4.2, 1.12],
    [-5.8, 8.8, 0.94], [5.8, 8.8, 1.06], [-13.5, -5.5, 1.2], [13.5, -5.5, 1.18]
  ];
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.3, 6);
  trunkGeo.translate(0, 1.15, 0);
  const c1 = new THREE.IcosahedronGeometry(1.5, 1);
  c1.translate(0, 3.2, 0);
  const c2 = new THREE.IcosahedronGeometry(1.12, 1);
  c2.translate(0.85, 2.85, 0.3);
  const c3 = new THREE.IcosahedronGeometry(1.08, 1);
  c3.translate(-0.78, 2.8, -0.25);
  const crownGeo = mergeGeometries([c1, c2, c3], false);
  c1.dispose(); c2.dispose(); c3.dispose();

  const trunkInst = new THREE.InstancedMesh(trunkGeo, barkMat, treeSpots.length);
  const crownInst = new THREE.InstancedMesh(crownGeo, treeCrownMat, treeSpots.length);
  crownInst.castShadow = true;
  const m4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const sc = new THREE.Vector3();
  const col = new THREE.Color();

  treeSpots.forEach(([tx, tz, ts], idx) => {
    euler.set(0, idx * 1.1, 0);
    quat.setFromEuler(euler);
    pos.set(tx, 0, tz);
    sc.setScalar(ts);
    m4.compose(pos, quat, sc);
    trunkInst.setMatrixAt(idx, m4);
    crownInst.setMatrixAt(idx, m4);
    col.setHSL(0.28 + (idx % 4) * 0.02, 0.45, 0.48 + (idx % 3) * 0.06);
    crownInst.setColorAt(idx, col);
  });
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
  envGroup.add(trunkInst, crownInst);

  // Instanced classic wrought-iron plaza lamp posts (2 draw calls)
  const lampSpots = [
    [-3.8, -3.9], [3.8, -3.9], [-3.8, 3.9], [3.8, 3.9],
    [-2.4, -10.2], [2.4, -10.2]
  ];
  const poleGeo = new THREE.CylinderGeometry(0.055, 0.09, 3.3, 7);
  poleGeo.translate(0, 1.65, 0);
  const lanternGeo = new THREE.CylinderGeometry(0.18, 0.12, 0.34, 6);
  lanternGeo.translate(0, 3.45, 0);

  const poleInst = new THREE.InstancedMesh(poleGeo, ironMat, lampSpots.length);
  const lanternInst = new THREE.InstancedMesh(lanternGeo, lampGlowMat, lampSpots.length);
  lampSpots.forEach(([lx, lz], idx) => {
    m4.makeTranslation(lx, 0, lz);
    poleInst.setMatrixAt(idx, m4);
    lanternInst.setMatrixAt(idx, m4);
  });
  poleInst.instanceMatrix.needsUpdate = true;
  lanternInst.instanceMatrix.needsUpdate = true;
  envGroup.add(poleInst, lanternInst);

  // Instanced colorful flower blossoms on the 4 brick planters (1 draw call)
  const flowerColors = [0xff5978, 0xffd13b, 0x9b6bff, 0xff8c42, 0x54d2ff];
  const flowerGeo = new THREE.OctahedronGeometry(0.09, 0);
  const flowerCount = 24;
  const flowerInst = new THREE.InstancedMesh(flowerGeo, makeToonMat({ gradientMap, color: 0xffffff }), flowerCount);
  ownedMaterials.push(flowerInst.material);
  for (let i = 0; i < flowerCount; i++) {
    const q = Math.floor(i / 6);
    const localIdx = i % 6;
    const baseAng = (q * Math.PI) / 2 + Math.PI / 4;
    const px = Math.sin(baseAng) * 4.85 + Math.cos(baseAng) * ((localIdx - 2.5) * 0.36);
    const pz = -Math.cos(baseAng) * 4.85 + Math.sin(baseAng) * ((localIdx - 2.5) * 0.36);
    m4.makeTranslation(px, 0.56 + (localIdx % 2) * 0.06, pz);
    flowerInst.setMatrixAt(i, m4);
    col.setHex(flowerColors[i % flowerColors.length]);
    flowerInst.setColorAt(i, col);
  }
  flowerInst.instanceMatrix.needsUpdate = true;
  if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
  envGroup.add(flowerInst);

  function dispose() {
    envGroup.removeFromParent();
    skyDome.removeFromParent();
    envGroup.traverse((obj) => {
      if (obj.geometry && !obj.geometry.userData?.shared) obj.geometry.dispose();
    });
    skyDome.geometry.dispose();
    skyDome.material.map?.dispose();
    skyDome.material.dispose();
    for (const tex of ownedTextures) tex?.dispose();
    for (const mat of ownedMaterials) mat?.dispose();
  }

  return {
    envGroup,
    skyDome,
    bgHex: 0x8bc0e2,
    fogHex: 0xcfe2eb,
    dispose
  };
}

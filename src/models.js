import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const cache = {
  pistol: null,
  shotgun: null,
  automatica: null,
  baseball_bat: null,
  grenade: null,
  bird_pigeon: null
};

const readyListeners = new Set();
let loadStarted = false;

function markTreeShared(root) {
  root.traverse((obj) => {
    if (obj.geometry) {
      obj.geometry.userData = obj.geometry.userData || {};
      obj.geometry.userData.shared = true;
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        m.userData = m.userData || {};
        m.userData.shared = true;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (m[key]) {
            m[key].userData = m[key].userData || {};
            m[key].userData.shared = true;
          }
        }
      }
    }
  });
}

function notifyReady() {
  for (const fn of readyListeners) {
    try { fn(); } catch {}
  }
}

export function onPalomasModelsReady(cb) {
  if (typeof cb === 'function') readyListeners.add(cb);
  return () => readyListeners.delete(cb);
}

export function preloadPalomasModels(basePath = './models/') {
  if (loadStarted) return;
  loadStarted = true;

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  const loadOne = (key, file) => {
    loader.load(
      `${basePath}${file}`,
      (gltf) => {
        markTreeShared(gltf.scene);
        cache[key] = gltf.scene;
        notifyReady();
      },
      undefined,
      (err) => console.warn(`[palomas] Could not load ${file}:`, err)
    );
  };

  loadOne('pistol', 'pistol.glb');
  loadOne('shotgun', 'shotgun.glb');
  loadOne('automatica', 'automatica.glb');
  loadOne('baseball_bat', 'baseball_bat.glb');
  loadOne('grenade', 'grenade.glb');
  loadOne('bird_pigeon', 'bird_pigeon.glb');
}

// Kick off background preload immediately on module import
preloadPalomasModels();

/**
 * Returns a normalized GLB weapon group aligned along -Z with grip at origin
 * and top rail positioned cleanly below scopeAnchor (0, 0.068, 0).
 * Returns { group, muzzleZ, muzzleY } or null if still loading.
 */
export function getWeaponModelClone(kind) {
  const key = kind === 'escopeta' ? 'shotgun' : kind === 'automatica' ? 'automatica' : 'pistol';
  const raw = cache[key];
  if (!raw) return null;

  const clone = raw.clone(true);
  clone.traverse((o) => {
    if (key === 'pistol' && /magazine/i.test(o.name)) o.visible = false;
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (m.isMeshStandardMaterial) m.envMapIntensity = 1.1;
      }
    }
  });

  const pivot = new THREE.Group();
  if (key === 'pistol') {
    // service_pistol native: +X is muzzle, +Y is slide up. Rotate +90° Y -> -Z forward!
    clone.rotation.y = Math.PI / 2;
    pivot.add(clone);
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot);
    const sz = new THREE.Vector3();
    const ct = new THREE.Vector3();
    box.getSize(sz);
    box.getCenter(ct);
    const sc = 0.25 / Math.max(sz.z, 0.001);
    pivot.scale.setScalar(sc);
    // Align top of slide cleanly at y = 0.017 so scope mount sits flush right above it
    pivot.position.set(-ct.x * sc, 0.017 - box.max.y * sc, -ct.z * sc - 0.045);
  } else if (key === 'shotgun') {
    // Custom shotgun.glb is already -Z forward, +Y up, rail top at y ≈ 0.024
    pivot.add(clone);
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot);
    const sc = 0.68 / Math.max(box.max.z - box.min.z, 0.001);
    pivot.scale.setScalar(sc);
    pivot.position.set(0, 0.019 - box.max.y * sc, -0.02);
  } else {
    // Custom automatica.glb is already -Z forward, +Y up, rail top at y ≈ 0.038
    pivot.add(clone);
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot);
    const sc = 0.56 / Math.max(box.max.z - box.min.z, 0.001);
    pivot.scale.setScalar(sc);
    pivot.position.set(0, 0.020 - box.max.y * sc, -0.03);
  }

  pivot.updateMatrixWorld(true);
  const fBox = new THREE.Box3().setFromObject(pivot);
  const g = new THREE.Group();
  g.add(pivot);
  return {
    group: g,
    muzzleZ: fBox.min.z - 0.01,
    muzzleY: key === 'pistol' ? fBox.max.y - 0.018 : -0.004
  };
}

/**
 * Returns normalized baseball_bat.glb scaled to exact 0.81m (y = -0.05..+0.76)
 * inside shaft space for full compatibility with BaseballBatTracker.
 */
export function getBatModelClone() {
  const raw = cache.baseball_bat;
  if (!raw) return null;
  const c = raw.clone(true);
  c.traverse((o) => {
    if (o.isMesh && o.material?.isMeshStandardMaterial) {
      o.castShadow = true;
      o.material.envMapIntensity = 0.9;
    }
  });
  const box = new THREE.Box3().setFromObject(c);
  const sz = new THREE.Vector3();
  const ct = new THREE.Vector3();
  box.getSize(sz);
  box.getCenter(ct);
  const sc = 0.81 / Math.max(sz.y, 0.001);
  c.scale.setScalar(sc);
  // Place knob at y = -0.05, barrel crown at y = +0.76
  c.position.set(-ct.x * sc, -0.05 - box.min.y * sc, -ct.z * sc);
  const g = new THREE.Group();
  g.add(c);
  return g;
}

export function getGrenadeModelClone(scale = 1) {
  const raw = cache.grenade;
  if (!raw) return null;
  const c = raw.clone(true);
  c.traverse((o) => {
    if (o.isMesh && o.material?.isMeshStandardMaterial) {
      o.castShadow = true;
      o.material.envMapIntensity = 1.05;
    }
  });
  const g = new THREE.Group();
  g.add(c);
  g.scale.setScalar(scale * 0.86);
  return g;
}

const birdMatCache = new Map();
function getSharedBirdSpeciesMat(key, hex, baseMat, opts = {}) {
  const ck = `${key}:${hex}`;
  if (birdMatCache.has(ck)) return birdMatCache.get(ck);
  const m = baseMat?.isMeshStandardMaterial
    ? baseMat.clone()
    : new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.04 });
  m.color = new THREE.Color(hex);
  m.roughness = opts.roughness ?? 0.68;
  m.metalness = opts.metalness ?? 0.05;
  m.envMapIntensity = opts.envMapIntensity ?? 0.75;
  m.userData = { shared: true };
  if (m.normalMap) m.normalMap.userData = { shared: true };
  birdMatCache.set(ck, m);
  return m;
}

/**
 * Builds an articulated sculpted bird from bird_pigeon.glb matching the exact
 * contract expected by birds.js and mode-virtual.js:
 *  { g, partes: { cuerpo, cabeza, plegadas, abiertas, cola, patas }, chico }
 */
export function createSculptedBirdFromGlb(species, colors, isSmall) {
  const raw = cache.bird_pigeon;
  if (!raw) return null;

  const root = new THREE.Group();
  const scaler = new THREE.Group();
  scaler.scale.setScalar(isSmall ? 0.54 : species === 'palomon' ? 1.56 : 1.02);
  root.add(scaler);

  const clone = raw.clone(true);
  scaler.add(clone);

  // Recolor by owning node/primitive slot (since glTF dedup merged identical white PBR materials into bird_body)
  clone.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    o.castShadow = true;
    const mn = o.material.name || '';
    const ownerName = o.name || '';
    const parentName = o.parent?.name || '';
    const isPrim1 = /_1$/i.test(ownerName) || /_1$/i.test(parentName);
    const ctxName = `${parentName} ${ownerName}`;

    if (/bird_neck/i.test(mn)) {
      o.material = getSharedBirdSpeciesMat(`${species}_neck`, colors.cuello, o.material, { roughness: 0.42, metalness: 0.24 });
    } else if (/bird_beak/i.test(mn)) {
      o.material = getSharedBirdSpeciesMat(`${species}_pico`, colors.pico, o.material, { roughness: 0.4 });
    } else if (/bird_eye/i.test(mn)) {
      o.material = getSharedBirdSpeciesMat(`${species}_ojo`, colors.ojo, o.material, { roughness: 0.08, metalness: 0.1 });
    } else if (/bird_cere/i.test(mn) || /bird_pupil/i.test(mn)) {
      // keep baked cere/pupil
    } else if (/bird_leg/i.test(mn) || /\bleg_[lr]\b/i.test(ctxName)) {
      o.material = getSharedBirdSpeciesMat(`${species}_pata`, colors.pata, o.material);
    } else if (/\bhead\b/i.test(ctxName)) {
      o.material = getSharedBirdSpeciesMat(`${species}_head`, colors.cabeza, o.material);
    } else if (/\btail\b/i.test(ctxName)) {
      o.material = getSharedBirdSpeciesMat(`${species}_tail`, colors.cola, o.material);
    } else if (/wing_(folded|open)_[lr]/i.test(ctxName)) {
      // prim 0 = coverts (colors.ala), prim 1 = racing bars / dark primary tips (colors.raya)
      const isStripe = isPrim1 || /_2$/i.test(ownerName);
      o.material = getSharedBirdSpeciesMat(
        isStripe ? `${species}_raya` : `${species}_ala`,
        isStripe ? colors.raya : colors.ala,
        o.material
      );
    } else if (/bird_body/i.test(mn)) {
      o.material = getSharedBirdSpeciesMat(`${species}_body`, colors.cuerpo, o.material);
    }
  });

  const body = clone.getObjectByName('body') || clone;
  const head = clone.getObjectByName('head') || new THREE.Group();
  const tail = clone.getObjectByName('tail') || new THREE.Group();
  const foldL = clone.getObjectByName('wing_folded_L');
  const foldR = clone.getObjectByName('wing_folded_R');
  const openL = clone.getObjectByName('wing_open_L');
  const openR = clone.getObjectByName('wing_open_R');
  const legL = clone.getObjectByName('leg_L');
  const legR = clone.getObjectByName('leg_R');

  // Species-specific silhouette details on songbirds (compensate for quantized head node scale!)
  const hs = head?.scale?.x || 1;
  const invHs = hs > 0.0001 ? 1 / hs : 1;
  if (species === 'benteveo' && head) {
    const decalGroup = new THREE.Group();
    decalGroup.scale.setScalar(invHs);
    // Position back toward skull center (glTF quantize shifted head origin toward beak)
    decalGroup.position.set(0, 0, 0.014 * invHs);
    head.add(decalGroup);

    const bandGeo = new THREE.SphereGeometry(0.041, 14, 10);
    bandGeo.userData.shared = true;
    const band = new THREE.Mesh(bandGeo, getSharedBirdSpeciesMat('benteveo_band', 0xffffff, null));
    band.scale.set(1.03, 0.27, 1.14);
    band.position.set(0, 0.016, 0.0);
    decalGroup.add(band);

    const capGeo = new THREE.SphereGeometry(0.0405, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.44);
    capGeo.userData.shared = true;
    const cap = new THREE.Mesh(capGeo, getSharedBirdSpeciesMat('benteveo_cap', 0x151518, null));
    cap.scale.set(0.99, 1.0, 1.12);
    cap.position.set(0, 0.007, 0.0);
    decalGroup.add(cap);
  } else if (species === 'cardenal' && head) {
    const decalGroup = new THREE.Group();
    decalGroup.scale.setScalar(invHs);
    decalGroup.position.set(0, 0, 0.014 * invHs);
    head.add(decalGroup);

    const crestGeo = new THREE.ConeGeometry(0.016, 0.056, 7);
    crestGeo.userData.shared = true;
    const crest = new THREE.Mesh(crestGeo, getSharedBirdSpeciesMat('cardenal_crest', 0xdf1a1a, null));
    crest.position.set(0, 0.048, 0.012);
    crest.rotation.x = 0.42;
    decalGroup.add(crest);
  }

  // Group folded wings so setBirdFlying toggles them together
  const foldedGroup = new THREE.Group();
  body.add(foldedGroup);
  if (foldL) foldedGroup.add(foldL);
  if (foldR) foldedGroup.add(foldR);

  const openWings = [];
  if (openL) { openL.userData.lado = -1; openL.visible = false; openWings.push(openL); }
  if (openR) { openR.userData.lado = 1; openR.visible = false; openWings.push(openR); }

  const legs = [legL, legR].filter(Boolean);

  return {
    g: root,
    partes: { cuerpo: body, cabeza: head, plegadas: foldedGroup, abiertas: openWings, cola: tail, patas: legs },
    chico: isSmall
  };
}

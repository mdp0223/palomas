import * as THREE from 'three';
import { createPanel, drawText, PALETTE, PX_PER_M } from './ui3d.js';
import { getSharedToonGradientMap, makeToonMat } from './stylized-art.js';
import { createSculptedBirdFromGlb } from './models.js';

const gradientMap = getSharedToonGradientMap();
const matCache = new Map();
function toonMat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) {
    matCache.set(key, makeToonMat({ gradientMap, color, shared: true, ...opts }));
  }
  return matCache.get(key);
}

const sphereGeo = new THREE.SphereGeometry(1, 16, 12);
sphereGeo.userData.shared = true;
const coneGeo = new THREE.ConeGeometry(1, 1, 8);
coneGeo.userData.shared = true;
const legGeo = new THREE.CylinderGeometry(1, 1, 1, 5);
legGeo.userData.shared = true;
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
boxGeo.userData.shared = true;

function addPart(geo, mat, [x, y, z], [sx, sy, sz], parent, castShadow = false) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.castShadow = castShadow;
  parent.add(m);
  return m;
}

const SPECIES_COLORS = {
  paloma: { cuerpo: 0x8b949e, ala: 0x9ea8b8, raya: 0x3a3f4a, cabeza: 0x6a727c, cuello: 0x4f8a72, pico: 0x2b2b2b, pata: 0xc8645a, ojo: 0xff8a1a, cola: 0x4a505c },
  palomon: { cuerpo: 0x6f7780, ala: 0x828c98, raya: 0x2a2d34, cabeza: 0x575d64, cuello: 0x7a4f9a, pico: 0x2b2b2b, pata: 0xc8645a, ojo: 0xff3a1a, cola: 0x3a3f4a },
  benteveo: { cuerpo: 0xffd53f, ala: 0x8a5b3b, raya: 0x6a4020, cabeza: 0x1a1a1a, cuello: 0xffffff, pico: 0x1a1a1a, pata: 0x333333, ojo: 0x111111, cola: 0x8a5b3b },
  cardenal: { cuerpo: 0xd8d8d8, ala: 0x707070, raya: 0x404040, cabeza: 0xdf1a1a, cuello: 0xdf1a1a, pico: 0xf0f0f0, pata: 0x333333, ojo: 0x111111, cola: 0x505050 },
  celeste: { cuerpo: 0x39b6ef, ala: 0x1f70a0, raya: 0x103a50, cabeza: 0x1f90c8, cuello: 0x9fe0ff, pico: 0x222222, pata: 0x333333, ojo: 0x111111, cola: 0x103a50 }
};

export const SONG_BIRDS = ['benteveo', 'cardenal', 'celeste'];

export function createBirdModel(species) {
  const c = SPECIES_COLORS[species] || SPECIES_COLORS.paloma;
  const isSmall = SONG_BIRDS.includes(species);
  const glbBird = createSculptedBirdFromGlb(species, c, isSmall);
  if (glbBird) return glbBird;

  const root = new THREE.Group();
  const scaler = new THREE.Group();
  scaler.scale.setScalar(isSmall ? 0.5 : species === 'palomon' ? 1.6 : 1);
  root.add(scaler);

  const body = new THREE.Group();
  body.position.y = 0.11;
  scaler.add(body);

  addPart(sphereGeo, toonMat(c.cuerpo), [0, 0, 0], [0.075, 0.068, 0.12], body, true);
  addPart(sphereGeo, toonMat(c.cuello), [0, 0.035, -0.07], [0.055, 0.06, 0.05], body, true);

  const tail = addPart(boxGeo, toonMat(c.cola), [0, 0.012, 0.15], [0.06, 0.012, 0.09], body, true);
  tail.rotation.x = -0.25;

  const foldedWings = new THREE.Group();
  body.add(foldedWings);

  const openWings = [];
  for (const side of [-1, 1]) {
    addPart(sphereGeo, toonMat(c.ala), [side * 0.058, 0.012, 0.025], [0.022, 0.045, 0.1], foldedWings, true);
    addPart(sphereGeo, toonMat(c.raya), [side * 0.07, 0, 0.07], [0.012, 0.03, 0.025], foldedWings);

    const wing = new THREE.Group();
    wing.position.set(side * 0.05, 0.03, -0.01);
    body.add(wing);
    addPart(sphereGeo, toonMat(c.ala), [side * 0.15, 0, 0.02], [0.15, 0.012, 0.07], wing, true);
    addPart(sphereGeo, toonMat(c.raya), [side * 0.24, 0.002, 0.045], [0.06, 0.013, 0.04], wing);
    wing.userData.lado = side;
    wing.visible = false;
    openWings.push(wing);
  }

  const head = new THREE.Group();
  head.position.set(0, 0.085, -0.1);
  body.add(head);
  addPart(sphereGeo, toonMat(c.cabeza), [0, 0, 0], [0.04, 0.042, 0.045], head, true);

  const beak = addPart(coneGeo, toonMat(c.pico), [0, -0.005, -0.055], [0.011, 0.03, 0.011], head);
  beak.rotation.x = -Math.PI / 2;
  if (!isSmall) addPart(sphereGeo, toonMat(0xf2f2f2), [0, 0.005, -0.04], [0.012, 0.008, 0.01], head);

  for (const side of [-1, 1]) {
    addPart(sphereGeo, toonMat(c.ojo), [side * 0.03, 0.012, -0.02], [0.009, 0.009, 0.009], head);
    addPart(sphereGeo, toonMat(0x050505), [side * 0.037, 0.012, -0.022], [0.0042, 0.0042, 0.0042], head);
  }

  if (species === 'benteveo') addPart(sphereGeo, toonMat(0xffffff), [0, 0.02, -0.005], [0.043, 0.01, 0.04], head);
  if (species === 'cardenal') {
    const crest = addPart(coneGeo, toonMat(0xdf1a1a), [0, 0.05, 0.01], [0.015, 0.05, 0.02], head);
    crest.rotation.x = 0.4;
  }

  const legs = [];
  for (const side of [-1, 1]) {
    legs.push(addPart(legGeo, toonMat(c.pata), [side * 0.025, 0.03, -0.01], [0.006, 0.06, 0.006], scaler));
  }

  return {
    g: root,
    partes: { cuerpo: body, cabeza: head, plegadas: foldedWings, abiertas: openWings, cola: tail, patas: legs },
    chico: isSmall
  };
}

export function setBirdFlying(partes, flying, flapAngle = 0) {
  partes.plegadas.visible = !flying;
  for (const w of partes.abiertas) {
    w.visible = flying;
    w.rotation.z = w.userData.lado * flapAngle;
  }
  for (const l of partes.patas) l.visible = !flying;
}

const fxGeos = {
  pluma: new THREE.PlaneGeometry(0.05, 0.016),
  confeti: new THREE.PlaneGeometry(0.016, 0.016),
  humo: new THREE.SphereGeometry(0.05, 10, 8),
  chispa: new THREE.SphereGeometry(0.009, 6, 4),
  tiro: new THREE.CylinderGeometry(0.003, 0.003, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5),
  destello: new THREE.SphereGeometry(0.02, 8, 6)
};
for (const geo of Object.values(fxGeos)) geo.userData.shared = true;

const CONFETTI_COLORS = [0xe8908d, 0xe9cf76, 0x93cb8d, 0x95b3ee, 0xbfa3c9, 0xe8b080];
export const FX_CYCLE = ['plumas', 'confeti', 'puf', 'chispas'];

export function createEffects(parentGroup) {
  const items = [];
  const meshPools = new Map(); // geo -> Mesh[]
  const cartelPool = [];
  const rand = (a, b) => a + Math.random() * (b - a);
  const randDir = () => new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize();

  function acquireMesh(geo, color, opaca, aditivo) {
    let pool = meshPools.get(geo);
    if (!pool) {
      pool = [];
      meshPools.set(geo, pool);
    }
    let m = pool.pop();
    if (!m) {
      m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: opaca,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: aditivo ? THREE.AdditiveBlending : THREE.NormalBlending
        })
      );
    } else {
      m.material.color.setHex(color);
      m.material.opacity = opaca;
      m.material.blending = aditivo ? THREE.AdditiveBlending : THREE.NormalBlending;
    }
    m.visible = true;
    m.scale.set(1, 1, 1);
    return m;
  }

  function releaseItem(p) {
    p.m.visible = false;
    parentGroup.remove(p.m);
    if (p.cartel) {
      if (cartelPool.length < 16) cartelPool.push(p.m);
      else {
        p.m.material.map?.dispose?.();
        p.m.material.dispose();
        p.m.geometry.dispose();
      }
    } else if (p.geo) {
      let pool = meshPools.get(p.geo);
      if (!pool) {
        pool = [];
        meshPools.set(p.geo, pool);
      }
      if (pool.length < 96) pool.push(p.m);
      else p.m.material.dispose();
    }
  }

  function spawn(geo, color, pos, { vel, gravedad = 0, freno = 0, vida = 1, gira = 0, crece = 0, opaca = 1, aditivo = false, vaiven = 0 }) {
    const m = acquireMesh(geo, color, opaca, aditivo);
    m.position.copy(pos);
    m.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
    parentGroup.add(m);
    items.push({ m, geo, vel, gravedad, freno, vida, t: 0, gira, crece, opaca, vaiven, fase: rand(0, 6) });
  }

  function estallar(kind, pos) {
    if (kind === 'plumas') {
      for (let i = 0; i < 26; i++) {
        spawn(fxGeos.pluma, i % 3 ? 0xf4f6fa : 0x9ea8b8, pos, {
          vel: randDir().multiplyScalar(rand(0.4, 1.1)),
          gravedad: -0.25,
          freno: 2.2,
          vida: rand(1.6, 2.4),
          gira: 4,
          vaiven: 0.25
        });
      }
    } else if (kind === 'confeti') {
      for (let i = 0; i < 28; i++) {
        spawn(fxGeos.confeti, CONFETTI_COLORS[i % CONFETTI_COLORS.length], pos, {
          vel: randDir().multiplyScalar(rand(0.8, 1.8)).add(new THREE.Vector3(0, 0.8, 0)),
          gravedad: -1.6,
          freno: 1.2,
          vida: rand(1.2, 1.8),
          gira: 9
        });
      }
    } else if (kind === 'puf') {
      for (let i = 0; i < 9; i++) {
        spawn(fxGeos.humo, 0xe8e8e8, pos.clone().add(randDir().multiplyScalar(0.04)), {
          vel: randDir().multiplyScalar(0.25),
          freno: 2,
          vida: 0.8,
          crece: 3,
          opaca: 0.85
        });
      }
      for (let i = 0; i < 6; i++) {
        spawn(fxGeos.pluma, 0xf4f6fa, pos, {
          vel: randDir().multiplyScalar(0.5),
          gravedad: -0.2,
          freno: 2.5,
          vida: 1.6,
          gira: 4,
          vaiven: 0.2
        });
      }
    } else if (kind === 'chispas') {
      spawn(fxGeos.destello, 0xf5e8c8, pos, { vel: new THREE.Vector3(), vida: 0.18, crece: 7, aditivo: true, opaca: 0.6 });
      for (let i = 0; i < 16; i++) {
        spawn(fxGeos.chispa, i % 2 ? 0xf0c070 : 0xe0805c, pos, {
          vel: randDir().multiplyScalar(rand(1.2, 2.4)),
          gravedad: -2,
          freno: 1.5,
          vida: rand(0.4, 0.7),
          aditivo: true
        });
      }
    } else if (kind === 'fuegos') {
      spawn(fxGeos.destello, 0xf5f2e0, pos, { vel: new THREE.Vector3(), vida: 0.25, crece: 9, aditivo: true, opaca: 0.6 });
      for (let i = 0; i < 26; i++) {
        spawn(fxGeos.chispa, CONFETTI_COLORS[i % CONFETTI_COLORS.length], pos, {
          vel: randDir().multiplyScalar(rand(1.4, 2.2)),
          gravedad: -0.8,
          freno: 1.2,
          vida: rand(0.8, 1.3),
          aditivo: true
        });
      }
      for (let i = 0; i < 16; i++) {
        spawn(fxGeos.confeti, 0xffd53f, pos, {
          vel: randDir().multiplyScalar(rand(0.6, 1.2)).add(new THREE.Vector3(0, 0.6, 0)),
          gravedad: -1.4,
          freno: 1.2,
          vida: 1.6,
          gira: 9
        });
      }
    }
  }

  function tiro(from, to, color = 0xfff0c8) {
    const m = acquireMesh(fxGeos.tiro, color, 0.95, true);
    m.rotation.set(0, 0, 0);
    m.position.copy(from);
    m.lookAt(parentGroup.localToWorld(to.clone()));
    m.scale.set(1.6, 1.6, from.distanceTo(to));
    parentGroup.add(m);
    items.push({ m, geo: fxGeos.tiro, vel: new THREE.Vector3(), vida: 0.12, t: 0, gravedad: 0, freno: 0, gira: 0, crece: 0, opaca: 0.95, vaiven: 0 });
  }

  function texto(label, pos, color = PALETTE.acento, lookTarget) {
    const paint = (ctx, w, h) => {
      ctx.lineWidth = 10;
      ctx.strokeStyle = 'rgba(0,0,0,0.75)';
      ctx.font = `900 ${0.05 * PX_PER_M}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeText(label, w / 2, h / 2);
      drawText(ctx, label, w / 2, h / 2, 0.05 * PX_PER_M, color, { peso: 900 });
    };
    let m = cartelPool.pop();
    if (!m) {
      m = createPanel(0.16, 0.07, paint);
      m.material.depthWrite = false;
    } else {
      m.userData.repintar(paint);
    }
    m.visible = true;
    m.scale.set(1, 1, 1);
    m.material.opacity = 1;
    m.rotation.set(0, 0, 0);
    m.position.copy(pos);
    if (lookTarget) m.lookAt(lookTarget);
    parentGroup.add(m);
    items.push({ m, vel: new THREE.Vector3(0, 0.25, 0), vida: 1, t: 0, gravedad: 0, freno: 0, gira: 0, crece: 0.4, opaca: 1, vaiven: 0, cartel: true });
  }

  function cada(dt) {
    for (let i = items.length - 1; i >= 0; i--) {
      const p = items[i];
      p.t += dt;
      const k = p.t / p.vida;
      if (k >= 1) {
        releaseItem(p);
        items.splice(i, 1);
        continue;
      }
      p.vel.y += p.gravedad * dt;
      p.vel.multiplyScalar(Math.max(0, 1 - p.freno * dt));
      p.m.position.addScaledVector(p.vel, dt);
      if (p.vaiven) p.m.position.x += Math.sin(p.t * 5 + p.fase) * p.vaiven * dt;
      if (p.gira) {
        p.m.rotation.x += p.gira * dt;
        p.m.rotation.y += p.gira * 0.7 * dt;
      }
      if (p.crece) p.m.scale.setScalar(1 + p.crece * k);
      p.m.material.opacity = p.opaca * (k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4);
    }
  }

  function vaciar() {
    for (const p of items) releaseItem(p);
    items.length = 0;
    for (const pool of meshPools.values()) {
      for (const m of pool) m.material.dispose();
      pool.length = 0;
    }
    for (const m of cartelPool) {
      m.material.map?.dispose?.();
      m.material.dispose();
      m.geometry.dispose();
    }
    cartelPool.length = 0;
  }

  return { estallar, tiro, texto, cada, vaciar };
}

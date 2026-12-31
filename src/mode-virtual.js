import * as THREE from 'three';
import { createBirdModel, createEffects, FX_CYCLE, setBirdFlying, SONG_BIRDS } from './birds.js';
import { createMatch, levelConfig, summarizeMatch } from './rules.js';
import { createButton, createPanel, drawCardBg, drawHeart, drawText, followPanel, PALETTE, PX_PER_M, snapPanel } from './ui3d.js';
import { createWeaponSystem, GRENADES_PER_ROUND } from './weapons.js';
import { createLightMonitor, getPalomasAdvice } from './light-advisor.js';
import { buildIllustratedPlazaEnvironment } from './stylized-art.js';

const CONE_RAD = (55 * Math.PI) / 180;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function randomLandingPoint() {
  const ang = (Math.random() * 2 - 1) * CONE_RAD;
  const dist = 1.1 + Math.random() * 1.6;
  return new THREE.Vector3(Math.sin(ang) * dist, 0, -Math.cos(ang) * dist);
}

function inPlayCone(p, headY) {
  const dist = Math.hypot(p.x, p.z);
  const ang = Math.atan2(p.x, -p.z);
  return dist >= 0.9 && dist <= 3.2 && Math.abs(ang) <= CONE_RAD && p.y >= 0.3 && p.y <= headY - 0.25;
}

function pointInPoly(poly, x, z) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

const hitMat = new THREE.MeshBasicMaterial({ visible: false });
hitMat.userData.shared = true;
const bigHitGeo = new THREE.SphereGeometry(0.2, 10, 8);
bigHitGeo.userData.shared = true;
const smallHitGeo = new THREE.SphereGeometry(0.1, 10, 8);
smallHitGeo.userData.shared = true;
const shadowGeo = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2);
shadowGeo.userData.shared = true;
const shadowMat = new THREE.MeshBasicMaterial({
  color: 0x000000,
  transparent: true,
  opacity: 0.28,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -2
});
shadowMat.userData.shared = true;

export function startVirtualPigeons(session, { sfx, guardado, jugador = 'Jugador 1', ronda = 60, meta, sharedMapId = '', sharedMapApi = null, alActualizarLuz = null }) {
  const { mundo, tocable, quitar, vaciar, cada, vibrar } = session;
  const datos = guardado.datos;
  const mrLightMonitor = createLightMonitor({ intervalMs: 2000, confirmCount: 2 });
  let mrLightWarn = '';

  let phase = 'menu';
  let match = null;
  let spawnTimer = 0;
  let nextBirdId = 0;
  let fxIdx = 0;
  let grenades = 0;
  const birds = [];

  const floorGroup = new THREE.Group();
  mundo.add(floorGroup);

  let plazaEnv = null;
  const plazaColliders = [];
  if (!session.hayPassthrough()) {
    const aniso = Math.min(4, session.renderer.capabilities.getMaxAnisotropy());
    plazaEnv = buildIllustratedPlazaEnvironment(floorGroup, session.escena, aniso);
    session.escena.background = new THREE.Color(plazaEnv.bgHex);
    session.escena.fog = new THREE.Fog(plazaEnv.fogHex, 28, 210);
    plazaEnv.envGroup.traverse((o) => {
      if (o.isMesh) plazaColliders.push(o);
    });
  }

  let loadedSharedMap = null;
  if (sharedMapId && sharedMapApi && !session.hayPassthrough()) {
    sharedMapApi.loadSharedMap(session.escena, sharedMapId, {
      renderer: session.renderer,
      camera: session.camara,
      THREE,
      defaultObjects: plazaEnv ? [plazaEnv.envGroup, plazaEnv.skyDome] : []
    }).then((loaded) => {
      loadedSharedMap = loaded;
      session.escena.fog = null;
      if (loaded?.colliderMeshes?.length) {
        const ray = new THREE.Raycaster();
        const origin = new THREE.Vector3();
        const down = new THREE.Vector3(0, -1, 0);
        const sampled = [];
        for (let x = -2.4; x <= 2.4; x += 0.6) {
          for (let z = -3.8; z <= -0.8; z += 0.6) {
            origin.set(x, 2.5, z);
            ray.set(origin, down);
            const hits = ray.intersectObjects(loaded.colliderMeshes, false);
            if (hits.length) {
              const loc = floorGroup.worldToLocal(hits[0].point.clone());
              if (inPlayCone(loc, floorHeight())) sampled.push(loc);
            }
          }
        }
        if (sampled.length) planePoints = sampled;
      }
    }).catch((err) => {
      console.warn('[palomas] Error cargando mapa escaneado:', err);
    });
  }

  const floorHeight = () => (session.espacio === 'local-floor' && mundo.position.y > 0.6 ? mundo.position.y : 1.5);
  const fx = createEffects(floorGroup);

  const weapons = createWeaponSystem(session, {
    sfx,
    juego: {
      objetivo: (id) => id.startsWith('ave-'),
      puedeTirar: () => phase === 'jugando',
      total: () => datos.total || 0,
      granadas: () => grenades,
      usarGranada: () => (grenades > 0 ? (grenades--, true) : false),
      aves: () => birds,
      golpearAve: (bird, src, pos, tag) => hitBird(bird, src, pos, tag),
      piso: () => floorGroup.getWorldPosition(new THREE.Vector3()).y,
      colisionadores: () => [
        ...(loadedSharedMap?.colliderMeshes || []),
        ...(plazaEnv?.envGroup?.visible ? plazaColliders : [])
      ],
      tiro: (a, b) => {
        fx.tiro(floorGroup.worldToLocal(a.clone()), floorGroup.worldToLocal(b.clone()));
        session.xrKit?.audio?.playGunshot?.('pistol', a);
        spookBirdsNear(b, 5.2);
      },
      explotar: (pos, src) => explodeGrenade(pos, src),
      laser: datos.laser !== false,
      guardarLaser: (v) => {
        datos.laser = v;
        guardado.guardar();
      }
    }
  });

  const tmpSpookPos = new THREE.Vector3();
  function spookBirdsNear(worldPos, radius = 4.5) {
    if (phase !== 'jugando' || !worldPos) return;
    for (const b of birds) {
      if (b.fase !== 'posada' && b.fase !== 'llega') continue;
      b.caja.getWorldPosition(tmpSpookPos);
      if (tmpSpookPos.distanceTo(worldPos) <= radius) {
        flyAway(b, true);
        session.xrKit?.audio?.playBird?.('spook', tmpSpookPos);
      }
    }
  }

  function explodeGrenade(worldPos, source) {
    if (phase !== 'jugando') return;
    fx.estallar('fuegos', floorGroup.worldToLocal(worldPos.clone()));
    sfx.efecto('fuegos');
    session.xrKit?.audio?.playGunshot?.('bazooka', worldPos);
    spookBirdsNear(worldPos, 8.5);
    for (const b of [...birds]) {
      const p = b.caja.getWorldPosition(new THREE.Vector3());
      if (p.distanceTo(worldPos) < 1.2 && b.fase !== 'mareado') hitBird(b, source, p);
      if (phase !== 'jugando') break;
    }
  }

  const menuGroup = new THREE.Group();
  const hudGroup = new THREE.Group();
  hudGroup.visible = false;
  mundo.add(menuGroup, hudGroup);

  // Decorative bird previews beside the menu
  const previewGroup = new THREE.Group();
  menuGroup.add(previewGroup);
  const spinners = [];
  for (const [sp, x, tag, col] of [
    ['paloma', -0.38, 'SÍ', PALETTE.bien],
    ['benteveo', 0.38, 'NO', PALETTE.mal]
  ]) {
    const m = createBirdModel(sp);
    m.g.position.set(x, -0.1, 0.03);
    m.g.scale.setScalar(sp === 'paloma' ? 0.75 : 1.2);
    previewGroup.add(m.g);
    spinners.push(m.g);

    const badge = createPanel(0.14, 0.09, (ctx, w, h) => {
      drawCardBg(ctx, w, h, 'rgba(27,26,23,0.9)', col);
      drawText(ctx, tag, w / 2, h * 0.38, 0.04 * PX_PER_M, col, { peso: 900 });
      drawText(ctx, sp === 'paloma' ? 'paloma' : 'pajarito', w / 2, h * 0.76, 0.018 * PX_PER_M, PALETTE.texto, { peso: 600 });
    });
    badge.position.set(x, 0.11, 0.02);
    previewGroup.add(badge);
  }

  let menuTilt = 12;
  function clearMenuKeepPreview() {
    if (menuGroup.children.includes(previewGroup)) menuGroup.remove(previewGroup);
    vaciar(menuGroup);
    menuGroup.add(previewGroup);
    previewGroup.visible = false;
  }

  function openMenuPanel(builder, tilt = 12) {
    menuTilt = tilt;
    clearMenuKeepPreview();
    hudGroup.visible = false;
    menuGroup.visible = true;
    snapPanel(session, menuGroup, 0.7, menuTilt);
    builder();
  }

  function addMenuItem(mesh, x, y, id, onClick) {
    mesh.position.set(x, y, id ? 0.01 : 0);
    menuGroup.add(id ? tocable(mesh, id, onClick) : mesh);
    return mesh;
  }

  function showMainMenu() {
    phase = 'menu';
    clearBirds();
    const cfg = levelConfig(datos.nivel);
    openMenuPanel(() => {
      previewGroup.visible = true;
      const h = 0.36;
      addMenuItem(
        createPanel(0.56, h, (ctx, cw) => {
          drawCardBg(ctx, cw, h * PX_PER_M, 'rgba(27,26,23,0.93)');
          drawText(ctx, '¡Fuera palomas!', cw / 2, 0.045 * PX_PER_M, 0.05 * PX_PER_M, PALETTE.acento, { peso: 900 });
          [
            'Apuntá a las palomas grises y apretá el gatillo',
            '(o pellizcá). A los pajaritos de colores NO.',
            'B: Pistola / Tomates / Bate / armas · Y: láser',
            'Agarre y soltá moviendo el brazo: lanzar granada'
          ].forEach((line, i) => drawText(ctx, line, cw / 2, (0.093 + i * 0.026) * PX_PER_M, 0.02 * PX_PER_M, PALETTE.suave, { peso: 500 }));
          drawText(ctx, `Nivel ${cfg.n}: espantá ${meta || cfg.meta} palomas en ${ronda} segundos`, cw / 2, 0.205 * PX_PER_M, 0.022 * PX_PER_M, PALETTE.texto, { peso: 800 });
          drawText(
            ctx,
            `Juega ${jugador}${datos.record ? ` · récord ${datos.record}` : ''} · ${datos.total || 0} palomas en total`,
            cw / 2,
            0.235 * PX_PER_M,
            0.019 * PX_PER_M,
            PALETTE.suave,
            { peso: 600, max: cw - 30 }
          );
        }),
        0,
        0
      );

      addMenuItem(
        createButton(0.24, 0.07, '¡Empezar!', { fondo: PALETTE.acento, color: PALETTE.fondo, borde: PALETTE.acento, px: 0.034 }),
        0,
        -h / 2 + 0.06,
        'empezar',
        startMatch
      );

      const extras = [
        ['Acomodar', 'acomodar', () => { session.recentrar(); snapPanel(session, menuGroup, 0.7, menuTilt); sfx.toque(); }],
        ...(datos.nivel > 1 ? [['Nivel 1', 'nivel-1', () => { datos.nivel = 1; guardado.guardar(); showMainMenu(); }]] : []),
        ['Salir', 'salir', () => session.salir()]
      ];
      extras.forEach(([label, id, fn], idx) => {
        addMenuItem(createButton(0.15, 0.05, label, { px: 0.024 }), (idx - (extras.length - 1) / 2) * 0.17, -h / 2 - 0.04, id, fn);
      });
    });
  }

  let hudPanel = null;
  let lastHudSig = '';

  function buildHud() {
    vaciar(hudGroup);
    hudGroup.visible = true;
    snapPanel(session, hudGroup, 0.62, 32);
    hudPanel = createPanel(0.42, 0.1, () => {});
    hudGroup.add(hudPanel);

    const btnPause = createButton(0.1, 0.055, 'Pausa', { px: 0.024 });
    btnPause.position.set(-0.28, 0, 0.004);
    hudGroup.add(tocable(btnPause, 'pausa', pauseMatch));

    const btnExit = createButton(0.1, 0.055, 'Salir', { px: 0.024 });
    btnExit.position.set(0.28, 0, 0.004);
    hudGroup.add(tocable(btnExit, 'salir-jugando', () => session.salir()));

    lastHudSig = '';
    updateHud();
  }

  function updateHud() {
    if (!match || !hudPanel) return;
    const d = match.datos;
    const sec = Math.ceil(d.tiempo);
    const sig = `${sec}|${d.palomas}|${d.vidas}|${d.racha >= 5}|${mrLightWarn}`;
    if (sig === lastHudSig) return;
    lastHudSig = sig;
    hudPanel.userData.repintar((ctx, w, h) => {
      drawCardBg(ctx, w, h, 'rgba(27,26,23,0.88)', mrLightWarn ? PALETTE.acento : PALETTE.borde);
      const topY = mrLightWarn ? h * 0.36 : h / 2 + 3;
      drawText(ctx, `0:${String(sec).padStart(2, '0')}`, 0.02 * PX_PER_M, topY, 0.032 * PX_PER_M, sec <= 10 ? PALETTE.mal : PALETTE.texto, { alinear: 'left' });
      const met = d.palomas >= d.meta;
      drawText(ctx, `${d.palomas}/${d.meta} palomas${d.racha >= 5 ? ' ×2' : ''}`, w * 0.5, topY, 0.029 * PX_PER_M, met ? PALETTE.bien : PALETTE.acento, { peso: 900 });
      for (let i = 0; i < 3; i++) {
        drawHeart(ctx, w - (0.025 + i * 0.03) * PX_PER_M, topY - 3, 0.012 * PX_PER_M, i < d.vidas ? PALETTE.mal : '#4a4640');
      }
      if (mrLightWarn) {
        drawText(ctx, mrLightWarn, w / 2, h * 0.78, 0.017 * PX_PER_M, PALETTE.acento, { peso: 700, max: w - 20 });
      }
    });
  }

  function startMatch() {
    clearBirds();
    session.recentrar();
    match = createMatch(datos.nivel, { ronda, meta });
    grenades = GRENADES_PER_ROUND;
    spawnTimer = 0.8;
    phase = 'jugando';
    clearMenuKeepPreview();
    buildHud();
    sfx.empezar();
  }

  function pauseMatch() {
    if (phase !== 'jugando') return;
    phase = 'pausa';
    sfx.toque();
    openMenuPanel(() => {
      addMenuItem(
        createPanel(0.4, 0.1, (ctx, w, h) => {
          drawCardBg(ctx, w, h, 'rgba(27,26,23,0.93)');
          drawText(ctx, 'Pausa', w / 2, h / 2 + 3, 0.045 * PX_PER_M, PALETTE.acento, { peso: 900 });
        }),
        0,
        0.06
      );
      addMenuItem(createButton(0.24, 0.07, 'Seguir', { fondo: PALETTE.acento, color: PALETTE.fondo, borde: PALETTE.acento, px: 0.032 }), 0, -0.04, 'seguir', resumeMatch);
      [
        ['Acomodar', 'acomodar', () => { session.recentrar(); snapPanel(session, menuGroup, 0.7, menuTilt); sfx.toque(); }],
        ['Menú', 'menu', showMainMenu],
        ['Salir', 'salir', () => session.salir()]
      ].forEach(([l, id, fn], i) => addMenuItem(createButton(0.15, 0.05, l, { px: 0.024 }), (i - 1) * 0.17, -0.13, id, fn));
    }, 24);
  }

  function resumeMatch() {
    if (phase !== 'pausa') return;
    clearMenuKeepPreview();
    phase = 'jugando';
    hudGroup.visible = true;
    sfx.toque();
  }

  function finishMatch() {
    phase = 'fin';
    const d = match.datos;
    const summary = summarizeMatch(d);
    for (const b of [...birds]) if (b.fase !== 'seva') flyAway(b);
    datos.partidas = (datos.partidas || 0) + 1;
    const isRecord = d.puntos > (datos.record || 0);
    if (isRecord) datos.record = d.puntos;
    const playedLevel = datos.nivel;
    if (summary.gano) datos.nivel = playedLevel + 1;
    guardado.guardar();
    summary.gano ? sfx.gano() : sfx.perdio();
    for (const c of session.controles) vibrar(c.userData.fuente, 0.6, 250);

    const nextCfg = levelConfig(datos.nivel);
    openMenuPanel(() => {
      addMenuItem(
        createPanel(0.58, 0.32, (ctx, w) => {
          drawCardBg(ctx, w, 0.32 * PX_PER_M, 'rgba(27,26,23,0.94)', summary.gano ? PALETTE.bien : PALETTE.borde);
          drawText(ctx, summary.titulo, w / 2, 0.055 * PX_PER_M, 0.06 * PX_PER_M, summary.gano ? PALETTE.bien : PALETTE.acento, { peso: 900, max: w - 30 });
          drawText(ctx, summary.detalle, w / 2, 0.11 * PX_PER_M, 0.022 * PX_PER_M, PALETTE.texto, { peso: 600, max: w - 30 });
          drawText(
            ctx,
            `${d.puntos} ${d.puntos === 1 ? 'punto' : 'puntos'}${isRecord ? ` · ¡récord de ${jugador}!` : ` · récord ${datos.record}`} · racha ${d.mejorRacha}`,
            w / 2,
            0.145 * PX_PER_M,
            0.02 * PX_PER_M,
            isRecord ? PALETTE.acento : PALETTE.suave,
            { peso: 600, max: w - 30 }
          );
          drawText(ctx, summary.gano ? `Sigue el nivel ${nextCfg.n}: ${meta || nextCfg.meta} palomas` : `Otra vez el nivel ${playedLevel}`, w / 2, 0.18 * PX_PER_M, 0.02 * PX_PER_M, PALETTE.suave, { peso: 500 });
        }),
        0,
        0
      );
      addMenuItem(createButton(0.24, 0.07, 'Otra', { fondo: PALETTE.acento, color: PALETTE.fondo, borde: PALETTE.acento, px: 0.036 }), 0, -0.1, 'otra', startMatch);
      [
        ['Menú', 'menu', showMainMenu],
        ['Salir', 'salir', () => session.salir()]
      ].forEach(([l, id, fn], i) => addMenuItem(createButton(0.15, 0.05, l, { px: 0.024 }), (i - 0.5) * 0.17, -0.2, id, fn));
    });
  }

  // Real MR horizontal plane landing spots
  let planePoints = [];
  let lastPlaneScan = 0;
  function scanPlanes(xrFrame, now) {
    if (!xrFrame?.detectedPlanes || now - lastPlaneScan < 1000) return;
    lastPlaneScan = now;
    try {
      const refSpace = session.renderer.xr.getReferenceSpace();
      const pts = [];
      const mat = new THREE.Matrix4();
      xrFrame.detectedPlanes.forEach((plane) => {
        if (plane.orientation !== 'horizontal' || !plane.polygon || plane.polygon.length < 3) return;
        const pose = xrFrame.getPose(plane.planeSpace, refSpace);
        if (!pose) return;
        mat.fromArray(pose.transform.matrix);
        const xs = plane.polygon.map((p) => p.x);
        const zs = plane.polygon.map((p) => p.z);
        for (let i = 0; i < 8; i++) {
          const rx = rand(Math.min(...xs), Math.max(...xs));
          const rz = rand(Math.min(...zs), Math.max(...zs));
          if (!pointInPoly(plane.polygon, rx, rz)) continue;
          const loc = floorGroup.worldToLocal(new THREE.Vector3(rx, 0, rz).applyMatrix4(mat));
          if (inPlayCone(loc, floorHeight())) pts.push(loc);
        }
      });
      planePoints = pts;
    } catch {
      planePoints = [];
    }
  }

  function spawnBird() {
    const r = match.reglas;
    const roll = Math.random();
    const species = roll < r.pajaritos ? pick(SONG_BIRDS) : roll < r.pajaritos + r.palomon ? 'palomon' : 'paloma';
    const { g, partes, chico } = createBirdModel(species);

    const hitBox = new THREE.Mesh(chico ? smallHitGeo : bigHitGeo, hitMat);
    if (species === 'palomon') hitBox.scale.setScalar(1.4);
    hitBox.position.y = chico ? 0.06 : species === 'palomon' ? 0.18 : 0.12;
    g.add(hitBox);

    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.scale.setScalar(chico ? 0.05 : species === 'palomon' ? 0.16 : 0.1);
    floorGroup.add(shadow);

    const hy = floorHeight();
    let dest;
    const perched = birds.filter((b) => !b.chico && b.fase === 'posada');
    if (chico && perched.length && Math.random() < 0.5) {
      const ref = pick(perched).g.position;
      const a = rand(0, Math.PI * 2);
      dest = new THREE.Vector3(ref.x + Math.cos(a) * 0.28, ref.y, ref.z + Math.sin(a) * 0.28);
    } else if (planePoints.length && Math.random() < 0.45) {
      dest = pick(planePoints).clone();
    } else {
      dest = randomLandingPoint();
    }

    const swoop = species === 'paloma' && Math.random() < r.picada;
    if (swoop) dest = new THREE.Vector3(rand(-0.12, 0.12), hy - 0.12, -0.45);

    const enterAng = Math.atan2(dest.x, -dest.z) + rand(-0.7, 0.7);
    const start = new THREE.Vector3(Math.sin(enterAng) * 6, hy + rand(0.4, 1.8), -Math.cos(enterAng) * 6);
    const ctrl = start.clone().lerp(dest, 0.5);
    if (!swoop) ctrl.y += 0.8;

    g.position.copy(start);
    floorGroup.add(g);

    const bird = {
      id: `ave-${nextBirdId++}`,
      especie: species,
      chico,
      g,
      partes,
      caja: hitBox,
      sombra: shadow,
      picada: swoop,
      fase: 'llega',
      t: 0,
      dur: swoop ? 2.6 : (chico ? 1.4 : 2) * rand(0.9, 1.2),
      desde: start,
      ctrl,
      hasta: dest,
      quieta: r.posada * (chico ? 0.75 : 1) * rand(0.8, 1.25),
      rumbo: rand(0, Math.PI * 2),
      paso: 0,
      pica: 0
    };
    setBirdFlying(partes, true);
    birds.push(bird);
    tocable(hitBox, bird.id, (src, hit) => hitBird(bird, src, hit.point));
    if (chico) sfx.pio();
  }

  function flyAway(bird, fast = false) {
    bird.fase = 'seva';
    bird.t = 0;
    bird.dur = fast ? 0.9 : 1.6;
    bird.desde = bird.g.position.clone();
    const out = new THREE.Vector3(bird.desde.x, 0, bird.desde.z).normalize();
    if (!isFinite(out.x)) out.set(0, 0, -1);
    bird.hasta = new THREE.Vector3(bird.desde.x + out.x * 3 + rand(-1, 1), floorHeight() + 2.2, bird.picada ? 3 : bird.desde.z + out.z * 3 - 1);
    bird.ctrl = bird.desde.clone().lerp(bird.hasta, 0.4);
    setBirdFlying(bird.partes, true);
  }

  function removeBird(bird) {
    quitar(bird.caja);
    floorGroup.remove(bird.g, bird.sombra);
    const idx = birds.indexOf(bird);
    if (idx >= 0) birds.splice(idx, 1);
  }

  function clearBirds() {
    for (const b of [...birds]) removeBird(b);
    fx.vaciar();
  }

  function shotOrigin(src) {
    const ctrl = session.controles.find((c) => src && c.userData.fuente === src);
    return ctrl
      ? floorGroup.worldToLocal(ctrl.getWorldPosition(new THREE.Vector3()))
      : floorGroup.worldToLocal(session.camara.localToWorld(new THREE.Vector3(0.12, -0.15, -0.2)));
  }

  function hitBird(bird, source, worldPoint, bonusTag = '') {
    if (phase !== 'jugando' || !birds.includes(bird) || bird.fase === 'mareado') return;
    if (!bonusTag) fx.tiro(shotOrigin(source), floorGroup.worldToLocal(worldPoint.clone()));
    const viewerWorld = mundo.localToWorld(new THREE.Vector3(0, 0, 0));
    const localCenter = floorGroup.worldToLocal(bird.caja.getWorldPosition(new THREE.Vector3()));

    if (bird.chico) {
      match.pajarito();
      sfx.ay();
      session.xrKit?.audio?.playBird?.('hit', worldPoint);
      vibrar(source, 1, 350);
      fx.texto('¡No!', localCenter.clone().add(new THREE.Vector3(0, 0.12, 0)), PALETTE.mal, viewerWorld);
      quitar(bird.caja);
      bird.fase = 'mareado';
      bird.t = 0;
      setBirdFlying(bird.partes, true);
      updateHud();
      if (match.terminada()) finishMatch();
      return;
    }

    const kind = bird.especie === 'palomon' ? 'palomon' : bird.picada && bird.fase === 'llega' ? 'picada' : bird.fase === 'posada' ? 'posada' : 'volando';
    const prevCount = match.datos.palomas;
    const pts = match.paloma(kind);
    datos.total = (datos.total || 0) + 1;
    const effect = bird.especie === 'palomon' ? 'fuegos' : FX_CYCLE[fxIdx++ % FX_CYCLE.length];

    fx.estallar(effect, localCenter);
    fx.texto(
      bonusTag ? `${bonusTag} +${pts}` : `+${pts}`,
      localCenter.clone().add(new THREE.Vector3(0, 0.12, 0)),
      bonusTag ? '#fde047' : bird.especie === 'palomon' ? '#ffd23f' : PALETTE.acento,
      viewerWorld
    );
    sfx.efecto(effect);
    session.xrKit?.audio?.playBird?.('hit', worldPoint);
    vibrar(source, 0.75, 75);
    removeBird(bird);
    spookBirdsNear(worldPoint, 4.2);

    if (prevCount < match.datos.meta && match.datos.palomas >= match.datos.meta) {
      sfx.meta();
      fx.texto('¡Meta!', floorGroup.worldToLocal(hudGroup.localToWorld(new THREE.Vector3(0, 0.1, 0))), PALETTE.bien, viewerWorld);
    }
    updateHud();
  }

  session.alGatilloLibre = (source) => {
    if (phase !== 'jugando') return;
    match.errado();
    sfx.disparo();
    vibrar(source, 0.3, 30);
    const ctrl = session.controles.find((c) => source && c.userData.fuente === source);
    if (ctrl) {
      const orig = ctrl.getWorldPosition(new THREE.Vector3());
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(ctrl.getWorldQuaternion(new THREE.Quaternion()));
      const endPt = orig.clone().addScaledVector(dir, 4);
      fx.tiro(floorGroup.worldToLocal(orig.clone()), floorGroup.worldToLocal(endPt.clone()));
      session.xrKit?.audio?.playGunshot?.('pistol', orig);
      spookBirdsNear(endPt, 5.2);
    }
    updateHud();
  };

  const quadBezier = (a, b, c, t, out) =>
    out.set(0, 0, 0).addScaledVector(a, (1 - t) * (1 - t)).addScaledVector(b, 2 * t * (1 - t)).addScaledVector(c, t * t);
  const deltaV = new THREE.Vector3();
  const prevV = new THREE.Vector3();

  function updateBird(bird, dt, now) {
    bird.t += dt;
    const pos = bird.g.position;
    prevV.copy(pos);

    if (bird.fase === 'llega' || bird.fase === 'seva') {
      const k = Math.min(1, bird.t / bird.dur);
      const ease = bird.fase === 'llega' ? 1 - (1 - k) * (1 - k) : k * k;
      quadBezier(bird.desde, bird.ctrl, bird.hasta, ease, pos);
      setBirdFlying(bird.partes, true, Math.sin((now / 1000) * (bird.chico ? 40 : 24)) * 0.7);
      deltaV.subVectors(pos, prevV);
      if (deltaV.lengthSq() > 1e-8) bird.g.rotation.y = Math.atan2(-deltaV.x, -deltaV.z);
      if (k >= 1) {
        if (bird.fase === 'seva') {
          removeBird(bird);
          return;
        }
        if (bird.picada) {
          flyAway(bird, true);
          sfx.aleteo();
          session.xrKit?.audio?.playBird?.('flutter', bird.g.getWorldPosition(tmpSpookPos));
          return;
        }
        bird.fase = 'posada';
        bird.t = 0;
        setBirdFlying(bird.partes, false);
        if (!bird.chico && Math.random() < 0.5) {
          sfx.cucu();
          session.xrKit?.audio?.playBird?.('coo', bird.g.getWorldPosition(tmpSpookPos));
        }
      }
    } else if (bird.fase === 'posada') {
      const onFloor = bird.hasta.y < 0.05;
      bird.paso -= dt;
      if (bird.paso <= 0) {
        bird.paso = rand(0.6, 1.6);
        bird.rumbo = bird.g.rotation.y + rand(-1.4, 1.4);
        bird.pica = Math.random() < 0.4 ? 0.5 : 0;
      }
      if (bird.pica > 0) {
        bird.pica -= dt;
        bird.partes.cabeza.rotation.x = -Math.sin(((0.5 - bird.pica) / 0.5) * Math.PI * 2) * 0.9;
      } else {
        bird.partes.cabeza.rotation.x = 0;
        bird.g.rotation.y += (bird.rumbo - bird.g.rotation.y) * Math.min(1, dt * 4);
        if (onFloor) {
          const spd = bird.chico ? 0.18 * Math.max(0, Math.sin(bird.t * 9)) : 0.09;
          deltaV.set(-Math.sin(bird.g.rotation.y), 0, -Math.cos(bird.g.rotation.y)).multiplyScalar(spd * dt);
          pos.add(deltaV);
          if (!inPlayCone({ x: pos.x, y: 0.5, z: pos.z }, 2) || pos.distanceTo(bird.hasta) > 0.6) {
            bird.rumbo = Math.atan2(-(bird.hasta.x - pos.x), -(bird.hasta.z - pos.z));
          }
        }
        bird.partes.cabeza.position.z = -0.1 + Math.sin(bird.t * 10) * 0.012;
        pos.y = bird.hasta.y + (bird.chico ? Math.abs(Math.sin(bird.t * 9)) * 0.025 : 0);
      }
      if (bird.t >= bird.quieta) {
        flyAway(bird);
        if (!bird.chico) match.escapo();
      }
    } else if (bird.fase === 'mareado') {
      bird.g.rotation.y += dt * 14;
      pos.y += dt * 0.4;
      setBirdFlying(bird.partes, true, Math.sin((now / 1000) * 40) * 0.7);
      if (bird.t > 0.8) flyAway(bird, true);
    }

    bird.sombra.position.set(pos.x, bird.hasta && bird.fase === 'posada' ? bird.hasta.y + 0.006 : 0.006, pos.z);
    bird.sombra.visible = bird.fase === 'posada' || pos.y < 1;
  }

  cada((now, dt, xrFrame) => {
    const xrSess = session.sesion?.();
    if (sharedMapApi?.updateSharedMapCalibrationVR(xrSess, dt, { camera: session.camara })) {
      return;
    }
    followPanel(session, menuGroup, 0.7, menuTilt, dt);
    followPanel(session, hudGroup, 0.62, 32, dt);
    floorGroup.position.y = -floorHeight();
    scanPlanes(xrFrame, now);
    if (session.hayPassthrough?.() && xrFrame) {
      const est = session.luzEstimada?.(xrFrame);
      if (est) {
        const lRes = mrLightMonitor.sampleXR(est, now);
        if (lRes.changed && lRes.state) {
          alActualizarLuz?.(lRes.state);
          const adv = getPalomasAdvice(lRes.state, { vrSupported: true, arSupported: true, camOn: false });
          mrLightWarn = adv.meta.poorForMR ? adv.xrShortTip : '';
        }
      }
    }
    for (const sp of spinners) sp.rotation.y += dt * 0.8;
    fx.cada(dt);
    weapons.cada(dt);

    if (phase === 'jugando' && ((xrSess?.visibilityState && xrSess.visibilityState !== 'visible') || session.xrKit?.isSystemPaused || session.xrKit?.menu?.isOpen)) pauseMatch();

    if (phase === 'jugando') {
      match.pasar(dt);
      spawnTimer -= dt;
      if (spawnTimer <= 0 && birds.length < 12) {
        spawnBird();
        spawnTimer = match.reglas.cada * rand(0.7, 1.3);
      }
      updateHud();
      if (match.terminada()) finishMatch();
    }
    if (phase !== 'pausa') {
      for (const b of [...birds]) updateBird(b, dt, now);
    }
  });

  session.alPausar = pauseMatch;
  session.alCerrar = () => {
    if (loadedSharedMap && sharedMapApi) {
      sharedMapApi.unloadSharedMap(session.escena);
      loadedSharedMap = null;
    }
    plazaEnv?.dispose();
    plazaEnv = null;
    clearBirds();
    weapons.cerrar();
  };

  showMainMenu();
}

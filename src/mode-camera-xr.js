import * as THREE from 'three';
import { createEffects, FX_CYCLE } from './birds.js';
import { createMatch, summarizeMatch } from './rules.js';
import { createButton, createPanel, drawCardBg, drawHeart, drawText, followPanel, PALETTE, PX_PER_M, snapPanel } from './ui3d.js';
import { AI_DISTANCE_PROFILES, AI_SENSITIVITY_PRESETS, createBirdTracker, createCameraWatchdog } from './vision.js';
import { createWeaponSystem, GRENADES_PER_ROUND } from './weapons.js';
import { createLightMonitor, getPalomasAdvice } from './light-advisor.js';

const DEG = Math.PI / 180;
const DEFAULT_CAL = { fov: 72, yaw: 0, pitch: 0 };

function uvToWorldDir(u, v, aspect, cal, headQuat) {
  const th = Math.tan((cal.fov / 2) * DEG);
  const tv = th / aspect;
  const dir = new THREE.Vector3((2 * u - 1) * th, -(2 * v - 1) * tv, -1).normalize();
  dir.applyEuler(new THREE.Euler(cal.pitch * DEG, cal.yaw * DEG, 0, 'YXZ'));
  dir.applyQuaternion(headQuat);
  return dir;
}

export function startCameraXRPigeons(session, { sfx, guardado, jugador = 'Jugador 1', vision, video, reabrirCamara = null, ronda = 90, meta = 3, alVentana, alActualizarLuz = null }) {
  const { mundo, escena, tocable, quitar, vaciar, cada, vibrar } = session;
  const datos = guardado.datos;
  const cal = { ...DEFAULT_CAL, ...(datos.calib || {}) };
  const distProfile = AI_DISTANCE_PROFILES[datos.iaPerfil] || AI_DISTANCE_PROFILES.media;
  const sensPreset = AI_SENSITIVITY_PRESETS[datos.iaSensibilidad] || AI_SENSITIVITY_PRESETS.alta;
  vision?.configurar?.({ umbral: sensPreset.umbral, minBoxPx: distProfile.minBoxPx, inputWidth: distProfile.inputWidth });
  let activeVideo = video;

  let phase = 'menu';
  let match = null;
  let grenades = 0;

  const targetRoot = new THREE.Group();
  escena.add(targetRoot);
  const fx = createEffects(targetRoot);

  const weapons = createWeaponSystem(session, {
    sfx,
    juego: {
      objetivo: (id) => id.startsWith('blanco-'),
      puedeTirar: () => phase === 'jugando',
      total: () => datos.total || 0,
      granadas: () => grenades,
      usarGranada: () => (grenades > 0 ? (grenades--, true) : false),
      piso: () => null,
      tiro: (a, b) => fx.tiro(a, b),
      explotar: (pos, src) => explodeRealGrenade(pos, src),
      camaraReal: {
        get video() {
          return activeVideo;
        },
        cal,
        activa: () => !watchdog.frenada() && Boolean(activeVideo && activeVideo.readyState >= 2 && activeVideo.videoWidth > 0)
      },
      laser: datos.laser !== false,
      guardarLaser: (v) => {
        datos.laser = v;
        guardado.guardar();
      }
    }
  });

  const watchdog = createCameraWatchdog(video);
  const lightMonitor = createLightMonitor({ intervalMs: 1200, confirmCount: 2 });
  let lightTip = '';
  const menuGroup = new THREE.Group();
  const hudGroup = new THREE.Group();
  hudGroup.visible = false;
  mundo.add(menuGroup, hudGroup);

  let menuTilt = 12;
  function openCard(title, lines, buttons, accent = PALETTE.acento, tilt = 12) {
    menuTilt = tilt;
    vaciar(menuGroup);
    hudGroup.visible = false;
    snapPanel(session, menuGroup, 0.7, menuTilt);
    const h = 0.13 + lines.length * 0.028 + 0.08;
    const card = createPanel(0.6, h, (ctx, w) => {
      drawCardBg(ctx, w, h * PX_PER_M, 'rgba(27,26,23,0.93)', accent === PALETTE.bien ? PALETTE.bien : PALETTE.borde);
      drawText(ctx, title, w / 2, 0.05 * PX_PER_M, 0.05 * PX_PER_M, accent, { peso: 900, max: w - 30 });
      lines.forEach((line, i) =>
        drawText(ctx, line, w / 2, (0.1 + i * 0.028) * PX_PER_M, 0.02 * PX_PER_M, i === lines.length - 1 && lines.length > 2 ? PALETTE.suave : PALETTE.texto, { peso: 600, max: w - 30 })
      );
    });
    menuGroup.add(card);

    const [primary, ...rest] = buttons;
    const mainBtn = createButton(0.24, 0.07, primary[0], { fondo: PALETTE.acento, color: PALETTE.fondo, borde: PALETTE.acento, px: 0.032 });
    mainBtn.position.set(0, -h / 2 + 0.055, 0.01);
    menuGroup.add(tocable(mainBtn, primary[1], primary[2]));

    rest.forEach(([label, id, fn], idx) => {
      const b = createButton(0.15, 0.05, label, { px: 0.024 });
      b.position.set((idx - (rest.length - 1) / 2) * 0.17, -h / 2 - 0.04, 0.01);
      menuGroup.add(tocable(b, id, fn));
    });
  }

  function showMenu() {
    phase = 'menu';
    clearTargets();
    openCard(
      `Palomas de verdad · ${jugador}`,
      [
        'Mirá hacia donde haya palomas (una ventana o un balcón).',
        'Acercá la mira del arma al ojo para ver palomas lejanas.',
        `Espantá ${meta} ${meta === 1 ? 'paloma' : 'palomas'} en ${ronda} segundos.`,
        'Stick der. ↑↓: zoom suave (×1 a ×12) · A: alternar zoom · Stick izq.: calibrar.'
      ],
      [
        ['¡Empezar!', 'empezar', startMatch],
        ['Acomodar', 'acomodar', () => { session.recentrar(); snapPanel(session, menuGroup, 0.7, menuTilt); sfx.toque(); }],
        ['Salir', 'salir', () => session.salir()]
      ]
    );
  }

  let hudPanel = null;
  let lastHudSig = '';
  let statusLine = '';

  function buildHud() {
    vaciar(hudGroup);
    hudGroup.visible = true;
    snapPanel(session, hudGroup, 0.62, 32);
    hudPanel = createPanel(0.42, 0.1, () => {});
    hudGroup.add(hudPanel);
    const bPause = createButton(0.1, 0.055, 'Pausa', { px: 0.024 });
    bPause.position.set(-0.28, 0, 0.01);
    hudGroup.add(tocable(bPause, 'pausa', pauseMatch));
    const bExit = createButton(0.1, 0.055, 'Salir', { px: 0.024 });
    bExit.position.set(0.28, 0, 0.01);
    hudGroup.add(tocable(bExit, 'salir-jugando', () => session.salir()));
    lastHudSig = '';
  }

  function updateHud() {
    if (!match || !hudPanel) return;
    const d = match.datos;
    const sec = Math.ceil(d.tiempo);
    const sig = `${sec}|${d.palomas}|${d.vidas}|${statusLine}`;
    if (sig === lastHudSig) return;
    lastHudSig = sig;
    hudPanel.userData.repintar((ctx, w) => {
      drawCardBg(ctx, w, 0.1 * PX_PER_M, 'rgba(27,26,23,0.88)');
      drawText(ctx, `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, 0.02 * PX_PER_M, 0.035 * PX_PER_M, 0.032 * PX_PER_M, sec <= 10 ? PALETTE.mal : PALETTE.texto, { alinear: 'left' });
      drawText(ctx, `${d.palomas}/${d.meta} palomas`, w * 0.52, 0.035 * PX_PER_M, 0.03 * PX_PER_M, d.palomas >= d.meta ? PALETTE.bien : PALETTE.acento, { peso: 900 });
      for (let i = 0; i < 3; i++) {
        drawHeart(ctx, w - (0.025 + i * 0.03) * PX_PER_M, 0.035 * PX_PER_M, 0.012 * PX_PER_M, i < d.vidas ? PALETTE.mal : '#4a4640');
      }
      drawText(ctx, statusLine, w / 2, 0.075 * PX_PER_M, 0.018 * PX_PER_M, PALETTE.suave, { peso: 600, max: w - 20 });
    });
  }

  function startMatch() {
    clearTargets();
    session.recentrar();
    match = createMatch(1, { ronda, meta });
    grenades = GRENADES_PER_ROUND;
    phase = 'jugando';
    vaciar(menuGroup);
    buildHud();
    sfx.empezar();
  }

  function pauseMatch() {
    if (phase !== 'jugando') return;
    phase = 'pausa';
    sfx.toque();
    openCard('Pausa', [], [
      ['Seguir', 'seguir', () => { vaciar(menuGroup); phase = 'jugando'; hudGroup.visible = true; sfx.toque(); }],
      ['Menú', 'menu', showMenu],
      ['Salir', 'salir', () => session.salir()]
    ], PALETTE.acento, 24);
  }

  function finishMatch() {
    phase = 'fin';
    const d = match.datos;
    const summary = summarizeMatch(d);
    const isRec = d.puntos > (datos.recordReal || 0);
    if (isRec) datos.recordReal = d.puntos;
    guardado.guardar();
    summary.gano ? sfx.gano() : sfx.perdio();
    for (const c of session.controles) vibrar(c.userData.fuente, 0.6, 250);
    clearTargets();
    openCard(
      summary.titulo,
      [summary.detalle, `${d.puntos} ${d.puntos === 1 ? 'punto' : 'puntos'}${isRec ? ` · ¡récord de ${jugador}!` : ` · récord ${datos.recordReal}`}`],
      [
        ['Otra', 'otra', startMatch],
        ['Menú', 'menu', showMenu],
        ['Salir', 'salir', () => session.salir()]
      ],
      summary.gano ? PALETTE.bien : PALETTE.acento
    );
  }

  const tracker = createBirdTracker({
    cerca: 5 * DEG,
    minHits: sensPreset.minHits,
    palomaMin: sensPreset.palomaMin
  });
  const markers = new Map();
  const cooldowns = [];
  const ringGeo = new THREE.TorusGeometry(1, 0.035, 6, 40);
  const hitGeo = new THREE.SphereGeometry(1, 10, 8);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const ringMats = {
    paloma: new THREE.MeshBasicMaterial({ color: 0x4cc46a, transparent: true, opacity: 0.88 }),
    otro: new THREE.MeshBasicMaterial({ color: 0xff4d3d, transparent: true, opacity: 0.88 }),
    null: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 })
  };

  const headPos = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const headScale = new THREE.Vector3();
  function readHead() {
    (session.renderer.xr.isPresenting ? session.renderer.xr.getCamera() : session.camara).matrixWorld.decompose(headPos, headQuat, headScale);
  }

  const dirToAng = (d) => ({ az: Math.atan2(d.x, -d.z), el: Math.asin(Math.max(-1, Math.min(1, d.y))) });

  function syncMarker(tr) {
    let m = markers.get(tr.id);
    const kind = tracker.tipo(tr);
    if (!m) {
      const g = new THREE.Group();
      const ring = new THREE.Mesh(ringGeo, ringMats.null);
      const hit = new THREE.Mesh(hitGeo, hitMat);
      g.add(ring, hit);
      targetRoot.add(g);
      tocable(hit, tr.id, (src, h) => hitTarget(tr, src, h.point));
      m = { g, aro: ring, caja: hit, tipo: undefined, rotulo: null };
      markers.set(tr.id, m);
    }
    if (m.tipo !== kind) {
      m.tipo = kind;
      m.aro.material = ringMats[kind] || ringMats.null;
      if (m.rotulo) {
        m.g.remove(m.rotulo);
        m.rotulo.material.map.dispose();
        m.rotulo.material.dispose();
        m.rotulo.geometry.dispose();
      }
      const col = kind === 'paloma' ? PALETTE.bien : kind === 'otro' ? PALETTE.mal : PALETTE.texto;
      const txt = kind === 'paloma' ? 'PALOMA' : kind === 'otro' ? 'NO' : '¿?';
      m.rotulo = createPanel(0.36, 0.12, (ctx, w, h) => {
        drawCardBg(ctx, w, h, 'rgba(27,26,23,0.85)', col);
        drawText(ctx, txt, w / 2, h / 2 + 3, 0.075 * PX_PER_M, col, { peso: 900 });
      });
      m.g.add(m.rotulo);
    }
    const dir = new THREE.Vector3(Math.sin(tr.cx) * Math.cos(tr.cy), Math.sin(tr.cy), -Math.cos(tr.cx) * Math.cos(tr.cy));
    const rad = Math.max(tr.w, tr.h) * 0.6 * tr.dist;
    m.g.position.copy(tr.desde || headPos).addScaledVector(dir, tr.dist);
    m.g.lookAt(headPos);
    m.aro.scale.setScalar(rad);
    m.caja.scale.setScalar(Math.max(rad * 1.3, tr.dist * Math.tan(3.5 * DEG)));
    const ls = tr.dist / 2.5;
    m.rotulo.scale.setScalar(ls);
    m.rotulo.position.set(0, rad + 0.1 * ls, 0.001);
  }

  function removeMarker(id) {
    const m = markers.get(id);
    if (!m) return;
    quitar(m.caja);
    targetRoot.remove(m.g);
    if (m.rotulo) {
      m.rotulo.material.map.dispose();
      m.rotulo.material.dispose();
      m.rotulo.geometry.dispose();
    }
    markers.delete(id);
  }

  function clearTargets() {
    for (const id of [...markers.keys()]) removeMarker(id);
    tracker.pistas.length = 0;
    fx.vaciar();
  }

  function explodeRealGrenade(pos, src) {
    if (phase !== 'jugando') return;
    fx.estallar('fuegos', pos);
    sfx.efecto('fuegos');
    readHead();
    const gDir = pos.clone().sub(headPos).normalize();
    for (const tr of [...tracker.pistas]) {
      const m = markers.get(tr.id);
      if (m && tracker.tipo(tr) && gDir.angleTo(m.g.position.clone().sub(headPos)) < 10 * DEG) {
        hitTarget(tr, src, m.g.position.clone());
      }
      if (phase !== 'jugando') break;
    }
  }

  let fxIdx = 0;
  function hitTarget(tr, src, worldPoint) {
    if (phase !== 'jugando') return;
    const m = markers.get(tr.id);
    const kind = tracker.tipo(tr);
    if (!m || !kind) return;
    const ctrl = session.controles.find((c) => src && c.userData.fuente === src);
    const orig = ctrl ? ctrl.getWorldPosition(new THREE.Vector3()) : session.camara.localToWorld(new THREE.Vector3(0.12, -0.15, -0.2));
    fx.tiro(orig, worldPoint.clone());
    const dir = m.g.position.clone().sub(headPos).normalize();
    const popPos = headPos.clone().addScaledVector(dir, Math.min(2.5, tr.dist));

    cooldowns.push({ az: tr.cx, el: tr.cy, hasta: performance.now() + (kind === 'paloma' ? 3500 : 1500) });
    if (kind === 'paloma') {
      const pts = match.paloma('posada');
      datos.total = (datos.total || 0) + 1;
      const ef = FX_CYCLE[fxIdx++ % FX_CYCLE.length];
      fx.estallar(ef, popPos);
      fx.texto(`+${pts}`, popPos.clone().add(new THREE.Vector3(0, 0.15, 0)), PALETTE.acento, headPos);
      sfx.efecto(ef);
      vibrar(src, 0.7, 70);
    } else {
      match.pajarito();
      fx.texto('¡No!', popPos.clone().add(new THREE.Vector3(0, 0.15, 0)), PALETTE.mal, headPos);
      sfx.ay();
      vibrar(src, 1, 350);
    }
    tracker.sacar(tr);
    removeMarker(tr.id);
    updateHud();
    if (match.terminada()) finishMatch();
  }

  session.alGatilloLibre = (src) => {
    if (phase !== 'jugando') return;
    match.errado();
    sfx.disparo();
    vibrar(src, 0.3, 30);
    const ctrl = session.controles.find((c) => src && c.userData.fuente === src);
    if (ctrl) {
      const o = ctrl.getWorldPosition(new THREE.Vector3());
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(ctrl.getWorldQuaternion(new THREE.Quaternion()));
      fx.tiro(o, o.clone().addScaledVector(d, 6));
    }
  };

  let calDirty = 0;
  let freezeWarned = false;
  let playKickAttempted = false;
  let reopenAttempted = false;
  let reopeningCam = false;
  let startedAt = performance.now();

  async function tryRecoverCamera() {
    if (!reabrirCamara || reopeningCam) return false;
    reopeningCam = true;
    try {
      const nextVideo = await reabrirCamara();
      if (nextVideo) {
        activeVideo = nextVideo;
        watchdog.setVideo(nextVideo);
        watchdog.reset();
        startedAt = performance.now();
        return true;
      }
    } catch {} finally {
      reopeningCam = false;
    }
    return false;
  }

  cada((now, dt) => {
    const xrSess = session.sesion?.();
    if (phase === 'jugando' && ((xrSess?.visibilityState && xrSess.visibilityState !== 'visible') || session.xrKit?.isSystemPaused || session.xrKit?.menu?.isOpen)) {
      phase = 'pausa';
      clearTargets();
      return;
    }
    if (phase === 'pausa') return;
    followPanel(session, menuGroup, 0.7, menuTilt, dt);
    followPanel(session, hudGroup, 0.62, 32, dt);
    fx.cada(dt);
    weapons.cada(dt);

    if (markers.size) {
      readHead();
      for (const m of markers.values()) m.g.lookAt(headPos);
    }

    for (const ctrl of session.controles) {
      const src = ctrl.userData.fuente;
      const axes = src?.gamepad?.axes;
      if (!axes || axes.length < 4 || src.handedness !== 'left') continue;
      const ax = Math.abs(axes[2]) > 0.2 ? axes[2] : 0;
      const ay = Math.abs(axes[3]) > 0.2 ? axes[3] : 0;
      if (ax || ay) {
        cal.yaw -= ax * dt * 8;
        cal.pitch -= ay * dt * 8;
        calDirty = now;
      }
    }
    if (calDirty && now - calDirty > 800) {
      datos.calib = { ...cal };
      guardado.guardar();
      calDirty = 0;
    }

    watchdog.revisar(now);
    if (watchdog.frenada(now)) {
      if (!playKickAttempted && now - startedAt > 1200) {
        playKickAttempted = true;
        activeVideo?.play?.().catch(() => {});
      } else if (!reopenAttempted && reabrirCamara && now - startedAt > 2500) {
        reopenAttempted = true;
        tryRecoverCamera();
      }
    } else {
      playKickAttempted = false;
      reopenAttempted = false;
    }

    if (!freezeWarned && !reopeningCam && alVentana && (phase === 'menu' || phase === 'jugando') && watchdog.frenada(now) && now - startedAt > 4800) {
      freezeWarned = true;
      phase = 'aviso';
      clearTargets();
      openCard(
        'La cámara se frena en el visor',
        [
          'Adentro del visor el Quest a veces frena la cámara web.',
          'Podés reintentar la cámara acá o pasar a la ventana 2D,',
          'donde la detección y el zoom funcionan siempre.'
        ],
        [
          ['Jugar en la ventana', 'ventana', () => { alVentana(); session.salir(); }],
          ['Reintentar cámara', 'reintentar-cam', () => {
            freezeWarned = false;
            reopenAttempted = false;
            playKickAttempted = false;
            tryRecoverCamera().then(() => showMenu());
          }],
          ['Seguir igual', 'seguir-igual', showMenu],
          ['Salir', 'salir', () => session.salir()]
        ]
      );
    }

    if (phase === 'jugando') {
      match.pasar(dt);
      if (!watchdog.frenada(now) && activeVideo) {
        const track = activeVideo.srcObject?.getVideoTracks?.()[0] || null;
        const lRes = lightMonitor.sampleVideo(activeVideo, track, now);
        if (lRes.changed && lRes.state) {
          alActualizarLuz?.(lRes.state);
          const adv = getPalomasAdvice(lRes.state, { vrSupported: true, arSupported: true, camOn: true });
          lightTip = adv.xrShortTip || '';
        }
        // Zoomed AI inference: when looking through the optical scope at distant pigeons,
        // crop right around where the weapon's scope is aiming so the AI spots far-away birds!
        const scopeInfo = weapons.miraReal?.();
        const aiZoom = scopeInfo && scopeInfo.enCamara && scopeInfo.zoom > 1.25 ? Math.min(4.5, scopeInfo.zoom) : 1;
        const pending =
          aiZoom > 1.05
            ? vision.analizar(activeVideo, aiZoom, scopeInfo.centerU, scopeInfo.centerV)
            : vision.analizar(activeVideo);
        if (pending) {
          readHead();
          const snapPos = headPos.clone();
          const snapQuat = headQuat.clone();
          pending.then((boxes) => {
            if (phase !== 'jugando' || watchdog.frenada()) return;
            const tNow = performance.now();
            for (let i = cooldowns.length - 1; i >= 0; i--) if (cooldowns[i].hasta < tNow) cooldowns.splice(i, 1);
            const aspect = (activeVideo.videoWidth || 4) / Math.max(1, activeVideo.videoHeight || 3);
            const th = Math.tan((cal.fov / 2) * DEG);
            const projected = [];
            for (const b of boxes) {
              const dir = uvToWorldDir(b.x + b.w / 2, b.y + b.h / 2, aspect, cal, snapQuat);
              const { az, el } = dirToAng(dir);
              const aw = 2 * Math.atan(b.w * th);
              const ah = 2 * Math.atan((b.h * th) / aspect);
              if (!cooldowns.some((c) => Math.hypot(c.az - az, c.el - el) < Math.max(6 * DEG, aw))) {
                projected.push({ ...b, x: az - aw / 2, y: el - ah / 2, w: aw, h: ah });
              }
            }
            tracker.actualizar(projected, tNow);
            for (const tr of tracker.pistas) {
              const ang = Math.max(tr.w, tr.h);
              const dEst = Math.min(distProfile.dMax, Math.max(distProfile.dMin, distProfile.scaleRef / Math.max(ang, 0.01)));
              tr.dist = tr.dist ? tr.dist + (dEst - tr.dist) * 0.3 : dEst;
              tr.desde = snapPos;
              const kind = tracker.tipo(tr);
              if (!tr.avisado && kind) {
                tr.avisado = true;
                if (kind === 'otro') sfx.pio();
              }
              if (kind) syncMarker(tr);
              else removeMarker(tr.id);
            }
            for (const id of [...markers.keys()]) {
              if (!tracker.pistas.some((t) => t.id === id)) removeMarker(id);
            }
            const nP = tracker.pistas.filter((t) => tracker.tipo(t) === 'paloma').length;
            const nO = tracker.pistas.filter((t) => tracker.tipo(t) === 'otro').length;
            const zNow = weapons.estado().zoom;
            const zTag = zNow > 1.08 ? `Mira ×${zNow.toFixed(1)} · ` : '';
            statusLine = lightTip
              ? lightTip
              : nP || nO
                ? `${zTag}veo ${nP} ${nP === 1 ? 'paloma' : 'palomas'}${nO ? ` y ${nO} pájaros más` : ''}`
                : `${zTag}buscá palomas por la mira (stick der.: zoom)`;
          });
        }
      }
      updateHud();
      if (match.terminada()) finishMatch();
    }
  });

  session.alCerrar = () => {
    clearTargets();
    weapons.cerrar();
  };

  showMenu();
}

import './style.css';
import { audio, sfx } from './audio.js';
import { VERSION_LABEL } from './rules.js';
import { addPlayer, getActivePlayer, getPlayers, getPlayerStore, setActivePlayer } from './storage.js';
import {
  AI_DISTANCE_PROFILES,
  AI_SENSITIVITY_PRESETS,
  createBirdVision,
  listVideoDevices,
  openEnvironmentCamera,
  saveCameraId
} from './vision.js';
import { createXRSession, detectXRCapabilities } from './xr-session.js';
import { startVirtualPigeons } from './mode-virtual.js';
import { startCameraXRPigeons } from './mode-camera-xr.js';
import { startCamera2DPigeons } from './mode-camera-2d.js';
import {
  analyzeVideoLuminance,
  createLightMonitor,
  estimateLightFromClock,
  getPalomasAdvice,
  getSourceLabel,
  loadSharedLightSample,
  measureLightOnce,
  saveSharedLightSample,
  startAmbientLightSensor
} from './light-advisor.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

let xrCaps = { ar: false, vr: false };
let xrChecked = false;
let activePlayer = getActivePlayer();
let lightReport = loadSharedLightSample() || estimateLightFromClock();
let lightMeasuring = false;
let lightError = '';
let menuOpen = true;
const menuCamLightMonitor = createLightMonitor({ intervalMs: 1200, confirmCount: 2 });
let menuLightTimer = null;
let camVideoKeepAliveHost = null;
let permApi = null;

function ensureCamVideoInBody(video) {
  if (!video) return;
  if (!camVideoKeepAliveHost) {
    camVideoKeepAliveHost = document.createElement('div');
    camVideoKeepAliveHost.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:1;overflow:hidden;';
    document.body.appendChild(camVideoKeepAliveHost);
  }
  if (video.parentElement !== camVideoKeepAliveHost) {
    camVideoKeepAliveHost.replaceChildren(video);
  }
  video.play().catch(() => {});
}

function getActiveAiConfig(store) {
  const distKey = AI_DISTANCE_PROFILES[store?.datos?.iaPerfil] ? store.datos.iaPerfil : 'media';
  const sensKey = AI_SENSITIVITY_PRESETS[store?.datos?.iaSensibilidad] ? store.datos.iaSensibilidad : 'alta';
  return {
    dist: AI_DISTANCE_PROFILES[distKey],
    sens: AI_SENSITIVITY_PRESETS[sensKey]
  };
}

function syncVisionSettings(store) {
  if (!cam.vision?.configurar) return;
  const { dist, sens } = getActiveAiConfig(store);
  cam.vision.configurar({
    umbral: sens.umbral,
    minBoxPx: dist.minBoxPx,
    inputWidth: dist.inputWidth
  });
}

const cam = {
  estado: 'apagada',
  stream: null,
  vision: null,
  video: null,
  devices: [],
  deviceIdx: 0,
  label: '',
  error: ''
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c != null) node.append(c);
  }
  return node;
}

function stopMenuLightLoop() {
  if (menuLightTimer) {
    clearInterval(menuLightTimer);
    menuLightTimer = null;
  }
}

function startMenuLightLoop() {
  stopMenuLightLoop();
  if (!menuOpen || cam.estado !== 'andando' || !cam.video) return;
  menuCamLightMonitor.reset();
  menuLightTimer = setInterval(() => {
    if (!menuOpen || cam.estado !== 'andando' || !cam.video) {
      stopMenuLightLoop();
      return;
    }
    const track = cam.stream?.getVideoTracks?.()[0] || null;
    const res = menuCamLightMonitor.sampleVideo(cam.video, track, performance.now());
    if (res.state) {
      const prevLevel = lightReport?.level;
      lightReport = res.state;
      if (res.changed || prevLevel !== lightReport.level) {
        updateLightCardDOM();
      } else {
        const meter = app.querySelector('#pal-light-meter');
        const scoreEl = app.querySelector('#pal-light-score');
        if (meter) meter.value = lightReport.score;
        if (scoreEl) scoreEl.textContent = `${lightReport.score}%`;
      }
    }
  }, 1200);
}

function updateLightCardDOM() {
  const card = app.querySelector('#pal-light-card');
  if (!card) return;
  const adv = getPalomasAdvice(lightReport, {
    vrSupported: xrCaps.vr,
    arSupported: xrCaps.ar,
    camOn: cam.estado === 'andando'
  });
  card.className = `luz-card tono-${adv.meta.tone}`;
  const badge = card.querySelector('#pal-light-badge');
  const src = card.querySelector('#pal-light-src');
  const meter = card.querySelector('#pal-light-meter');
  const score = card.querySelector('#pal-light-score');
  const head = card.querySelector('#pal-light-head');
  const tips = card.querySelector('#pal-light-tips');
  const cta = card.querySelector('#pal-light-cta');
  if (badge) badge.textContent = `${adv.meta.icon} ${adv.meta.label}`;
  if (src) src.textContent = lightReport.lux != null ? `${getSourceLabel(lightReport.source)} · ${lightReport.lux} lx` : getSourceLabel(lightReport.source);
  if (meter) meter.value = lightReport.score;
  if (score) score.textContent = `${lightReport.score}%`;
  if (head) head.textContent = lightError || adv.headline;
  if (tips) {
    tips.replaceChildren(...adv.tips.map((t) => el('li', {}, t)));
  }
  if (cta) {
    if (adv.primaryAction) {
      cta.hidden = false;
      cta.textContent = adv.primaryAction.label;
      cta.dataset.action = adv.primaryAction.id;
    } else {
      cta.hidden = true;
    }
  }
  app.querySelector('#btn-pal-mr')?.classList.toggle('recomendado', adv.badgeTarget === 'mr' && xrCaps.ar);
  app.querySelector('#btn-pal-vr')?.classList.toggle('recomendado', adv.badgeTarget === 'vr' && xrCaps.vr);
  app.querySelector('#btn-pal-plano')?.classList.toggle('recomendado', adv.badgeTarget === 'vr' && !xrCaps.vr);
  app.querySelector('#btn-pal-ai')?.classList.toggle('recomendado', adv.badgeTarget === 'ai');
}

async function measureMenuLight() {
  if (lightMeasuring) return;
  lightMeasuring = true;
  lightError = '';
  renderMenu();
  try {
    let report = null;
    if (cam.estado === 'andando' && cam.video && cam.video.readyState >= 2) {
      const track = cam.stream?.getVideoTracks?.()[0] || null;
      report = analyzeVideoLuminance(cam.video, track, 'camera');
      if (report) saveSharedLightSample(report);
    }
    if (!report) {
      report = await measureLightOnce(() => openEnvironmentCamera());
    }
    if (report) lightReport = report;
  } catch (err) {
    lightError =
      err?.name === 'NotAllowedError'
        ? 'Permiso de cámara denegado: no se pudo medir la luz real (podés habilitar "cámaras del visor" o jugar en VR).'
        : `No se pudo medir la luz: ${err?.message || err}`;
  } finally {
    lightMeasuring = false;
    renderMenu();
  }
}

function runLightAction(actionId) {
  if (actionId === 'vr') launchVirtualMode('xr', 'immersive-vr');
  else if (actionId === 'mr') launchVirtualMode('xr', 'immersive-ar');
  else if (actionId === 'plano') launchVirtualMode('plano');
  else if (actionId === 'cam-2d') launchRealMode('pantalla');
  else if (actionId === 'cam-on') activateCamera();
}

function renderMenu(errorBanner = '') {
  menuOpen = true;
  const camOn = cam.estado === 'andando';
  const players = getPlayers();
  const activeStore = getPlayerStore(activePlayer);
  const aiCfg = getActiveAiConfig(activeStore);
  const adv = getPalomasAdvice(lightReport, {
    vrSupported: xrCaps.vr,
    arSupported: xrCaps.ar,
    camOn
  });

  const camStatusText = {
    apagada: 'Primero prendé la cámara: el navegador te va a pedir permiso. En el Quest es "cámaras del visor".',
    cargando: 'Prendiendo la cámara y cargando el reconocedor de pájaros (la primera vez baja ~18 MB)…',
    andando: `Cámara andando (${cam.video ? `${cam.video.videoWidth} × ${cam.video.videoHeight}` : ''}${cam.label ? ` · ${cam.label}` : ''}).`,
    error: `No se pudo usar la cámara: ${cam.error}`
  }[cam.estado];

  const xrStatusText =
    xrCaps.ar && xrCaps.vr
      ? '✅ Quest con MR y VR detectado: elegí Realidad Mixta (con buena luz) o VR virtual (si está oscuro).'
      : xrCaps.ar
        ? '✅ Visor con realidad mixta detectado: ves tu casa real y las palomas encima.'
        : xrCaps.vr
          ? '✅ Visor VR detectado: se juega en un espacio virtual.'
          : xrChecked
            ? 'Para jugar con el visor abrí esta página en el navegador del Quest. En PC o celu podés jugar en ventana.'
            : 'Buscando visor WebXR…';

  const backLink = el('a', { class: 'volver-hub', href: '/' }, '← Volver al índice');

  app.replaceChildren(
    el(
      'div',
      { class: 'pantalla' },
      el(
        'div',
        { class: 'barra-superior' },
        backLink,
        el('p', { class: 'version' }, VERSION_LABEL)
      ),
      errorBanner ? el('p', { class: 'error' }, errorBanner) : null,
      el('div', { class: 'titulo' }, '🕊️ ¡Fuera palomas!'),

      // Analizador de luminosidad y recomendaciones
      el(
        'section',
        { id: 'pal-light-card', class: `luz-card tono-${adv.meta.tone}`, 'aria-label': 'Análisis de luminosidad' },
        el(
          'div',
          { class: 'luz-head' },
          el(
            'div',
            { class: 'luz-titulo' },
            el('span', { id: 'pal-light-badge', class: 'luz-badge' }, `${adv.meta.icon} ${adv.meta.label}`),
            el(
              'span',
              { id: 'pal-light-src', class: 'luz-src' },
              lightReport.lux != null
                ? `${getSourceLabel(lightReport.source)} · ${lightReport.lux} lx`
                : getSourceLabel(lightReport.source)
            )
          ),
          el(
            'button',
            {
              class: 'luz-btn',
              type: 'button',
              disabled: lightMeasuring,
              onclick: measureMenuLight
            },
            lightMeasuring ? '⏳ Midiendo…' : lightReport.source === 'clock' ? '☀️ Medir luz' : '🔄 Re-medir luz'
          )
        ),
        el(
          'div',
          { class: 'luz-meter-row' },
          el('meter', {
            id: 'pal-light-meter',
            class: 'luz-meter',
            min: '0',
            max: '100',
            low: '28',
            high: '85',
            optimum: '62',
            value: String(lightReport.score)
          }),
          el('span', { id: 'pal-light-score', class: 'luz-score' }, `${lightReport.score}%`)
        ),
        el(
          'div',
          { class: 'luz-cuerpo', role: 'status', 'aria-live': 'polite' },
          el('p', { id: 'pal-light-head', class: 'luz-texto' }, lightError || adv.headline),
          el(
            'ul',
            { id: 'pal-light-tips', class: 'luz-tips' },
            adv.tips.map((t) => el('li', {}, t))
          )
        ),
        el(
          'button',
          {
            id: 'pal-light-cta',
            class: 'luz-cta',
            type: 'button',
            hidden: !adv.primaryAction,
            'data-action': adv.primaryAction?.id || '',
            onclick: (e) => runLightAction(e.currentTarget.dataset.action)
          },
          adv.primaryAction?.label || ''
        )
      ),

      // Jugadores
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '¿Quién juega?'),
        el(
          'div',
          { class: 'fichas' },
          players.map((name) => {
            const d = getPlayerStore(name).datos;
            return el(
              'button',
              {
                type: 'button',
                class: `ficha${name === activePlayer ? ' elegida' : ''}`,
                onclick: () => {
                  activePlayer = name;
                  setActivePlayer(name);
                  renderMenu();
                }
              },
              el('b', {}, name),
              el('span', {}, `récord ${d.record || 0} · ${d.total || 0} palomas`)
            );
          })
        ),
        el(
          'form',
          {
            class: 'nuevo',
            onsubmit: (e) => {
              e.preventDefault();
              const added = addPlayer(e.target.nombre.value);
              if (added) {
                activePlayer = added;
                renderMenu();
              }
            }
          },
          el('input', { name: 'nombre', placeholder: 'Nombre nuevo', maxlength: '16', autocomplete: 'off' }),
          el('button', { class: 'chico', type: 'submit' }, 'Agregar')
        )
      ),

      // Palomas reales (Cámara IA)
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '📷 Palomas de verdad (Cámara IA)'),
        el(
          'p',
          { class: 'bajada' },
          'La cámara busca palomas reales y les pone mira verde. Apuntás, gatillo y explotan. A los otros pájaros (rojo), no.'
        ),
        camOn ? el('div', { class: 'vista' }, cam.video) : null,
        el('p', { class: 'nota' }, camStatusText),
        el(
          'div',
          { class: 'ia-perfiles' },
          el(
            'div',
            { class: 'ia-grupo' },
            el('span', { class: 'ia-lbl' }, 'Distancia objetivo:'),
            Object.values(AI_DISTANCE_PROFILES).map((p) =>
              el(
                'button',
                {
                  type: 'button',
                  class: `ia-chip${aiCfg.dist.id === p.id ? ' elegida' : ''}`,
                  onclick: () => {
                    activeStore.datos.iaPerfil = p.id;
                    activeStore.guardar();
                    syncVisionSettings(activeStore);
                    renderMenu();
                  }
                },
                p.id === 'cerca' ? 'Cerca (2–6 m)' : p.id === 'media' ? 'Media (5–14 m)' : 'Lejos (10–30 m)'
              )
            )
          ),
          el(
            'div',
            { class: 'ia-grupo' },
            el('span', { class: 'ia-lbl' }, 'Sensibilidad IA:'),
            Object.values(AI_SENSITIVITY_PRESETS).map((s) =>
              el(
                'button',
                {
                  type: 'button',
                  class: `ia-chip${aiCfg.sens.id === s.id ? ' elegida' : ''}`,
                  onclick: () => {
                    activeStore.datos.iaSensibilidad = s.id;
                    activeStore.guardar();
                    syncVisionSettings(activeStore);
                    renderMenu();
                  }
                },
                s.id === 'alta' ? 'Alta' : s.id === 'media' ? 'Media' : 'Estricta'
              )
            )
          )
        ),
        camOn
          ? null
          : el(
              'button',
              {
                id: 'btn-pal-ai',
                class: `grande${adv.badgeTarget === 'ai' ? ' recomendado' : ''}`,
                type: 'button',
                disabled: cam.estado === 'cargando',
                onclick: activateCamera
              },
              '1. Prender la cámara'
            ),
        camOn
          ? el(
              'button',
              {
                id: 'btn-pal-ai',
                class: `grande${adv.badgeTarget === 'ai' ? ' recomendado' : ''}`,
                type: 'button',
                onclick: () => launchRealMode('pantalla')
              },
              '2. Jugar en la ventana (2D)'
            )
          : null,
        camOn && cam.devices.length > 1
          ? el('button', { class: 'chico', type: 'button', onclick: () => switchCamera().then(() => renderMenu()) }, '🔄 Cambiar cámara')
          : null,
        camOn
          ? el('button', { class: 'chico', type: 'button', disabled: !xrCaps.ar, onclick: () => launchRealMode('xr') }, 'Probar adentro del visor (MR)')
          : null
      ),

      // Palomas virtuales (MR / VR / Ventana)
      el(
        'div',
        { class: 'seccion' },
        el('h2', {}, '🪟 Palomas de mentira, en tu casa o en VR'),
        el('p', { class: 'bajada' }, 'Palomas 3D por niveles. En MR bajan a tu piso y muebles; si hay poca luz, jugá en VR virtual.'),
        el(
          'button',
          {
            id: 'btn-pal-mr',
            class: `grande${adv.badgeTarget === 'mr' && xrCaps.ar ? ' recomendado' : ''}`,
            type: 'button',
            disabled: !xrCaps.ar,
            onclick: () => launchVirtualMode('xr', 'immersive-ar')
          },
          '🪟 Realidad Mixta (MR en tu casa)'
        ),
        el(
          'button',
          {
            id: 'btn-pal-vr',
            class: `chico btn-vr-full${adv.badgeTarget === 'vr' && xrCaps.vr ? ' recomendado' : ''}`,
            type: 'button',
            disabled: !xrCaps.vr,
            onclick: () => launchVirtualMode('xr', 'immersive-vr')
          },
          '🥽 Realidad Virtual (VR · ideal con poca luz)'
        ),
        el(
          'button',
          {
            id: 'btn-pal-plano',
            class: `chico${adv.badgeTarget === 'vr' && !xrCaps.vr ? ' recomendado' : ''}`,
            type: 'button',
            onclick: () => launchVirtualMode('plano')
          },
          'Jugar en una ventana (PC / Celu)'
        )
      ),

      el('p', { class: 'nota' }, xrStatusText),

      el(
        'div',
        { class: 'ayuda' },
        el('b', {}, 'Cómo se juega'),
        el(
          'ul',
          {},
          el('li', {}, 'Controles: apuntás con el rayo y gatillo. Con las manos: pellizcá índice y pulgar.'),
          el('li', {}, 'Cada pajarito de color que tocás te saca una vida (3 vidas). El palomón gigante vale 5.'),
          el('li', {}, 'Mira de francotirador: joystick derecho acerca (×2, ×4, ×8), botón A la prende/apaga.'),
          el('li', {}, 'Armas (Botón B): Pistola, 🍅 Tomates (lanzamiento físico), ⚾ Bate, Escopeta (10) y Ametralladora (35). Agarre + lanzar: 💣 Granadas físicas. Y: láser.'),
          el('li', {}, 'Mira óptica en el mando (tipo Ventana Roja): acercá el arma al ojo y mové el stick derecho ↑↓ para cambiar el zoom de ×1 a ×12 (A alterna zoom). En modo Cámara IA hace zoom óptico + IA sobre la calle para buscar palomas reales lejanas.')
        )
      )
    )
  );
  if (camOn) {
    cam.video?.play?.().catch(() => {});
    startMenuLightLoop();
  } else {
    stopMenuLightLoop();
  }
  permApi?.mountPermissionsButton?.({ gameId: 'palomas', gameTitle: '¡Fuera palomas!', anchorEl: backLink });
}

async function syncCamStream(stream) {
  cam.stream = stream;
  cam.devices = await listVideoDevices();
  const activeId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
  const idx = cam.devices.findIndex((d) => d.deviceId === activeId);
  cam.deviceIdx = idx >= 0 ? idx : 0;
  cam.label = cam.devices[cam.deviceIdx]?.label || '';

  const video = cam.video || document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.srcObject = stream;
  await video.play().catch(() => {});
  for (let i = 0; i < 50 && !video.videoWidth; i++) {
    await new Promise((r) => setTimeout(r, 80));
  }
  cam.video = video;
}

async function activateCamera() {
  audio.despertar();
  cam.estado = 'cargando';
  renderMenu();
  try {
    const activeStore = getPlayerStore(activePlayer);
    const { dist, sens } = getActiveAiConfig(activeStore);
    const [stream, vision] = await Promise.all([
      openEnvironmentCamera(),
      cam.vision || createBirdVision('./vision/', { umbral: sens.umbral, minBoxPx: dist.minBoxPx, inputWidth: dist.inputWidth })
    ]);
    cam.vision = vision;
    syncVisionSettings(activeStore);
    await syncCamStream(stream);
    cam.estado = 'andando';
    const initialSample = analyzeVideoLuminance(cam.video, stream.getVideoTracks?.()[0] || null, 'camera-live');
    if (initialSample) {
      lightReport = initialSample;
      saveSharedLightSample(initialSample);
    }
  } catch (err) {
    cam.estado = 'error';
    cam.error =
      err?.name === 'NotAllowedError'
        ? 'no diste permiso. En el Quest: permisos del sitio → "cámaras del visor".'
        : String(err?.message || err);
  }
  renderMenu();
}

async function switchCamera() {
  const devices = await listVideoDevices();
  cam.devices = devices;
  if (devices.length <= 1) return null;
  const activeId = cam.stream?.getVideoTracks?.()[0]?.getSettings?.().deviceId;
  const currentIdx = devices.findIndex((d) => d.deviceId === activeId);
  cam.deviceIdx = ((currentIdx >= 0 ? currentIdx : cam.deviceIdx) + 1) % devices.length;
  const chosen = devices[cam.deviceIdx];
  saveCameraId(chosen.deviceId);
  if (cam.stream) {
    for (const t of cam.stream.getTracks()) t.stop();
    cam.stream = null;
  }
  const stream = await openEnvironmentCamera(chosen.deviceId);
  await syncCamStream(stream);
  return {
    stream: cam.stream,
    label: `Cámara ${cam.deviceIdx + 1}/${devices.length}: ${chosen.label || `#${cam.deviceIdx + 1}`}`
  };
}

async function reopenCameraStream() {
  const activeId = cam.devices[cam.deviceIdx]?.deviceId || null;
  if (cam.stream) {
    for (const t of cam.stream.getTracks()) t.stop();
    cam.stream = null;
  }
  const stream = await openEnvironmentCamera(activeId);
  await syncCamStream(stream);
  ensureCamVideoInBody(cam.video);
  return cam.video;
}

function launchRealMode(kind) {
  menuOpen = false;
  stopMenuLightLoop();
  audio.despertar();
  const store = getPlayerStore(activePlayer);
  syncVisionSettings(store);
  const ronda = Number(params.get('ronda')) || undefined;
  const meta = Number(params.get('meta')) || undefined;

  if (kind === 'pantalla') {
    startCamera2DPigeons({
      app,
      sfx,
      guardado: store,
      vision: cam.vision,
      stream: cam.stream,
      alVolver: () => renderMenu(),
      alCambiarCamara: cam.devices.length > 1 ? switchCamera : null,
      alCambiarVR: xrCaps.vr ? () => launchVirtualMode('xr', 'immersive-vr') : null,
      alCambiarVentana: () => launchVirtualMode('plano'),
      alActualizarLuz: (r) => { lightReport = r; },
      vrDisponible: xrCaps.vr,
      ronda,
      meta
    });
    return;
  }

  ensureCamVideoInBody(cam.video);
  let switchToWindow = false;
  const session = createXRSession({
    modo: 'xr',
    tipo: xrCaps.ar ? 'immersive-ar' : 'immersive-vr',
    alSalir: () => (switchToWindow ? launchRealMode('pantalla') : renderMenu())
  });

  startCameraXRPigeons(session, {
    sfx,
    guardado: store,
    jugador: activePlayer,
    vision: cam.vision,
    video: cam.video,
    reabrirCamara: reopenCameraStream,
    ronda,
    meta,
    alActualizarLuz: (r) => { lightReport = r; },
    alVentana: () => {
      switchToWindow = true;
    }
  });

  session.listo.catch(() => renderMenu('No se pudo abrir el visor. Probá desde el navegador del Quest.'));
}

function launchVirtualMode(modo, requestedType = null) {
  menuOpen = false;
  stopMenuLightLoop();
  audio.despertar();
  const store = getPlayerStore(activePlayer);
  const hasSharedMap = Boolean(activeSharedMapId);
  const tipo = requestedType || (hasSharedMap ? 'immersive-vr' : (xrCaps.ar ? 'immersive-ar' : 'immersive-vr'));
  const session = createXRSession({
    modo,
    tipo,
    espacio: 'local-floor',
    sinGrilla: true,
    extras: tipo === 'immersive-ar' ? ['plane-detection'] : [],
    alSalir: () => renderMenu()
  });

  if (modo === 'plano') {
    session.camara.position.set(0, 1.65, 0.4);
    session.camara.lookAt(0, 0.85, -1.4);
    session.camara.updateProjectionMatrix();
  }

  startVirtualPigeons(session, {
    sfx,
    guardado: store,
    jugador: activePlayer,
    ronda: Number(params.get('ronda')) || undefined,
    meta: Number(params.get('meta')) || undefined,
    sharedMapId: activeSharedMapId,
    sharedMapApi,
    alActualizarLuz: (r) => { lightReport = r; }
  });

  session.listo.catch(() => renderMenu('No se pudo abrir el visor. Probá desde el navegador del Quest.'));
}

let sharedMapApi = null;
let activeSharedMapId = '';
(async () => {
  try {
    permApi = await import(/* @vite-ignore */ '/shared/xr-permissions.js');
    if (menuOpen) {
      permApi.mountPermissionsButton?.({ gameId: 'palomas', gameTitle: '¡Fuera palomas!', anchorSelector: '.barra-superior a.volver-hub' });
    }
  } catch {}

  try {
    sharedMapApi = await import(/* @vite-ignore */ '/shared/map-loader.js');
    activeSharedMapId = sharedMapApi.getSelectedMapFromUrlOrStorage();
    sharedMapApi.mountSharedMapHud({
      onClear: () => {
        activeSharedMapId = '';
      }
    });
  } catch {}
})();

document.addEventListener('visibilitychange', () => (document.hidden ? audio.silenciar('pestana') : audio.volver('pestana')));

renderMenu();
detectXRCapabilities().then((caps) => {
  xrCaps = caps;
  xrChecked = true;
  if (menuOpen) renderMenu();
});
startAmbientLightSensor((reading) => {
  if (lightReport.source !== 'camera' && lightReport.source !== 'camera-live') {
    lightReport = reading;
    if (menuOpen) updateLightCardDOM();
  }
});

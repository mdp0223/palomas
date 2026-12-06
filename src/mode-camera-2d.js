import { createMatch, summarizeMatch } from './rules.js';
import { AI_DISTANCE_PROFILES, AI_SENSITIVITY_PRESETS, createBirdTracker } from './vision.js';
import { createLightMonitor, getPalomasAdvice } from './light-advisor.js';

const rand = (a, b) => a + Math.random() * (b - a);
const ZOOM_STEPS = [1, 2, 3, 4, 6];

export function startCamera2DPigeons({
  app,
  sfx,
  guardado,
  vision,
  stream,
  alVolver,
  alCambiarCamara = null,
  alCambiarVR = null,
  alCambiarVentana = null,
  alActualizarLuz = null,
  vrDisponible = false,
  ronda = 90,
  meta = 3
}) {
  const datos = guardado.datos;
  const wrap = document.createElement('div');
  wrap.className = 'camara';
  wrap.innerHTML = `
    <video playsinline muted autoplay></video>
    <canvas></canvas>
    <div class="hud-cam">
      <button class="btn-cam" data-b="pausa" type="button">Pausa</button>
      <span class="info"></span>
      <button class="btn-cam btn-perfil-cam" data-b="perfil" type="button" title="Cambiar distancia / sensibilidad IA">🎯 IA</button>
      <button class="btn-cam btn-luz-cam" data-b="luz" type="button" title="Ver estado de luminosidad">💡 Luz…</button>
      ${alCambiarCamara ? '<button class="btn-cam" data-b="camara" type="button" title="Cambiar cámara">🔄</button>' : ''}
      <button class="btn-cam" data-b="salir" type="button">Salir</button>
    </div>
    <div class="luz-aviso-cam" role="status" aria-live="polite" hidden>
      <span class="luz-aviso-txt"></span>
      <div class="luz-aviso-acciones">
        <button class="btn-cam" data-b="ir-virtual" type="button">${vrDisponible ? '🥽 Jugar VR' : '🪟 Jugar virtual'}</button>
        <button class="btn-cam" data-b="cerrar-luz" type="button">Ocultar</button>
      </div>
    </div>
    <div class="pie-cam">Tocá las palomas (mira verde). A los pajaritos (rojo), no.</div>
    <button class="btn-mira" data-b="mira" type="button">Mira ×1</button>
    <button class="btn-disparo" data-b="disparar" type="button" hidden>Disparar</button>
    <div class="cartel-cam" hidden></div>
  `;
  app.replaceChildren(wrap);

  const video = wrap.querySelector('video');
  const canvas = wrap.querySelector('canvas');
  const infoEl = wrap.querySelector('.info');
  const modalEl = wrap.querySelector('.cartel-cam');
  const footerEl = wrap.querySelector('.pie-cam');
  const btnScope = wrap.querySelector('[data-b=mira]');
  const btnFire = wrap.querySelector('[data-b=disparar]');
  const btnCam = wrap.querySelector('[data-b=camara]');
  const btnPerfil = wrap.querySelector('[data-b=perfil]');
  const btnLight = wrap.querySelector('[data-b=luz]');
  const lightAlertEl = wrap.querySelector('.luz-aviso-cam');
  const lightAlertTxt = wrap.querySelector('.luz-aviso-txt');
  const btnGoVirtual = wrap.querySelector('[data-b=ir-virtual]');
  const btnCloseLight = wrap.querySelector('[data-b=cerrar-luz]');
  const ctx = canvas.getContext('2d');

  const lightMonitor = createLightMonitor({ intervalMs: 1000, confirmCount: 2 });
  let lightReport = null;
  let dismissedLightLevel = null;
  let poorLightSec = 0;

  let activeStream = stream;
  let camToast = '';
  let camToastUntil = 0;

  video.srcObject = activeStream;
  video.play().catch(() => {});

  const getAiCfg = () => ({
    dist: AI_DISTANCE_PROFILES[datos.iaPerfil] || AI_DISTANCE_PROFILES.media,
    sens: AI_SENSITIVITY_PRESETS[datos.iaSensibilidad] || AI_SENSITIVITY_PRESETS.alta
  });
  const initialAi = getAiCfg();
  const tracker = createBirdTracker({
    cerca: initialAi.dist.nearRad,
    minHits: initialAi.sens.minHits,
    palomaMin: initialAi.sens.palomaMin
  });
  const applyAiProfile = () => {
    const { dist, sens } = getAiCfg();
    vision?.configurar?.({ umbral: sens.umbral, minBoxPx: dist.minBoxPx, inputWidth: dist.inputWidth });
    tracker.configurar?.({ cerca: dist.nearRad, minHits: sens.minHits, palomaMin: sens.palomaMin });
    if (btnPerfil) {
      const distShort = dist.id === 'cerca' ? 'Cerca' : dist.id === 'media' ? 'Media' : 'Lejos';
      btnPerfil.textContent = `🎯 ${distShort}·${sens.id[0].toUpperCase()}`;
    }
  };
  applyAiProfile();
  let match = null;
  let phase = 'jugando';
  let lastSeenT = performance.now();
  let noBirdSec = 0;
  let closed = false;
  let zoom = 1;

  const particles = [];
  const puffs = [];
  const popups = [];
  const cooldowns = [];

  function startMatch() {
    match = createMatch(1, { ronda, meta });
    phase = 'jugando';
    modalEl.hidden = true;
    tracker.pistas.length = 0;
    noBirdSec = 0;
    lastSeenT = performance.now();
    sfx.empezar();
  }

  function getVideoRect() {
    const cw = canvas.width;
    const ch = canvas.height;
    const vw = video.videoWidth || 4;
    const vh = video.videoHeight || 3;
    const scale = Math.min(cw / vw, ch / vh) * zoom;
    return { x: (cw - vw * scale) / 2, y: (ch - vh * scale) / 2, w: vw * scale, h: vh * scale };
  }

  async function setZoom(z) {
    zoom = z;
    const track = activeStream?.getVideoTracks?.()[0];
    let hwZoomApplied = false;
    if (track?.getCapabilities && track?.applyConstraints) {
      try {
        const caps = track.getCapabilities();
        if (caps?.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max > 1) {
          const hwZ = Math.max(caps.zoom.min || 1, Math.min(caps.zoom.max, z));
          await track.applyConstraints({ advanced: [{ zoom: hwZ }] });
          hwZoomApplied = hwZ > 1.05;
        }
      } catch {}
    }
    const visualScale = hwZoomApplied ? Math.max(1, z / (track?.getSettings?.().zoom || 1)) : z;
    video.style.transform = `scale(${visualScale})`;
    btnScope.textContent = `Mira ×${z}`;
    btnFire.hidden = z === 1;
  }

  btnScope.addEventListener('click', () => {
    sfx.toque();
    setZoom(ZOOM_STEPS[(ZOOM_STEPS.indexOf(zoom) + 1) % ZOOM_STEPS.length]);
  });

  if (btnPerfil) {
    const distOrder = ['cerca', 'media', 'lejos'];
    btnPerfil.addEventListener('click', () => {
      sfx.toque();
      const cur = distOrder.includes(datos.iaPerfil) ? datos.iaPerfil : 'media';
      const next = distOrder[(distOrder.indexOf(cur) + 1) % distOrder.length];
      datos.iaPerfil = next;
      guardado.guardar();
      applyAiProfile();
      camToast = `Perfil IA: ${AI_DISTANCE_PROFILES[next].label}`;
      camToastUntil = performance.now() + 2400;
    });
  }

  btnFire.addEventListener('click', () => {
    if (phase !== 'jugando') return;
    sfx.disparo();
    shootPoint(canvas.width / 2, canvas.height / 2);
  });

  const toCanvasTarget = (tr, r) => ({
    x: r.x + tr.cx * r.w,
    y: r.y + tr.cy * r.h,
    rad: Math.max(tr.w * r.w, tr.h * r.h) * 0.6 + 14
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (phase !== 'jugando') return;
    sfx.toque();
    const dpr = canvas.width / Math.max(1, canvas.clientWidth);
    shootPoint(e.offsetX * dpr, e.offsetY * dpr);
  });

  function shootPoint(px, py) {
    const r = getVideoRect();
    let best = null;
    let bestD = Infinity;
    for (const tr of tracker.pistas) {
      if (!tracker.tipo(tr)) continue;
      const t = toCanvasTarget(tr, r);
      const d = Math.hypot(t.x - px, t.y - py);
      if (d < t.rad && d < bestD) {
        bestD = d;
        best = { tr, t };
      }
    }
    if (!best) {
      match.errado();
      return;
    }
    hitTrack(best.tr, best.t);
  }

  function hitTrack(tr, t) {
    if (tracker.tipo(tr) === 'paloma') {
      const pts = match.paloma('posada');
      datos.total = (datos.total || 0) + 1;
      guardado.guardar();
      for (let i = 0; i < 40; i++) {
        particles.push({
          x: t.x,
          y: t.y,
          vx: rand(-1, 1) * 9,
          vy: rand(-1.3, 0.6) * 9,
          vida: rand(0.8, 1.5),
          t: 0,
          color: i % 3 ? '#f4f6fa' : ['#ff4d6d', '#ffd23f', '#3bceac', '#4d96ff'][i % 4],
          tam: rand(6, 14)
        });
      }
      puffs.push({ x: t.x, y: t.y, rad: t.rad, t: 0 });
      popups.push({ x: t.x, y: t.y - t.rad, txt: `+${pts}`, color: '#f2b33d', t: 0 });
      cooldowns.push({ cx: tr.cx, cy: tr.cy, hasta: performance.now() + 3000 });
      tracker.sacar(tr);
      sfx.efecto(['plumas', 'confeti', 'puf', 'chispas'][match.datos.palomas % 4]);
    } else {
      match.pajarito();
      popups.push({ x: t.x, y: t.y - t.rad, txt: '¡No!', color: '#ff4d3d', t: 0 });
      cooldowns.push({ cx: tr.cx, cy: tr.cy, hasta: performance.now() + 1500 });
      tracker.sacar(tr);
      sfx.ay();
      try {
        navigator.vibrate?.(300);
      } catch {}
      if (match.terminada()) finishMatch();
    }
  }

  function showModal(title, lines, buttons, color = '#f2b33d') {
    modalEl.hidden = false;
    modalEl.replaceChildren();
    const h = document.createElement('div');
    h.className = 'tit';
    h.textContent = title;
    h.style.color = color;
    modalEl.append(h);
    for (const line of [].concat(lines || [])) {
      if (!line) continue;
      const p = document.createElement('p');
      p.textContent = line;
      modalEl.append(p);
    }
    const row = document.createElement('div');
    row.className = 'fila';
    buttons.forEach(([label, fn], idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = idx ? 'chico' : 'grande';
      b.textContent = label;
      b.addEventListener('click', fn);
      row.append(b);
    });
    modalEl.append(row);
  }

  function finishMatch() {
    phase = 'fin';
    const d = match.datos;
    const summary = summarizeMatch(d);
    const isRec = d.puntos > (datos.recordReal || 0);
    if (isRec) datos.recordReal = d.puntos;
    guardado.guardar();
    summary.gano ? sfx.gano() : sfx.perdio();
    showModal(
      summary.titulo,
      [summary.detalle, `${d.puntos} ${d.puntos === 1 ? 'punto' : 'puntos'}${isRec ? ' · ¡récord!' : ` · récord ${datos.recordReal}`}`],
      [
        ['Otra', startMatch],
        ['Volver', exit]
      ],
      summary.gano ? '#4cc46a' : '#f2b33d'
    );
  }

  function exit(nextFn = null) {
    if (closed) return;
    closed = true;
    setZoom(1);
    video.srcObject = null;
    if (typeof nextFn === 'function') nextFn();
    else alVolver();
  }

  function renderLightBar(forceShow = false) {
    if (!lightReport) return;
    const adv = getPalomasAdvice(lightReport, { vrSupported: vrDisponible, arSupported: false, camOn: true });
    btnLight.textContent = `${adv.meta.icon} ${adv.meta.shortLabel} ${lightReport.score}%`;
    btnLight.className = `btn-cam btn-luz-cam tono-${adv.meta.tone}`;
    lightAlertEl.className = `luz-aviso-cam tono-${adv.meta.tone}`;
    lightAlertTxt.textContent = `${adv.meta.icon} ${adv.headline} ${adv.tips[0] || ''}`;
    if (forceShow) lightAlertEl.hidden = false;
    else if (!adv.meta.poorForCamera) lightAlertEl.hidden = true;
  }

  btnLight.addEventListener('click', () => {
    if (!lightReport) return;
    if (lightAlertEl.hidden) renderLightBar(true);
    else {
      lightAlertEl.hidden = true;
      dismissedLightLevel = lightReport.level;
    }
  });

  btnCloseLight.addEventListener('click', () => {
    lightAlertEl.hidden = true;
    dismissedLightLevel = lightReport?.level || null;
  });

  btnGoVirtual.addEventListener('click', () => {
    if (vrDisponible && alCambiarVR) exit(alCambiarVR);
    else if (alCambiarVentana) exit(alCambiarVentana);
    else exit();
  });

  if (btnCam && alCambiarCamara) {
    btnCam.addEventListener('click', async () => {
      sfx.toque();
      btnCam.disabled = true;
      try {
        const res = await alCambiarCamara();
        if (res?.stream && !closed) {
          activeStream = res.stream;
          video.srcObject = activeStream;
          await video.play().catch(() => {});
          tracker.pistas.length = 0;
          camToast = res.label || 'Cámara cambiada';
          camToastUntil = performance.now() + 2600;
        }
      } catch (err) {
        camToast = `No se pudo cambiar cámara: ${err?.message || err}`;
        camToastUntil = performance.now() + 3000;
      } finally {
        btnCam.disabled = false;
      }
    });
  }

  wrap.querySelector('[data-b=pausa]').addEventListener('click', () => {
    if (phase !== 'jugando') return;
    phase = 'pausa';
    showModal('Pausa', '', [
      ['Seguir', () => { phase = 'jugando'; modalEl.hidden = true; }],
      ['Volver', exit]
    ]);
  });
  wrap.querySelector('[data-b=salir]').addEventListener('click', () => exit());

  let lastFrame = performance.now();
  function tick() {
    if (closed) return;
    requestAnimationFrame(tick);
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    const dpr = Math.min(2, devicePixelRatio || 1);
    const cw = Math.round(canvas.clientWidth * dpr);
    const ch = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    if (phase === 'jugando') {
      match.pasar(dt);
      if (video.readyState >= 2) {
        const track = activeStream?.getVideoTracks?.()[0] || null;
        const lRes = lightMonitor.sampleVideo(video, track, now);
        if (lRes.state) {
          const prevLevel = lightReport?.level;
          lightReport = lRes.state;
          const adv = getPalomasAdvice(lightReport, { vrSupported: vrDisponible, arSupported: false, camOn: true });
          if (lRes.changed || prevLevel !== lightReport.level) {
            alActualizarLuz?.(lightReport);
            renderLightBar(false);
          } else {
            btnLight.textContent = `${adv.meta.icon} ${adv.meta.shortLabel} ${lightReport.score}%`;
          }
          if (adv.meta.poorForCamera) {
            poorLightSec += dt;
            if (poorLightSec >= 2.8 && dismissedLightLevel !== lightReport.level && lightAlertEl.hidden) {
              renderLightBar(true);
            }
          } else {
            poorLightSec = 0;
          }
        }
      }
      const pending = video.readyState >= 2 ? vision.analizar(video, zoom) : null;
      if (pending) {
        pending.then((boxes) => {
          if (phase !== 'jugando' || closed) return;
          const tNow = performance.now();
          for (let i = cooldowns.length - 1; i >= 0; i--) if (cooldowns[i].hasta < tNow) cooldowns.splice(i, 1);
          const filtered = boxes.filter(
            (b) => !cooldowns.some((c) => Math.hypot(c.cx - (b.x + b.w / 2), c.cy - (b.y + b.h / 2)) < Math.max(0.08, b.w))
          );
          tracker.actualizar(filtered, tNow);
          for (const tr of tracker.pistas) {
            if (!tr.avisado && tracker.tipo(tr)) {
              tr.avisado = true;
              if (tracker.tipo(tr) === 'otro') sfx.pio();
            }
          }
          noBirdSec = tracker.pistas.some((tr) => tracker.tipo(tr)) ? 0 : noBirdSec + (tNow - lastSeenT) / 1000;
          lastSeenT = tNow;
        });
      }
      if (match.terminada()) finishMatch();
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const r = getVideoRect();
    ctx.lineWidth = 4 * dpr;
    ctx.font = `900 ${22 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';

    for (const tr of tracker.pistas) {
      const kind = tracker.tipo(tr);
      if (!kind) continue;
      const t = toCanvasTarget(tr, r);
      const col = kind === 'paloma' ? '#4cc46a' : '#ff4d3d';
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(t.x, t.y, t.rad, 0, Math.PI * 2);
      ctx.stroke();
      if (kind === 'paloma') {
        ctx.beginPath();
        ctx.moveTo(t.x - t.rad * 0.4, t.y);
        ctx.lineTo(t.x + t.rad * 0.4, t.y);
        ctx.moveTo(t.x, t.y - t.rad * 0.4);
        ctx.lineTo(t.x, t.y + t.rad * 0.4);
        ctx.stroke();
      }
      ctx.fillText(kind === 'paloma' ? 'PALOMA' : 'NO', t.x, t.y - t.rad - 8 * dpr);
    }

    for (let i = puffs.length - 1; i >= 0; i--) {
      const pf = puffs[i];
      pf.t += dt;
      const k = pf.t / 1.6;
      if (k >= 1) {
        puffs.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `rgba(225,225,225,${0.95 * (1 - k)})`;
      for (let m = 0; m < 6; m++) {
        ctx.beginPath();
        ctx.arc(pf.x + Math.cos(m) * pf.rad * 0.5, pf.y + Math.sin(m * 1.7) * pf.rad * 0.4, pf.rad * (0.55 + k * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.t += dt;
      if (p.t > p.vida) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += 14 * dt;
      p.x += (p.vx * dt * 60 * dpr) / 2;
      p.y += (p.vy * dt * 60 * dpr) / 2;
      ctx.globalAlpha = 1 - p.t / p.vida;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.tam * dpr, p.tam * dpr * 0.4);
    }
    ctx.globalAlpha = 1;

    if (zoom > 1) {
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const rad = Math.min(canvas.width, canvas.height) * 0.42;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = 10 * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#ff3b30';
      ctx.lineWidth = 2.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(cx - rad, cy);
      ctx.lineTo(cx - 14 * dpr, cy);
      ctx.moveTo(cx + 14 * dpr, cy);
      ctx.lineTo(cx + rad, cy);
      ctx.moveTo(cx, cy - rad);
      ctx.lineTo(cx, cy - 14 * dpr);
      ctx.moveTo(cx, cy + 14 * dpr);
      ctx.lineTo(cx, cy + rad);
      ctx.stroke();
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.t += dt;
      if (p.t > 1) {
        popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = 1 - p.t;
      ctx.font = `900 ${34 * dpr}px system-ui, sans-serif`;
      ctx.fillStyle = p.color;
      ctx.fillText(p.txt, p.x, p.y - p.t * 40 * dpr);
    }
    ctx.globalAlpha = 1;

    if (match) {
      const d = match.datos;
      const s = Math.ceil(d.tiempo);
      infoEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}   ${d.palomas}/${d.meta} palomas   ${'❤'.repeat(d.vidas)}${'·'.repeat(3 - d.vidas)}`;
    }
    const visErr = typeof vision.error === 'function' ? vision.error() : '';
    const visStats = typeof vision.stats === 'function' ? vision.stats() : null;
    const diag = visStats ? `${Math.round(visStats.ms || 0)}ms · ${zoom}×` : `${zoom}×`;
    footerEl.textContent =
      now < camToastUntil
        ? camToast
        : visErr
          ? `⚠️ IA: ${visErr}`
          : noBirdSec > 6
            ? `No veo pájaros (${diag}). Probá "Mira ×2/×4/×6" o tocá 🎯 Perfil.`
            : `Tocá las palomas (mira verde). A los pajaritos (rojo), no. (${diag})`;
  }

  startMatch();
  requestAnimationFrame(tick);
}

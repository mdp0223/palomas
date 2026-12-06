// Visión por computadora (MediaPipe Worker + tracking + detector de cámara frenada en Quest)

export const AI_DISTANCE_PROFILES = {
  cerca: {
    id: 'cerca',
    label: 'Cerca · Balcón (2–6 m)',
    minBoxPx: 6,
    inputWidth: 640,
    dMin: 1.5,
    dMax: 8,
    scaleRef: 0.28,
    nearRad: 0.14
  },
  media: {
    id: 'media',
    label: 'Media · Patio/Vereda (5–14 m)',
    minBoxPx: 4,
    inputWidth: 768,
    dMin: 2.0,
    dMax: 14,
    scaleRef: 0.3,
    nearRad: 0.12
  },
  lejos: {
    id: 'lejos',
    label: 'Lejos · Calle/Techo (10–30 m)',
    minBoxPx: 3,
    inputWidth: 896,
    dMin: 4.0,
    dMax: 24,
    scaleRef: 0.34,
    nearRad: 0.1
  }
};

export const AI_SENSITIVITY_PRESETS = {
  alta: { id: 'alta', label: 'Alta (detecta fácil)', umbral: 0.10, minHits: 1, palomaMin: 0.12 },
  media: { id: 'media', label: 'Media (equilibrada)', umbral: 0.15, minHits: 1, palomaMin: 0.16 },
  estricta: { id: 'estricta', label: 'Estricta (menos falsos)', umbral: 0.22, minHits: 2, palomaMin: 0.20 }
};

export async function createBirdVision(basePath = './vision/', { umbral = 0.14, minBoxPx = 4, inputWidth = 768 } = {}) {
  const baseUrl = new URL(basePath, location.href).href;
  const worker = new Worker(baseUrl + 'trabajador.js');
  let maxInputWidth = inputWidth;

  await new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      if (e.data.tipo === 'listo') resolve();
      else if (e.data.tipo === 'error') reject(new Error(e.data.error));
    };
    worker.onerror = (e) => reject(new Error(e.message || 'No arrancó el reconocedor'));
    worker.postMessage({ tipo: 'iniciar', base: baseUrl, umbral, minBoxPx });
  });

  let busy = false;
  let seq = 0;
  let pending = null;
  let pendingCrop = null;
  let lastMs = 0;
  let lastRawCount = 0;
  let lastError = '';

  const cropCanvas = document.createElement('canvas');
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: false });

  worker.onmessage = (e) => {
    if (e.data.tipo === 'error') {
      lastError = e.data.error || 'Error en reconocedor';
      if (pending) {
        const res = pending;
        pending = null;
        pendingCrop = null;
        busy = false;
        res([]);
      }
      return;
    }
    if (e.data.tipo !== 'resultado' || !pending) return;
    const res = pending;
    const crop = pendingCrop;
    pending = null;
    pendingCrop = null;
    busy = false;
    lastMs = e.data.ms || 0;
    lastRawCount = e.data.rawCount || 0;
    const raw = e.data.cajas || [];
    if (!crop) {
      res(raw);
      return;
    }
    res(
      raw.map((c) => ({
        ...c,
        x: crop.ox + c.x * crop.sw,
        y: crop.oy + c.y * crop.sh,
        w: c.w * crop.sw,
        h: c.h * crop.sh
      }))
    );
  };

  return {
    configurar({ umbral: nextUmbral, minBoxPx: nextMinBox, inputWidth: nextWidth } = {}) {
      if (typeof nextWidth === 'number' && nextWidth >= 320) maxInputWidth = nextWidth;
      worker.postMessage({ tipo: 'config', umbral: nextUmbral, minBoxPx: nextMinBox });
    },
    analizar(video, zoom = 1, centerU = 0.5, centerV = 0.5) {
      if (busy || !video || !video.videoWidth || !video.videoHeight) return null;
      busy = true;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const z = Math.max(1, Number(zoom) || 1);

      let crop = null;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      let targetW = Math.min(maxInputWidth, vw);
      let targetH = Math.max(2, Math.round((targetW * vh) / vw));

      if (z > 1.05) {
        sw = Math.max(64, Math.round(vw / z));
        sh = Math.max(64, Math.round(vh / z));
        const cu = Math.max(0, Math.min(1, Number.isFinite(centerU) ? centerU : 0.5));
        const cv = Math.max(0, Math.min(1, Number.isFinite(centerV) ? centerV : 0.5));
        sx = Math.max(0, Math.min(vw - sw, Math.round(cu * vw - sw / 2)));
        sy = Math.max(0, Math.min(vh - sh, Math.round(cv * vh - sh / 2)));
        targetW = Math.min(maxInputWidth, sw);
        targetH = Math.max(2, Math.round((targetW * sh) / sw));
        crop = { ox: sx / vw, oy: sy / vh, sw: sw / vw, sh: sh / vh };
      }

      if (cropCanvas.width !== targetW || cropCanvas.height !== targetH) {
        cropCanvas.width = targetW;
        cropCanvas.height = targetH;
      }
      cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);

      return createImageBitmap(cropCanvas)
        .then(
          (bmp) =>
            new Promise((resolve) => {
              pending = resolve;
              pendingCrop = crop;
              worker.postMessage({ tipo: 'cuadro', id: ++seq, imagen: bmp }, [bmp]);
            })
        )
        .catch(() => {
          busy = false;
          pending = null;
          pendingCrop = null;
          return [];
        });
    },
    ms: () => lastMs,
    stats: () => ({ ms: lastMs, rawCount: lastRawCount, error: lastError }),
    error: () => lastError,
    cerrar() {
      worker.terminate();
    }
  };
}

const BACK_RE = /\b(back|rear|environment|trasera|posterior)\b/i;
const FRONT_RE = /\b(front|user|selfie|frontal|facetime)\b/i;
const ULTRAWIDE_RE = /(ultra[\s-]*wide|gran\s*angular|super[\s-]*wide|0\.[56]x|\bwide\s*angle\b)/i;
const AUX_BAD_RE = /\b(macro|depth|profundidad|tof|ir|infrared|mono|monochrome|bokeh)\b/i;
const TELE_RE = /\b(tele|telephoto|periscope|3x|5x|10x)\b/i;
const MAIN_GOOD_RE = /\b(main|principal|triple|dual\s*wide|back\s*camera|rear\s*camera)\b/i;
const PREF_CAM_KEY = 'palomas.preferredCameraId';

export function scoreBackCamera(device, index = 0) {
  const label = (device?.label || '').trim();
  const caps = typeof device?.getCapabilities === 'function' ? device.getCapabilities() : null;
  const facing = Array.isArray(caps?.facingMode) ? caps.facingMode : [];

  const isFront = facing.includes('user') || (!facing.includes('environment') && FRONT_RE.test(label));
  if (isFront) return -10000;

  const isBack = facing.includes('environment') || BACK_RE.test(label);
  let score = isBack ? 1000 : 0;

  if (ULTRAWIDE_RE.test(label)) score -= 600;
  if (AUX_BAD_RE.test(label)) score -= 700;
  if (TELE_RE.test(label)) score -= 250;
  if (MAIN_GOOD_RE.test(label)) score += 150;

  const cam2 = label.match(/camera2\s+(\d+)/i);
  if (cam2) {
    const idNum = Number(cam2[1]);
    if (idNum === 0) score += 300;
    else score -= idNum * 25;
  }

  if (caps) {
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      score += 80;
    }
    const mp = ((caps.width?.max || 0) * (caps.height?.max || 0)) / 1e6;
    if (mp > 0) score += Math.min(120, mp * 10);
  }

  return score - index * 0.1;
}

export function pickBestBackCamera(devices) {
  if (!Array.isArray(devices) || devices.length === 0) return null;
  let best = null;
  let bestScore = -Infinity;
  devices.forEach((d, idx) => {
    if (!d.deviceId) return;
    const s = scoreBackCamera(d, idx);
    if (s > bestScore) {
      bestScore = s;
      best = d;
    }
  });
  return bestScore > 0 ? { device: best, score: bestScore } : null;
}

export function getSavedCameraId() {
  try {
    return localStorage.getItem(PREF_CAM_KEY) || null;
  } catch {
    return null;
  }
}

export function saveCameraId(deviceId) {
  try {
    if (deviceId) localStorage.setItem(PREF_CAM_KEY, deviceId);
    else localStorage.removeItem(PREF_CAM_KEY);
  } catch {}
}

export async function listVideoDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'videoinput');
}

async function requestStream(videoConstraints) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: videoConstraints });
  } catch (err) {
    if (err?.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({ audio: false, video: true });
    }
    throw err;
  }
}

export async function openEnvironmentCamera(deviceId = null) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Este navegador no permite acceso a la cámara (requiere HTTPS).');
  }

  const isQuest = /OculusBrowser|Quest/i.test(navigator.userAgent || '');
  const idealSize = isQuest
    ? { width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } }
    : { width: { ideal: 1920 }, height: { ideal: 1080 } };

  if (deviceId) {
    try {
      return await requestStream({ deviceId: { exact: deviceId }, ...idealSize });
    } catch {
      return await requestStream({ facingMode: { ideal: 'environment' }, ...idealSize });
    }
  }

  const preDevices = await listVideoDevices();
  const hasLabels = preDevices.some((d) => d.deviceId && d.label);

  const savedId = getSavedCameraId();
  if (savedId && preDevices.some((d) => d.deviceId === savedId)) {
    try {
      return await requestStream({ deviceId: { exact: savedId }, ...idealSize });
    } catch {
      saveCameraId(null);
    }
  }

  if (hasLabels && preDevices.length > 1) {
    const picked = pickBestBackCamera(preDevices);
    if (picked?.device?.deviceId) {
      try {
        return await requestStream({ deviceId: { exact: picked.device.deviceId }, ...idealSize });
      } catch {}
    }
  }

  const initialStream = await requestStream({ facingMode: { ideal: 'environment' }, ...idealSize });

  const devices = await listVideoDevices();
  if (devices.length <= 1) return initialStream;

  const activeId = initialStream.getVideoTracks()[0]?.getSettings?.().deviceId;
  const activeIdx = devices.findIndex((d) => d.deviceId === activeId);
  const activeScore = activeIdx >= 0 ? scoreBackCamera(devices[activeIdx], activeIdx) : -Infinity;
  const picked = pickBestBackCamera(devices);

  if (picked?.device?.deviceId && picked.device.deviceId !== activeId && picked.score > activeScore + 10) {
    for (const t of initialStream.getTracks()) t.stop();
    try {
      return await requestStream({ deviceId: { exact: picked.device.deviceId }, ...idealSize });
    } catch {
      return await requestStream({ facingMode: { ideal: 'environment' }, ...idealSize });
    }
  }

  return initialStream;
}

export function createBirdTracker({ cerca = 0.12, vida = 1400, minHits = 1, palomaMin = 0.14 } = {}) {
  let nextId = 0;
  const pistas = [];
  let cfgMinHits = minHits;
  let cfgPalomaMin = palomaMin;
  let cfgCerca = cerca;

  return {
    pistas,
    configurar({ cerca: nextCerca, minHits: nextHits, palomaMin: nextPaloma } = {}) {
      if (typeof nextCerca === 'number') cfgCerca = nextCerca;
      if (typeof nextHits === 'number') cfgMinHits = nextHits;
      if (typeof nextPaloma === 'number') cfgPalomaMin = nextPaloma;
    },
    actualizar(cajas, now) {
      for (const box of cajas) {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        let match = null;
        let bestDist = Infinity;
        for (const tr of pistas) {
          if (tr.visto === now) continue;
          const dist = Math.hypot(tr.cx - cx, tr.cy - cy);
          if (dist < bestDist && dist < Math.max(cfgCerca, tr.w * 0.9)) {
            bestDist = dist;
            match = tr;
          }
        }
        if (!match) {
          match = {
            id: `blanco-${nextId++}`,
            vistos: 0,
            suma: 0,
            seguro: 0,
            palomaTop: 0,
            maxPuntaje: 0,
            cx,
            cy,
            w: box.w,
            h: box.h,
            especie: ''
          };
          pistas.push(match);
        }
        match.cx += (cx - match.cx) * 0.6;
        match.cy += (cy - match.cy) * 0.6;
        match.w += (box.w - match.w) * 0.6;
        match.h += (box.h - match.h) * 0.6;
        match.vistos++;
        match.suma += box.p || 0;
        match.seguro += box.seguro || 0;
        if (box.palomaTop) match.palomaTop++;
        if ((box.puntaje || 0) > match.maxPuntaje) match.maxPuntaje = box.puntaje || 0;
        if (box.especie) match.especie = box.especie;
        match.visto = now;
        match.caja = box;
      }
      for (let i = pistas.length - 1; i >= 0; i--) {
        if (now - pistas[i].visto > vida) pistas.splice(i, 1);
      }
    },
    tipo(tr) {
      if (tr.vistos < cfgMinHits && tr.maxPuntaje < 0.28) return null;
      if (tr.suma / tr.vistos >= cfgPalomaMin || tr.palomaTop / tr.vistos >= 0.45) return 'paloma';
      return 'otro';
    },
    sacar(tr) {
      const idx = pistas.indexOf(tr);
      if (idx >= 0) pistas.splice(idx, 1);
    }
  };
}

export function createCameraWatchdog(video) {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 12;
  const g = c.getContext('2d', { willReadFrequently: true });
  let prev = null;
  let lastChange = performance.now();
  let lastCheck = 0;
  let rvfcFrames = 0;
  let watchedVideo = null;

  function attachRvfc(v) {
    if (!v || v === watchedVideo) return;
    watchedVideo = v;
    if (typeof v.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        if (watchedVideo !== v) return;
        rvfcFrames++;
        lastChange = performance.now();
        v.requestVideoFrameCallback(onFrame);
      };
      try {
        v.requestVideoFrameCallback(onFrame);
      } catch {}
    }
  }
  attachRvfc(video);

  return {
    setVideo(nextVideo) {
      video = nextVideo;
      prev = null;
      lastChange = performance.now();
      attachRvfc(nextVideo);
    },
    reset() {
      prev = null;
      lastChange = performance.now();
      lastCheck = 0;
    },
    frames: () => rvfcFrames,
    revisar(now = performance.now()) {
      if (now - lastCheck < 450) return;
      lastCheck = now;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      g.drawImage(video, 0, 0, 16, 12);
      const data = g.getImageData(0, 0, 16, 12).data;
      let diff = 0;
      if (prev) {
        for (let i = 0; i < data.length; i += 4) {
          diff += Math.abs(data[i] - prev[i]) + Math.abs(data[i + 1] - prev[i + 1]);
        }
      }
      if (!prev || diff > 4) lastChange = now;
      prev = data;
    },
    frenada: (now = performance.now()) => !video || video.readyState < 2 || video.paused || now - lastChange > 2200
  };
}

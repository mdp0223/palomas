// Analizador de luminosidad para ¡Fuera palomas! (Cámara IA, MR y VR)

const SHARED_STORAGE_KEY = 'vr-hub.lastLightSample.v1';
const SHARED_TTL_MS = 5 * 60 * 1000;

export const LIGHT_LEVELS = {
  pitch_dark: {
    id: 'pitch_dark',
    icon: '🌑',
    label: 'Muy oscuro',
    shortLabel: 'Muy oscuro',
    tone: 'danger',
    preferVR: true,
    poorForCamera: true,
    poorForMR: true
  },
  low_light: {
    id: 'low_light',
    icon: '🌆',
    label: 'Poca luz',
    shortLabel: 'Poca luz',
    tone: 'warn',
    preferVR: true,
    poorForCamera: true,
    poorForMR: true
  },
  backlight: {
    id: 'backlight',
    icon: '🌤️',
    label: 'Contraluz fuerte',
    shortLabel: 'Contraluz',
    tone: 'warn',
    preferVR: false,
    poorForCamera: true,
    poorForMR: false
  },
  overexposed: {
    id: 'overexposed',
    icon: '☀️',
    label: 'Exceso de luz / Sol directo',
    shortLabel: 'Mucha luz',
    tone: 'warn',
    preferVR: true,
    poorForCamera: true,
    poorForMR: true
  },
  moderate: {
    id: 'moderate',
    icon: '💡',
    label: 'Luz moderada',
    shortLabel: 'Luz media',
    tone: 'info',
    preferVR: false,
    poorForCamera: false,
    poorForMR: false
  },
  optimal: {
    id: 'optimal',
    icon: '✨',
    label: 'Luz óptima',
    shortLabel: 'Luz óptima',
    tone: 'good',
    preferVR: false,
    poorForCamera: false,
    poorForMR: false
  }
};

const SOURCE_LABELS = {
  'camera-live': 'Cámara en vivo',
  camera: 'Medición cámara',
  xr: 'Sensor luz MR',
  sensor: 'Sensor de luz',
  shared: 'Medición reciente',
  clock: 'Estimación horaria'
};

export function getSourceLabel(source) {
  return SOURCE_LABELS[source] || 'Análisis de luz';
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function classifyMetrics({
  meanLuma,
  p10,
  p50,
  p90,
  darkRatio,
  brightRatio,
  clippedRatio = 0,
  meanSat = 0.25,
  iso = null
}) {
  const contrast = Math.max(0, p90 - p10);
  const isoFactor = iso && iso >= 1600 ? 0.78 : iso && iso >= 800 ? 0.88 : 1;
  const effectiveLuma = meanLuma * isoFactor;
  const score = Math.round(clamp((effectiveLuma / 255) * 100, 0, 100));

  let level = 'optimal';
  if (effectiveLuma < 28 || (p50 < 24 && darkRatio > 0.7)) {
    level = 'pitch_dark';
  } else if (darkRatio > 0.25 && brightRatio > 0.16 && contrast > 150) {
    level = 'backlight';
  } else if (effectiveLuma > 215 || brightRatio > 0.42 || clippedRatio > 0.3) {
    level = 'overexposed';
  } else if (
    effectiveLuma < 64 ||
    (p50 < 56 && darkRatio > 0.46) ||
    (effectiveLuma < 78 && meanSat < 0.12 && contrast < 45)
  ) {
    level = 'low_light';
  } else if (effectiveLuma < 102 || contrast < 36) {
    level = 'moderate';
  }

  return {
    level,
    score,
    meanLuma: Math.round(meanLuma),
    effectiveLuma: Math.round(effectiveLuma),
    contrast: Math.round(contrast),
    darkRatio: Number(darkRatio.toFixed(2)),
    brightRatio: Number(brightRatio.toFixed(2)),
    meanSat: Number(meanSat.toFixed(2)),
    iso: iso || null
  };
}

let sampleCanvas = null;
let sampleCtx = null;

function ensureSampleCtx() {
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 64;
    sampleCanvas.height = 48;
    sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  }
  return sampleCtx;
}

export function analyzeVideoLuminance(videoEl, track = null, source = 'camera-live') {
  if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
    return null;
  }
  const ctx = ensureSampleCtx();
  const W = 64;
  const H = 48;
  ctx.drawImage(videoEl, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;
  const hist = new Uint32Array(64);
  const total = W * H;

  let sumY = 0;
  let sumSat = 0;
  let darkPx = 0;
  let brightPx = 0;
  let clippedPx = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sumY += y;
    hist[Math.min(63, y >> 2)]++;

    const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
    const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (mx > 0) sumSat += (mx - mn) / mx;

    if (y < 34) darkPx++;
    if (y > 235) brightPx++;
    if (r > 248 && g > 248 && b > 248) clippedPx++;
  }

  let acc = 0;
  let p10 = 0;
  let p50 = 0;
  let p90 = 255;
  let got10 = false;
  let got50 = false;
  for (let b = 0; b < 64; b++) {
    acc += hist[b];
    const lumaVal = b * 4 + 2;
    if (!got10 && acc >= total * 0.1) {
      p10 = lumaVal;
      got10 = true;
    }
    if (!got50 && acc >= total * 0.5) {
      p50 = lumaVal;
      got50 = true;
    }
    if (acc >= total * 0.9) {
      p90 = lumaVal;
      break;
    }
  }

  let iso = null;
  try {
    const settings = track?.getSettings?.();
    if (typeof settings?.iso === 'number' && settings.iso > 0) iso = settings.iso;
  } catch {}

  const metrics = classifyMetrics({
    meanLuma: sumY / total,
    p10,
    p50,
    p90,
    darkRatio: darkPx / total,
    brightRatio: brightPx / total,
    clippedRatio: clippedPx / total,
    meanSat: sumSat / total,
    iso
  });

  return { ...metrics, source, timestamp: Date.now() };
}

export function analyzeLux(lux) {
  if (typeof lux !== 'number' || !Number.isFinite(lux) || lux < 0) return null;
  let level = 'optimal';
  let score = 70;
  if (lux < 15) {
    level = 'pitch_dark';
    score = Math.round(clamp((lux / 15) * 14, 2, 14));
  } else if (lux < 65) {
    level = 'low_light';
    score = Math.round(15 + ((lux - 15) / 50) * 18);
  } else if (lux < 220) {
    level = 'moderate';
    score = Math.round(34 + ((lux - 65) / 155) * 20);
  } else if (lux > 25000) {
    level = 'overexposed';
    score = 96;
  } else {
    level = 'optimal';
    score = Math.round(clamp(55 + (Math.log10(lux / 220) / 2.1) * 30, 55, 86));
  }
  return { level, score, lux: Math.round(lux), source: 'sensor', timestamp: Date.now() };
}

export function analyzeXRLightEstimate(lightEstimate) {
  if (!lightEstimate) return null;
  const sh = lightEstimate.sphericalHarmonicsCoefficients;
  const p = lightEstimate.primaryLightIntensity;
  let amb = 0;
  let pri = 0;
  if (sh && sh.length >= 3) {
    amb = Math.max(0, 0.2126 * sh[0] + 0.7152 * sh[1] + 0.0722 * sh[2]);
  }
  if (p) {
    pri = Math.max(0, 0.2126 * (p.x || 0) + 0.7152 * (p.y || 0) + 0.0722 * (p.z || 0));
  }
  const est = amb + pri * 0.45;
  if (est <= 0.0001) return null;

  let level = 'optimal';
  let score = 68;
  if (est < 0.08) {
    level = 'pitch_dark';
    score = Math.round(clamp((est / 0.08) * 14, 3, 14));
  } else if (est < 0.22) {
    level = 'low_light';
    score = Math.round(15 + ((est - 0.08) / 0.14) * 18);
  } else if (est < 0.45) {
    level = 'moderate';
    score = Math.round(35 + ((est - 0.22) / 0.23) * 20);
  } else if (est > 2.6) {
    level = 'overexposed';
    score = 95;
  } else {
    level = 'optimal';
    score = Math.round(clamp(56 + ((est - 0.45) / 2.15) * 30, 56, 86));
  }
  return { level, score, source: 'xr', timestamp: Date.now() };
}

export function estimateLightFromClock(date = new Date()) {
  const h = date.getHours() + date.getMinutes() / 60;
  let level = 'optimal';
  let score = 68;
  if (h >= 20.5 || h < 6.2) {
    level = 'low_light';
    score = 22;
  } else if (h < 8 || h >= 18.2) {
    level = 'moderate';
    score = 44;
  }
  return { level, score, source: 'clock', hour: date.getHours(), timestamp: Date.now() };
}

export function saveSharedLightSample(sample) {
  if (!sample || sample.source === 'clock') return;
  try {
    sessionStorage.setItem(
      SHARED_STORAGE_KEY,
      JSON.stringify({
        level: sample.level,
        score: sample.score,
        meanLuma: sample.meanLuma,
        contrast: sample.contrast,
        lux: sample.lux,
        source: sample.source,
        timestamp: sample.timestamp || Date.now()
      })
    );
  } catch {}
}

export function loadSharedLightSample() {
  try {
    const raw = sessionStorage.getItem(SHARED_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !LIGHT_LEVELS[parsed.level]) return null;
    if (Date.now() - (parsed.timestamp || 0) > SHARED_TTL_MS) return null;
    return { ...parsed, source: 'shared' };
  } catch {
    return null;
  }
}

export function createLightMonitor({ intervalMs = 1000, confirmCount = 2 } = {}) {
  let lastTick = 0;
  let current = null;
  let pendingLevel = null;
  let pendingHits = 0;
  let emaScore = null;

  function pushReading(raw) {
    if (!raw) return { changed: false, state: current };
    emaScore = emaScore == null ? raw.score : emaScore * 0.65 + raw.score * 0.35;
    const smoothed = { ...raw, score: Math.round(emaScore) };

    if (!current) {
      current = smoothed;
      pendingLevel = null;
      pendingHits = 0;
      saveSharedLightSample(current);
      return { changed: true, state: current };
    }

    if (smoothed.level === current.level) {
      current = smoothed;
      pendingLevel = null;
      pendingHits = 0;
      return { changed: false, state: current };
    }

    if (pendingLevel === smoothed.level) {
      pendingHits++;
    } else {
      pendingLevel = smoothed.level;
      pendingHits = 1;
    }

    if (pendingHits >= confirmCount) {
      current = smoothed;
      pendingLevel = null;
      pendingHits = 0;
      saveSharedLightSample(current);
      return { changed: true, state: current };
    }

    current = { ...current, score: smoothed.score, timestamp: smoothed.timestamp };
    return { changed: false, state: current };
  }

  return {
    sampleVideo(videoEl, track = null, now = performance.now()) {
      if (now - lastTick < intervalMs) return { changed: false, state: current };
      lastTick = now;
      return pushReading(analyzeVideoLuminance(videoEl, track, 'camera-live'));
    },
    sampleXR(lightEstimate, now = performance.now()) {
      if (now - lastTick < intervalMs) return { changed: false, state: current };
      lastTick = now;
      return pushReading(analyzeXRLightEstimate(lightEstimate));
    },
    reset() {
      lastTick = 0;
      current = null;
      pendingLevel = null;
      pendingHits = 0;
      emaScore = null;
    },
    getState: () => current
  };
}

export async function measureLightOnce(openStreamFn) {
  const stream = await openStreamFn();
  const track = stream.getVideoTracks?.()[0] || null;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
  document.body.appendChild(video);
  video.srcObject = stream;

  try {
    await video.play().catch(() => {});
    for (let i = 0; i < 45 && !video.videoWidth; i++) {
      await new Promise((r) => setTimeout(r, 60));
    }
    // Wait until Quest / Android browser decodes a non-blank frame (up to ~1.2s), or fall through if genuinely dark
    for (let w = 0; w < 12; w++) {
      const probe = analyzeVideoLuminance(video, track, 'camera');
      if (probe && probe.meanLuma > 3) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const samples = [];
    for (let k = 0; k < 3; k++) {
      const s = analyzeVideoLuminance(video, track, 'camera');
      if (s) samples.push(s);
      if (k < 2) await new Promise((r) => setTimeout(r, 170));
    }
    if (!samples.length) throw new Error('La cámara no devolvió imagen para medir la luz.');

    const last = samples[samples.length - 1];
    const final = {
      ...last,
      score: Math.round(samples.reduce((a, s) => a + s.score, 0) / samples.length),
      source: 'camera',
      timestamp: Date.now()
    };
    saveSharedLightSample(final);
    return final;
  } finally {
    video.srcObject = null;
    video.remove();
    for (const t of stream.getTracks()) t.stop();
  }
}

export function startAmbientLightSensor(onReading) {
  if (typeof window === 'undefined' || !('AmbientLightSensor' in window)) return () => {};
  try {
    const sensor = new window.AmbientLightSensor({ frequency: 0.5 });
    sensor.addEventListener('reading', () => {
      const r = analyzeLux(sensor.illuminance);
      if (r) {
        saveSharedLightSample(r);
        onReading(r);
      }
    });
    sensor.addEventListener('error', () => {});
    sensor.start();
    return () => {
      try {
        sensor.stop();
      } catch {}
    };
  } catch {
    return () => {};
  }
}

export function getPalomasAdvice(report, { vrSupported = false, arSupported = false, camOn = false } = {}) {
  const meta = LIGHT_LEVELS[report?.level] || LIGHT_LEVELS.moderate;
  const isClock = report?.source === 'clock';
  const virtualAction = vrSupported
    ? { id: 'vr', label: '🥽 Jugar en VR ahora' }
    : { id: 'plano', label: '🪟 Jugar virtual en ventana' };

  switch (meta.id) {
    case 'pitch_dark':
      return {
        meta,
        headline: 'Ambiente muy oscuro: la cámara IA no distingue palomas y MR pierde precisión.',
        tips: [
          'Prendé una luz suave en la habitación (el Quest la necesita para el tracking) y jugá ahora en VR.',
          'Dejá Cámara IA y MR en tu casa para cuando haya mejor luz.'
        ],
        primaryAction: virtualAction,
        badgeTarget: 'vr',
        xrShortTip: '🌑 Muy oscuro · Prendé una luz o jugá en VR virtual'
      };

    case 'low_light':
      return {
        meta,
        headline: isClock
          ? 'Es de noche: con poca luz conviene jugar palomas virtuales en VR.'
          : 'Poca luz: la cámara IA puede confundir palomas con otros pájaros y MR se ve granulado.',
        tips: [
          'Jugá ahora en VR (espacio virtual) y reservá MR / Cámara IA para cuando haya más luz de día.',
          'Si querés usar cámara, acercate a una ventana o balcón más iluminado.'
        ],
        primaryAction: virtualAction,
        badgeTarget: 'vr',
        xrShortTip: '🌆 Poca luz para Cámara IA/MR · Probá VR virtual ahora'
      };

    case 'backlight':
      return {
        meta,
        headline: 'Contraluz fuerte: los pájaros frente al cielo brillante se ven como siluetas.',
        tips: [
          'Cambiá de ángulo o acercate al borde de la ventana y probá Mira ×2/×4 para encuadrar solo el ave.',
          'Si el contraluz sigue fuerte, jugá ahora con palomas virtuales en VR o MR.'
        ],
        primaryAction: virtualAction,
        badgeTarget: 'vr',
        xrShortTip: '🌤️ Contraluz fuerte · Cambiá de ángulo o pasá a VR'
      };

    case 'overexposed':
      return {
        meta,
        headline: 'Sol directo o reflejo intenso: encandila la cámara IA y puede dañar los lentes del visor.',
        tips: [
          'Pasate a un sector con sombra o jugá adentro en VR hasta que baje el sol directo.'
        ],
        primaryAction: virtualAction,
        badgeTarget: 'vr',
        xrShortTip: '☀️ Demasiado sol/reflejo · Buscá sombra o jugá en VR'
      };

    case 'moderate':
      return {
        meta,
        headline: isClock
          ? 'Luz de atardecer/amanecer: medí la luz para ver si conviene Cámara IA, MR o VR.'
          : 'Luz moderada: MR y VR andan muy bien; en Cámara IA usá Mira ×2 si están lejos.',
        tips: [
          'Para palomas virtuales en tu casa (MR) o VR la iluminación alcanza bien.',
          'En Cámara IA conviene apuntar a zonas sin sombra profunda.'
        ],
        primaryAction: arSupported ? { id: 'mr', label: '🪟 Entrar en MR' } : virtualAction,
        badgeTarget: arSupported ? 'mr' : 'vr',
        xrShortTip: ''
      };

    case 'optimal':
    default:
      return {
        meta,
        headline: isClock
          ? 'Horario diurno: tocá «Medir luz» para confirmar que haya buena luz para Cámara IA y MR.'
          : '¡Excelente luz! Ideal para Cámara IA (palomas reales) y Realidad Mixta en tu casa.',
        tips: [
          'Aprovechá ahora para buscar palomas reales con Cámara IA o jugar en MR con tus muebles reales.'
        ],
        primaryAction: isClock
          ? null
          : camOn
            ? { id: 'cam-2d', label: '📷 Jugar Cámara IA (2D)' }
            : { id: 'cam-on', label: '📷 Prender cámara IA' },
        badgeTarget: isClock ? null : 'ai',
        xrShortTip: ''
      };
  }
}

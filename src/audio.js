// Motor de sonido procedural (Web Audio API) de ¡Fuera palomas!

let ctx = null;
let master = null;
let muted = false;
const silencers = new Set();

function ensureAudio() {
  if (muted || silencers.size) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.6;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  } catch {
    return null;
  }
}

export const audio = {
  get mudo() {
    return muted;
  },
  ponerMudo(val) {
    muted = Boolean(val);
    if (ctx && (muted || !silencers.size)) {
      (muted ? ctx.suspend() : ctx.resume()).catch(() => {});
    }
  },
  silenciar(tag = 'pestana') {
    silencers.add(tag);
    if (ctx) ctx.suspend().catch(() => {});
  },
  volver(tag = 'pestana') {
    silencers.delete(tag);
    if (ctx && !muted && !silencers.size) ctx.resume().catch(() => {});
  },
  despertar() {
    ensureAudio();
  },
  tono(freq, dur = 0.15, { tipo = 'sine', vol = 0.3, desliza = null, en = 0, ataque = 0.005 } = {}) {
    const c = ensureAudio();
    if (!c) return;
    const t = c.currentTime + en;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = tipo;
    osc.frequency.setValueAtTime(freq, t);
    if (desliza) osc.frequency.exponentialRampToValueAtTime(Math.max(20, desliza), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + ataque);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  },
  ruido(dur = 0.1, { freq = 1200, q = 1, vol = 0.3, en = 0, tipo = 'bandpass' } = {}) {
    const c = ensureAudio();
    if (!c) return;
    const t = c.currentTime + en;
    const len = Math.max(1, Math.ceil(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    const flt = c.createBiquadFilter();
    flt.type = tipo;
    flt.frequency.value = freq;
    flt.Q.value = q;
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(flt).connect(g).connect(master);
    src.start(t);
  },
  arpegio(notas, { paso = 0.07, tipo = 'triangle', vol = 0.25, dur = 0.18 } = {}) {
    notas.forEach((f, idx) => this.tono(f, dur, { tipo, vol, en: idx * paso }));
  }
};

export const sfx = {
  toque: () => audio.tono(520, 0.05, { tipo: 'square', vol: 0.08 }),
  empezar: () => audio.arpegio([523, 659, 784], { paso: 0.07, vol: 0.18, dur: 0.14 }),
  disparo: () => audio.tono(1300, 0.09, { tipo: 'square', vol: 0.07, desliza: 300 }),
  escopeta: () => {
    audio.ruido(0.16, { freq: 750, vol: 0.4, tipo: 'lowpass' });
    audio.tono(160, 0.12, { tipo: 'sawtooth', vol: 0.2, desliza: 55 });
  },
  efecto(tipo) {
    audio.tono(1300, 0.07, { tipo: 'square', vol: 0.06, desliza: 400 });
    if (tipo === 'plumas') {
      audio.ruido(0.25, { freq: 2500, vol: 0.35 });
      audio.tono(320, 0.08, { tipo: 'triangle', vol: 0.25, desliza: 160, en: 0.02 });
    } else if (tipo === 'confeti') {
      audio.arpegio([784, 988, 1175, 1568], { paso: 0.04, vol: 0.16, dur: 0.1 });
    } else if (tipo === 'puf') {
      audio.ruido(0.35, { freq: 500, vol: 0.5, tipo: 'lowpass' });
    } else if (tipo === 'chispas') {
      audio.ruido(0.3, { freq: 900, vol: 0.5, tipo: 'lowpass' });
      audio.tono(90, 0.25, { tipo: 'sawtooth', vol: 0.2, desliza: 40 });
    } else if (tipo === 'fuegos') {
      audio.ruido(0.4, { freq: 700, vol: 0.5, tipo: 'lowpass' });
      audio.arpegio([1046, 1318, 1568, 2093], { paso: 0.06, vol: 0.18, dur: 0.2 });
    }
  },
  pio: () => {
    audio.tono(3200, 0.05, { vol: 0.07, desliza: 4200 });
    audio.tono(3400, 0.05, { vol: 0.07, desliza: 4400, en: 0.09 });
  },
  ay: () => {
    audio.tono(2600, 0.12, { vol: 0.12, desliza: 1200 });
    audio.tono(300, 0.3, { tipo: 'square', vol: 0.12, desliza: 120, en: 0.1 });
  },
  cucu: () => {
    audio.tono(330, 0.18, { vol: 0.14, desliza: 290 });
    audio.tono(300, 0.3, { vol: 0.14, desliza: 250, en: 0.22 });
  },
  aleteo: () => {
    for (let i = 0; i < 4; i++) {
      audio.ruido(0.05, { freq: 1500, vol: 0.25, en: i * 0.07 });
    }
  },
  meta: () => audio.arpegio([659, 880, 1046], { paso: 0.08, vol: 0.2, dur: 0.18 }),
  gano: () => audio.arpegio([523, 659, 784, 1046, 1318], { paso: 0.09, vol: 0.2, dur: 0.3 }),
  perdio: () => audio.arpegio([392, 330, 262], { paso: 0.15, vol: 0.18, dur: 0.3 }),
  agarrar: () => audio.tono(380, 0.045, { tipo: 'triangle', vol: 0.1, desliza: 560 }),
  tomateSplat: () => {
    audio.ruido(0.16, { freq: 620, q: 0.9, vol: 0.42, tipo: 'bandpass' });
    audio.tono(185, 0.11, { tipo: 'sine', vol: 0.18, desliza: 65 });
  },
  bateAire: () => audio.ruido(0.11, { freq: 900, q: 1.4, vol: 0.2, tipo: 'bandpass' }),
  bateGolpe: (pleno = false, intensidad = 0.75) => {
    const k = Math.max(0.18, Math.min(1, intensidad));
    audio.ruido(0.055 + k * 0.04, { freq: pleno ? 2250 : 1150 + k * 550, q: 1.2, vol: (pleno ? 0.52 : 0.34) * (0.35 + k * 0.65), tipo: 'bandpass' });
    audio.tono(pleno ? 450 : 210 + k * 110, 0.08 + k * 0.07, { tipo: 'triangle', vol: (pleno ? 0.34 : 0.22) * (0.35 + k * 0.65), desliza: 110 });
  }
};

// Guardado por jugador en localStorage (con fallback en memoria)

const memStore = new Map();

function getStorage() {
  try {
    localStorage.setItem('__palomas_test__', '1');
    localStorage.removeItem('__palomas_test__');
    return localStorage;
  } catch {
    return {
      getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
      setItem: (k, v) => memStore.set(k, String(v)),
      removeItem: (k) => memStore.delete(k)
    };
  }
}

export function createStore(key, defaults) {
  const read = () => {
    try {
      const raw = getStorage().getItem(key);
      return { ...structuredClone(defaults), ...(raw ? JSON.parse(raw) : {}) };
    } catch {
      return structuredClone(defaults);
    }
  };

  let data = read();
  return {
    get datos() {
      return data;
    },
    guardar() {
      try {
        getStorage().setItem(key, JSON.stringify(data));
      } catch {}
    },
    borrar() {
      try {
        getStorage().removeItem(key);
      } catch {}
      data = structuredClone(defaults);
    }
  };
}

const KEY_PLAYERS = 'palomas-jugadores';
const KEY_ACTIVE = 'palomas-jugador';

function readJson(k, fallback) {
  try {
    const raw = getStorage().getItem(k);
    if (raw == null || raw === '') return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return typeof fallback === 'string' ? raw : fallback;
    }
  } catch {
    return fallback;
  }
}

function writeJson(k, val) {
  try {
    getStorage().setItem(k, JSON.stringify(val));
  } catch {}
}

export function getPlayers() {
  const list = readJson(KEY_PLAYERS, ['Jugador 1']);
  return Array.isArray(list) && list.length ? list : ['Jugador 1'];
}

export function getActivePlayer() {
  const players = getPlayers();
  const active = readJson(KEY_ACTIVE, players[0]);
  return players.includes(active) ? active : players[0];
}

export function setActivePlayer(name) {
  writeJson(KEY_ACTIVE, name);
}

export function addPlayer(rawName) {
  const name = rawName.trim().slice(0, 16);
  if (!name) return null;
  const players = getPlayers();
  if (!players.includes(name)) {
    players.push(name);
    writeJson(KEY_PLAYERS, players);
  }
  setActivePlayer(name);
  return name;
}

export function getPlayerStore(name) {
  const key = name === 'Jugador 1' ? 'palomas' : `palomas:${name}`;
  return createStore(key, {
    nivel: 1,
    record: 0,
    recordReal: 0,
    partidas: 0,
    total: 0,
    laser: true,
    iaPerfil: 'media',
    iaSensibilidad: 'alta'
  });
}

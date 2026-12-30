// Storico delle rigenerazioni DPF. I dati restano solo sul telefono.
// Voce: { start: ms, last: ms (ultimo segnale), km: contakm della centralina, done: fine vista }

import { loadTrips, REGEN_HOLD } from './record.js';

const KEY = 'rigenerazioni';
const MAX = 50;
const GAP = 5000; // oltre questo buco fra due letture non sappiamo cosa è successo
const NEW_AFTER = 600000; // un segnale dopo 10 minuti è un altro episodio

// Segue le letture di un collegamento e restituisce la voce da salvare quando cambia.
// È completata solo se il segnale resta spento per un minuto, a motore acceso, sotto i nostri occhi.
export function createTracker() {
  let entry = null;
  let zeroSince = null;
  let seen = 0;
  return (value, rpm, km, now) => {
    if (value === 1) {
      zeroSince = null;
      if (!entry || entry.done || now - entry.last > NEW_AFTER) entry = { start: now, last: now, km: null, done: false };
      entry.last = now;
      entry.km ??= km ?? null;
      return entry;
    }
    if (!entry || entry.done) return null;
    if (value !== 0 || !(rpm > 0)) {
      zeroSince = null;
      return null;
    }
    if (zeroSince === null || now - seen > GAP) zeroSince = now;
    seen = now;
    if (now - zeroSince < REGEN_HOLD * 1000) return null;
    entry.done = true;
    return entry;
  };
}

function read(storage) {
  try {
    return JSON.parse(storage.getItem(KEY));
  } catch {
    return null;
  }
}

export function saveEntry(storage, entry) {
  const list = [entry, ...(read(storage) ?? []).filter((e) => e.start !== entry.start)]
    .sort((a, b) => b.start - a.start)
    .slice(0, MAX);
  try {
    storage.setItem(KEY, JSON.stringify(list));
  } catch {
    // memoria piena: lo storico non è essenziale
  }
}

// La prima volta lo storico si ricostruisce dai viaggi già registrati.
export function loadHistory(storage) {
  if (!read(storage)) {
    for (const trip of loadTrips(storage).filter((t) => !t.demo)) {
      const column = (id) => trip.columns.findIndex((c) => c.id === id) + 1;
      const [regen, rpm, km] = ['regen', 'rpm', 'distance'].map(column);
      if (!regen) continue;
      const track = createTracker();
      for (const row of trip.rows) {
        const entry = track(row[regen], row[rpm], km ? row[km] : null, trip.start + row[0] * 1000);
        if (entry) saveEntry(storage, entry);
      }
    }
  }
  return read(storage) ?? [];
}

// Righe da mostrare, dalla più recente. now: serve a riconoscere quella ancora in corso.
export function describeHistory(list, now) {
  return list.map((e, i) => {
    const minutes = Math.max(1, Math.round((e.last - e.start) / 60000));
    let state = '✗ Fine non vista';
    if (e.done) state = '✓ Completata';
    else if (now - e.last < REGEN_HOLD * 1000) state = '… In corso';
    const previous = list.slice(i + 1).find((p) => p.done);
    const km = e.km !== null && previous && previous.km !== null ? e.km - previous.km : null;
    const since = km !== null && km >= 0 ? ` · ${km} km dalla precedente completata` : '';
    return { start: e.start, state, detail: `circa ${minutes} min di segnale${since}` };
  });
}

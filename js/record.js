// Registrazione dei viaggi. I dati restano solo sul telefono.
// Un viaggio: { start: ms, columns: [{ id, label, unit, decimals }], rows: [[secondi, v1, v2, ...]] }

import { createAverage } from './fuel.js';

const KEY = 'viaggi';
export const MAX_TRIPS = 5;

export function createTrip(columns, start) {
  return { start, columns: columns.map(({ id, label, unit, decimals }) => ({ id, label, unit, decimals })), rows: [] };
}

export function addRow(trip, latest, now) {
  trip.rows.push([Math.round((now - trip.start) / 1000), ...trip.columns.map((c) => latest[c.id] ?? null)]);
}

export function loadTrips(storage) {
  try {
    return JSON.parse(storage.getItem(KEY)) ?? [];
  } catch {
    return [];
  }
}

// Salva il viaggio (nuovo o aggiornato) in cima alla lista. Se la memoria è piena
// elimina i più vecchi; restituisce false se non ci sta nemmeno da solo.
export function saveTrip(storage, trip) {
  const trips = [trip, ...loadTrips(storage).filter((t) => t.start !== trip.start)]
    .sort((a, b) => b.start - a.start)
    .slice(0, MAX_TRIPS);
  while (trips.length) {
    try {
      storage.setItem(KEY, JSON.stringify(trips));
      return trips.includes(trip);
    } catch {
      trips.pop();
    }
  }
  return false;
}

const WARM = 80; // °C del liquido da cui il motore si considera caldo

// Riepilogo: coppie [etichetta, testo].
export function summarize(trip) {
  const series = (id) => {
    const i = trip.columns.findIndex((c) => c.id === id) + 1;
    return i ? trip.rows.filter((r) => r[i] !== null).map((r) => [r[0], r[i]]) : [];
  };
  const clock = (s) => `${Math.floor(s / 60)} min ${s % 60} s`;
  const out = [['Durata', clock(trip.rows.at(-1)?.[0] ?? 0)]];

  const speed = series('speed');
  if (speed.length > 1) {
    // Integrale della velocità; i buchi lunghi (app in secondo piano) non contano.
    let km = 0;
    for (let i = 1; i < speed.length; i++) {
      const dt = speed[i][0] - speed[i - 1][0];
      if (dt <= 5) km += (((speed[i][1] + speed[i - 1][1]) / 2) * dt) / 3600;
    }
    out.push(['Distanza stimata', `${km.toFixed(1).replace('.', ',')} km`]);
  }

  for (const [id, label, unit, decimals] of [
    ['speed', 'Velocità massima', 'km/h', 0],
    ['rpm', 'Giri massimi', 'giri/min', 0],
    ['boost', 'Sovralimentazione massima', 'bar', 2],
    ['railExt', 'Rail massimo', 'bar', 0],
    ['egt', 'Gas di scarico 1 massimo', '°C', 0],
  ]) {
    const values = series(id).map((p) => p[1]);
    if (values.length) out.push([label, `${values.reduce((a, b) => Math.max(a, b)).toFixed(decimals).replace('.', ',')} ${unit}`]);
  }

  const column = (id) => trip.columns.findIndex((c) => c.id === id) + 1;
  const [rateColumn, speedColumn] = [column('fuelRate'), column('speed')];
  if (rateColumn) {
    const add = createAverage();
    let total = null;
    for (const row of trip.rows) total = add(row[rateColumn], speedColumn ? (row[speedColumn] ?? undefined) : 0, row[0] * 1000);
    if (total?.liters) out.push(['Gasolio (stima)', `${total.liters.toFixed(2).replace('.', ',')} l`]);
    if (total?.per100) out.push(['Consumo medio (stima)', `${total.per100.toFixed(1).replace('.', ',')} l/100 km`]);
  }

  const coolant = series('coolant');
  if (coolant.length) {
    const warm = coolant.find((p) => p[1] >= WARM);
    let text = `${WARM} °C non raggiunti`;
    if (warm) text = coolant[0][1] >= WARM ? 'già caldo alla partenza' : `${WARM} °C dopo ${clock(warm[0])}`;
    out.push(['Riscaldamento', text]);
  }

  const regen = series('regen');
  if (regen.length) {
    const active = regen.filter((p) => p[1] === 1);
    const time = (s) => new Date(trip.start + s * 1000).toLocaleTimeString('it-IT');
    let text = 'non rilevata';
    if (active.length) {
      text = regen.at(-1)[0] - active.at(-1)[0] < REGEN_HOLD
        ? `dalle ${time(active[0][0])}, ancora in corso a fine registrazione`
        : `dalle ${time(active[0][0])} alle ${time(active.at(-1)[0])}`;
    }
    out.push(['Rigenerazione DPF', text]);
  }
  return out;
}

// Durante una rigenerazione il segnale si spegne per qualche secondo (es. in rilascio):
// la consideriamo finita solo dopo un minuto senza segnale.
export const REGEN_HOLD = 60; // s

// Toglie i valori non aggiornati di recente: un dato vecchio non va spacciato per attuale.
export const STALE_AFTER = 10000; // ms
export function fresh(latest, readAt, now) {
  return Object.fromEntries(Object.entries(latest).filter(([id]) => now - readAt[id] <= STALE_AFTER));
}

// Separatore ";" e virgola decimale: si apre direttamente con Excel/Numbers in italiano.
export function toCsv(trip) {
  // Il secondo replace evita il "-0,00".
  const number = (v, decimals = 0) => (v === null ? '' : v.toFixed(decimals).replace(/^-(?=[0.]*$)/, '').replace('.', ','));
  const header = ['Ora', 'Secondi', ...trip.columns.map((c) => (c.unit ? `${c.label} [${c.unit}]` : c.label))];
  const lines = trip.rows.map(([t, ...values]) => [
    new Date(trip.start + t * 1000).toLocaleTimeString('it-IT'),
    t,
    ...values.map((v, i) => number(v, trip.columns[i].decimals)),
  ]);
  return [header, ...lines].map((l) => l.join(';')).join('\r\n');
}

// Riduce i punti da disegnare mantenendo i picchi (minimo e massimo di ogni intervallo).
export function downsample(points, buckets) {
  if (points.length <= buckets * 2) return points;
  const out = [];
  const size = points.length / buckets;
  for (let b = 0; b < buckets; b++) {
    const part = points.slice(Math.floor(b * size), Math.floor((b + 1) * size));
    if (!part.length) continue;
    const low = part.reduce((a, p) => (p[1] < a[1] ? p : a));
    const high = part.reduce((a, p) => (p[1] > a[1] ? p : a));
    out.push(...(low === high ? [low] : [low, high].sort((a, c) => a[0] - c[0])));
  }
  return out;
}

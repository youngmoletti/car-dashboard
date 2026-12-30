// Registrazione dei viaggi. I dati restano solo sul telefono.
// Un viaggio: { start: ms, columns: [{ id, label, unit, decimals }], rows: [[secondi, v1, v2, ...]] }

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

// Separatore ";" e virgola decimale: si apre direttamente con Excel/Numbers in italiano.
export function toCsv(trip) {
  const number = (v, decimals = 0) => (v === null ? '' : v.toFixed(decimals).replace('.', ','));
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

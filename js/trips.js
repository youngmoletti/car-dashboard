// Pannello dei viaggi registrati: grafici ed esportazione.
import { loadTrips, toCsv, downsample, summarize } from './record.js';
import { BANDS, share, range } from './bands.js';

const $ = (id) => document.getElementById(id);
let trips = [];
let current = null;

const clock = (trip, seconds) => new Date(trip.start + seconds * 1000).toLocaleTimeString('it-IT');

function chart(trip, column, index) {
  const points = trip.rows.filter((r) => r[index + 1] !== null).map((r) => [r[0], r[index + 1]]);
  if (!points.length) return null;

  const fmt = (v) =>
    v.toLocaleString('it-IT', { minimumFractionDigits: column.decimals ?? 0, maximumFractionDigits: column.decimals ?? 0 });
  const values = points.map((p) => p[1]);
  const low = values.reduce((a, b) => Math.min(a, b));
  const high = values.reduce((a, b) => Math.max(a, b));
  const band = BANDS[column.id];
  const [bottom, top] = range(column.id, values);
  const end = trip.rows.at(-1)[0] || 1;
  const x = (t) => (t / end) * 100;
  const y = (v) => (top === bottom ? 30 : 56 - ((v - bottom) / (top - bottom)) * 52);
  const rect = band ? `<rect class="band" x="0" width="100" y="${y(band.max)}" height="${y(band.min) - y(band.max)}"/>` : '';
  const note = band ? `<p class="band-text">${band.text} · dentro per il ${Math.round(share(column.id, values) * 100)}% del tempo</p>` : '';
  const line = downsample(points, 300).map(([t, v]) => `${x(t)},${y(v)}`).join(' ');

  const el = document.createElement('figure');
  el.innerHTML = `
    <figcaption><span>${column.label}</span><span class="range">min ${fmt(low)} · max ${fmt(high)} ${column.unit}</span></figcaption>
    <svg viewBox="0 0 100 60" preserveAspectRatio="none" role="img" aria-label="${column.label} nel tempo">
      ${rect}<polyline points="${line}"/><line class="cursor" y1="0" y2="60" hidden />
    </svg>
    ${note}
    <p class="readout">Tocca il grafico per leggere un punto</p>`;

  const svg = el.querySelector('svg');
  const cursor = el.querySelector('.cursor');
  const point = (event) => {
    const box = svg.getBoundingClientRect();
    const t = ((event.clientX - box.left) / box.width) * end;
    const [time, value] = points.reduce((a, p) => (Math.abs(p[0] - t) < Math.abs(a[0] - t) ? p : a));
    cursor.setAttribute('x1', x(time));
    cursor.setAttribute('x2', x(time));
    cursor.removeAttribute('hidden');
    el.querySelector('.readout').textContent = `${clock(trip, time)} · ${fmt(value)} ${column.unit}`;
  };
  svg.addEventListener('pointerdown', point);
  svg.addEventListener('pointermove', point);
  return el;
}

function select(start) {
  current = trips.find((t) => t.start === start) ?? trips[0];
  if (!current) return;
  $('summary').replaceChildren(
    ...summarize(current).flatMap(([label, text]) => {
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = label;
      value.textContent = text;
      return [term, value];
    }),
  );
  $('charts').replaceChildren(...current.columns.map((c, i) => chart(current, c, i)).filter(Boolean));
  $('export').textContent = 'Salva CSV';
  $('copycsv').textContent = 'Copia CSV';
}

export function showTrips() {
  trips = loadTrips(localStorage);
  $('trips').hidden = !trips.length;
  $('trip').replaceChildren(
    ...trips.map((t) => new Option(new Date(t.start).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' }) + (t.demo ? ' (demo)' : ''), t.start)),
  );
  if (trips.length) select(trips[0].start);
}

$('trip').addEventListener('change', (e) => select(Number(e.target.value)));

$('export').addEventListener('click', async () => {
  const name = `viaggio-${new Date(current.start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
  const file = new File([toCsv(current)], name, { type: 'text/csv' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    $('export').textContent = 'Se non vedi il file, usa Copia CSV';
  } catch (e) {
    if (e?.name !== 'AbortError') $('export').textContent = 'Non riuscito: usa Copia CSV';
  }
});

$('copycsv').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(toCsv(current));
    $('copycsv').textContent = 'Copiato';
  } catch {
    $('copycsv').textContent = 'Copia non riuscita';
  }
});

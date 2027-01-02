import { Obd, PIDS, dpfZero, retry } from './obd.js';
import { BleTransport } from './ble.js';
import { Simulator } from './simulator.js';
import { createTrip, addRow, saveTrip, fresh, REGEN_HOLD } from './record.js';
import { showTrips } from './trips.js';
import { hasGauge, gaugeSvg, gaugeAngle } from './gauge.js';
import { createTracker, saveEntry, loadHistory, describeHistory } from './regen.js';
import { fuelRate, createAverage } from './fuel.js';
import * as order from './order.js';
import { BANDS, inBand, range } from './bands.js';
import { createMonitor, COOLANT_WARNING, COOLANT_CRITICAL } from './alerts.js';

const HISTORY = 60;
const BOOST = { id: 'boost', label: 'Sovralimentazione', unit: 'bar', decimals: 2 };

const FUEL_NOW = { id: 'fuelRate', label: 'Consumo ora (stima)', unit: 'l/h', decimals: 1 };
const FUEL_AVG = { id: 'fuelAvg', label: 'Consumo medio (stima)', unit: 'l/100 km', decimals: 1 };

const $ = (id) => document.getElementById(id);
const tiles = new Map();
const stored = localStorage.getItem('dpfZero');
const zeroDpf = dpfZero(stored === null ? null : Number(stored));
let demoMode = false;
let average = createAverage();
let trackRegen = createTracker();
let monitor = createMonitor();
let lastRegen = 0; // ultimo istante con rigenerazione attiva
const logLines = [];
const startLines = []; // fase di avvio: non viene mai scartata
let starting = false;
const fullLog = () => [...startLines, '…', ...logLines].join('\n');
let session = 0;
let transport = null;
let wakeLock = null;
let latest = {}; // ultimo valore letto per ogni riquadro
let readAt = {}; // quando è stato letto
let trip = null;
let timer = null;

function sample() {
  addRow(trip, fresh(latest, readAt, Date.now()), Date.now());
  const s = trip.rows.at(-1)[0];
  $('record').textContent = `■ Ferma ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // Salvataggio periodico: se la pagina si chiude si perdono pochi secondi.
  if (trip.rows.length % 10 === 0) save();
}

function save() {
  if (trip?.rows.length && !saveTrip(localStorage, trip)) log('Memoria piena: viaggio non salvato');
}

function startRecording() {
  trip = createTrip([...$('tiles').children].map((el) => tiles.get(el.dataset.id).def), Date.now());
  trip.demo = transport instanceof Simulator;
  timer = setInterval(sample, 1000);
  sample();
  $('trips').hidden = true;
}

function stopRecording() {
  if (!trip) return;
  clearInterval(timer);
  save();
  trip = null;
  $('record').textContent = '● Registra';
  showTrips();
}

// Si riscrive solo se cambia, così il lettore di schermo non ripete l'avviso ogni secondo.
function showAlerts(alerts) {
  const key = alerts.map((a) => a.text).join();
  if ($('alerts').dataset.key === key) return;
  $('alerts').dataset.key = key;
  $('alerts').replaceChildren(
    ...alerts.map(({ kind, text }) => Object.assign(document.createElement('p'), { className: kind, textContent: text })),
  );
}

// I riquadri senza letture recenti vengono sbiaditi e segnalati.
setInterval(() => {
  if (!transport) return;
  const current = fresh(latest, readAt, Date.now());
  showAlerts(monitor(current, Date.now()));
  const ids = Object.keys(latest);
  for (const id of ids) tiles.get(id)?.el.classList.toggle('stale', !(id in current));
  if (ids.length && !Object.keys(current).length) status('La centralina non risponde: valori non aggiornati', 'error');
}, 1000);

async function keepScreenOn() {
  navigator.bluetooth?.setScreenDimEnabled?.(true);
  wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
}

function log(line) {
  (starting ? startLines : logLines).push(`${new Date().toLocaleTimeString('it-IT')} ${line}`);
  if (logLines.length > 300) logLines.shift();
  if ($('diagnostics').open) $('log').textContent = fullLog();
}

// Bluefy a volte segnala gli errori con un testo semplice o un numero, senza "message".
function describe(e) {
  if (e?.message) return e.message;
  if (e?.name) return e.name;
  const json = typeof e === 'object' ? JSON.stringify(e) : String(e);
  return `errore senza descrizione (${typeof e}: ${json})`;
}

function status(text, kind = '') {
  $('status').textContent = text;
  $('status').className = kind;
}

// Avvisi: sempre testo + simbolo, mai solo colore.
function alertFor(id, v) {
  if (id === 'coolant') {
    if (v >= COOLANT_CRITICAL) return ['critical', '⚠ Troppo calda'];
    if (v >= COOLANT_WARNING) return ['warning', '⚠ Alta'];
    if (v < 70) return ['info', '❄ Motore freddo'];
  }
  if (id === 'mil' && v) return ['warning', '⚠ Fai controllare l’auto'];
  if (id === 'dtc' && v > 0) return ['warning', '⚠ Da leggere con la diagnosi'];
  if (id === 'oil' && v >= 130) return ['critical', '⚠ Troppo calda'];
  if (id === 'voltage' && v < 11.5) return ['warning', '⚠ Bassa'];
  return ['', ''];
}

function addTile(def) {
  const el = document.createElement('article');
  el.className = def.hero ? 'tile hero' : 'tile';
  el.dataset.id = def.id;
  const value = `<p class="reading"><span class="value">–</span> <span class="unit">${def.unit}</span></p>`;
  el.innerHTML = `
    <span class="handle" aria-label="Sposta">⠿</span>
    <h2>${def.label}</h2>
    ${hasGauge(def.id) ? `<div class="dial">${gaugeSvg(def.id)}${value}</div>` : value}
    <p class="alert"></p>
    ${hasGauge(def.id) ? '' : '<svg class="spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><rect class="band" x="0" width="100" height="0"/><polyline/></svg>'}
    <p class="band-text"></p>
    <p class="range"></p>`;
  $('tiles').append(el);
  tiles.set(def.id, { def, el, history: [], min: Infinity, max: -Infinity });
}

function show(id, v) {
  const tile = tiles.get(id);
  if (!tile || v === null) return;
  latest[id] = v;
  readAt[id] = Date.now();
  const { def, el, history } = tile;
  el.classList.remove('stale');
  const fmt = (n) =>
    n.toLocaleString('it-IT', { minimumFractionDigits: def.decimals ?? 0, maximumFractionDigits: def.decimals ?? 0 });

  history.push(v);
  if (history.length > HISTORY) history.shift();
  tile.min = Math.min(tile.min, v);
  tile.max = Math.max(tile.max, v);

  el.querySelector('.value').textContent = def.text ? def.text[v] : fmt(v);
  el.querySelector('.range').textContent = def.text ? '' : `min ${fmt(tile.min)} · max ${fmt(tile.max)}`;

  const [kind, text] = alertFor(id, v);
  el.dataset.alert = kind;
  el.querySelector('.alert').textContent = text;

  const band = BANDS[id];
  if (band) el.querySelector('.band-text').textContent = `${inBand(id, v) ? '✓ ' : ''}${band.text}`;

  if (hasGauge(id)) {
    el.querySelector('.needle').style.transform = `rotate(${gaugeAngle(id, v)}deg)`;
    return;
  }
  const [low, high] = range(id, history);
  const y = (n) => 22 - ((n - low) / (high - low || 1)) * 20;
  if (band) {
    const rect = el.querySelector('rect.band');
    rect.setAttribute('y', y(band.max));
    rect.setAttribute('height', y(band.min) - y(band.max));
  }
  const points = history.map((n, i) => `${(i / (HISTORY - 1)) * 100},${y(n)}`);
  el.querySelector('polyline').setAttribute('points', points.join(' '));
}

function showHistory() {
  const rows = describeHistory(loadHistory(localStorage), Date.now());
  $('history').hidden = !rows.length;
  $('regens').replaceChildren(
    ...rows.map(({ start, state, detail }) => {
      const item = document.createElement('li');
      const when = new Date(start).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' });
      item.innerHTML = '<span></span><span></span><small></small>';
      [when, state, detail].forEach((text, i) => (item.children[i].textContent = text));
      return item;
    }),
  );
}

function arrangeTiles() {
  const ids = order.sortIds([...$('tiles').children].map((el) => el.dataset.id), order.load(localStorage));
  ids.forEach((id) => $('tiles').append(tiles.get(id).el));
  $('tools').hidden = false;
}

function setEditing(on) {
  $('tiles').classList.toggle('editing', on);
  $('arrange').textContent = on ? '✓ Fine' : '⇅ Riordina riquadri';
}

function showDpf(raw) {
  const { value, zero } = zeroDpf(raw, latest.rpm, Date.now());
  if (zero !== null) localStorage.setItem('dpfZero', zero);
  show('dpfDelta', value);
  const note = zero === null ? 'Zero non ancora misurato (quadro acceso, motore spento)' : `Corretto: zero del sensore ${zero.toLocaleString('it-IT')} kPa`;
  tiles.get('dpfDelta').el.querySelector('.alert').textContent = note;
}

// I valori veloci a ogni giro, quelli lenti (temperature, ecc.) uno per giro.
async function poll(obd, available, mine) {
  // Un gruppo per ogni PID, così non lo si chiede due volte.
  const groups = Object.values(available.reduce((all, p) => ((all[p.pid] ??= []).push(p), all), {}));
  const fast = groups.filter((g) => g[0].fast);
  const slow = groups.filter((g) => !g[0].fast);
  if (!available.some((p) => p.id === 'voltage')) slow.push([{ id: 'voltage', adapter: true }]);

  let turn = 0;
  let failures = 0;
  let cycles = 0;
  let since = performance.now();

  while (mine === session) {
    if (transport.lost) throw new Error('Collegamento perso');
    const batch = slow.length ? [...fast, slow[turn++ % slow.length]] : fast;
    for (const group of batch) {
      if (mine !== session) return;
      try {
        const values = group[0].adapter ? [await obd.voltage()] : await obd.readGroup(group);
        failures = 0;
        group.forEach((def, i) => {
          if (values[i] === null) return;
          if (def.id === 'dpfDelta' && !demoMode) return showDpf(values[i]);
          show(def.id, values[i]);
          const absolute = latest.map ?? latest.boostAbs;
          if (['map', 'boostAbs', 'baro'].includes(def.id) && absolute !== undefined) {
            show('boost', (absolute - (latest.baro ?? 101)) / 100);
          }
          if (def.id === 'lambda') {
            const current = fresh(latest, readAt, Date.now());
            const rate = fuelRate(current.maf, current.lambda, current.load);
            const { per100 } = average(rate, current.speed, Date.now());
            if (rate !== null) show('fuelRate', rate);
            if (per100 !== null) show('fuelAvg', per100);
          }
          if (def.id === 'regen') {
            if (values[i] === 1) lastRegen = Date.now();
            $('regen').hidden = Date.now() - lastRegen >= REGEN_HOLD * 1000;
            const entry = demoMode ? null : trackRegen(values[i], latest.rpm, latest.distance, Date.now());
            if (entry) {
              saveEntry(localStorage, entry);
              showHistory();
            }
          }
        });
      } catch (e) {
        log(describe(e));
        if (transport?.lost || ++failures >= 3) throw e;
      }
    }
    cycles++;
    const elapsed = performance.now() - since;
    if (elapsed > 2000 && Object.keys(fresh(latest, readAt, Date.now())).length) {
      status(`${transport instanceof Simulator ? 'DEMO, dati finti' : 'Collegato'} · ${((cycles * 1000) / elapsed).toFixed(1)} letture/s`, 'ok');
      cycles = 0;
      since = performance.now();
    }
  }
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (promise, ms) =>
  Promise.race([promise, pause(ms).then(() => Promise.reject(new Error('Tempo scaduto')))]);

// Riapre il collegamento; la registrazione intanto continua (con celle vuote).
async function reconnect(obd, mine) {
  const link = transport;
  link.disconnect();
  return retry(
    async (n) => {
      status(`Collegamento perso, riconnessione (tentativo ${n})…`, 'error');
      log(`Riconnessione, tentativo ${n}`);
      try {
        await withTimeout(link.open(), 10000);
        await obd.configure();
        await obd.send('0100', 15000);
      } catch (e) {
        log(describe(e));
        link.disconnect();
        throw e;
      }
    },
    { attempts: 40, wait: () => pause(2000), cancelled: () => mine !== session },
  );
}

function stop(message, kind) {
  if (transport) log(`Chiusura: ${message}`);
  session++;
  stopRecording();
  $('record').hidden = true;
  $('regen').hidden = true;
  lastRegen = 0;
  trackRegen = createTracker();
  monitor = createMonitor();
  showAlerts([]);
  showHistory();
  transport?.disconnect();
  transport = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  $('connect').hidden = $('demo').hidden = false;
  $('stop').hidden = true;
  status(message, kind);
}

// Registra ogni comando e risposta nel pannello di diagnostica.
const logged = (t) => ({
  async send(command, timeout) {
    const reply = await t.send(command, timeout);
    log(`${command} → ${reply.trim().replace(/[\r\n]+/g, ' | ')}`);
    return reply;
  },
});

async function start(demo) {
  const mine = ++session;
  $('connect').hidden = $('demo').hidden = true;
  $('stop').hidden = false;
  setEditing(false);
  $('tools').hidden = true;
  tiles.clear();
  latest = {};
  readAt = {};
  demoMode = demo;
  average = createAverage();
  starting = true;
  logLines.push(...startLines.splice(0));
  logLines.splice(0, logLines.length - 300);
  log(`Versione 18 · ${demo ? 'demo' : 'collegamento'}`);
  $('tiles').replaceChildren();

  try {
    transport = demo
      ? new Simulator()
      : new BleTransport({
          log,
          onDisconnect: () => log('Collegamento Bluetooth perso'),
        });
    status(demo ? 'Avvio demo…' : 'Ricerca adattatore…');
    if (!demo) await transport.connect();
    if (mine !== session) return;

    // Lo schermo resta acceso, se il browser lo permette.
    await keepScreenOn();

    status('Interrogazione della centralina…');
    const obd = new Obd(logged(transport));
    const available = await obd.init();
    if (mine !== session) return;
    log(`PID supportati: ${[...obd.supported].map((p) => p.toString(16).padStart(2, '0')).join(' ')}`);

    // Campioni grezzi (sola lettura) per controllare le formule dei PID estesi.
    const raw = logged(transport);
    for (const pid of [0x69, 0x6d, 0x70, 0x7a, 0x8b, 0x8c]) {
      if (obd.supported.has(pid)) await raw.send(`01${pid.toString(16).toUpperCase()}`, 3000).catch((e) => log(describe(e)));
    }
    if (mine !== session) return;
    starting = false;
    available.forEach(addTile);
    if (!tiles.has('voltage')) addTile(PIDS.find((p) => p.id === 'voltage'));
    if (tiles.has('map') || tiles.has('boostAbs')) addTile(BOOST);
    if (tiles.has('maf') && tiles.has('lambda') && tiles.has('load')) [FUEL_NOW, FUEL_AVG].forEach(addTile);
    arrangeTiles();

    $('record').hidden = false;
    while (mine === session) {
      try {
        await poll(obd, available, mine);
      } catch (e) {
        if (demo || mine !== session) throw e;
        log(`Lettura interrotta: ${describe(e)}`);
        if (await reconnect(obd, mine)) log('Riconnesso');
      }
    }
  } catch (e) {
    log(`Errore: ${describe(e)}`);
    starting = false;
    $('diagnostics').open = true;
    if (mine === session) stop(e?.name === 'NotFoundError' ? 'Nessun dispositivo scelto' : describe(e), 'error');
  }
}

$('connect').addEventListener('click', () => start(false));
$('demo').addEventListener('click', () => start(true));
$('stop').addEventListener('click', () => stop('Scollegato'));
$('arrange').addEventListener('click', () => setEditing(!$('tiles').classList.contains('editing')));
order.enableDrag($('tiles'), (ids) => order.save(localStorage, ids));
$('record').addEventListener('click', () => (trip ? stopRecording() : startRecording()));
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
  else if (transport) keepScreenOn();
});
$('diagnostics').addEventListener('toggle', () => ($('log').textContent = fullLog()));
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(fullLog());
    $('copy').textContent = 'Copiato';
  } catch {
    $('copy').textContent = 'Copia non riuscita: seleziona il testo';
  }
});

showTrips();
showHistory();
if (new URLSearchParams(location.search).has('demo')) start(true);

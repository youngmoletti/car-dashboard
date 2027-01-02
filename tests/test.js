import { fuelRate, createAverage } from '../js/fuel.js';
import { createTracker, describeHistory } from '../js/regen.js';
// Esecuzione: gjs -m tests/test.js
import { createTrip, addRow, saveTrip, loadTrips, toCsv, downsample, MAX_TRIPS, summarize, fresh } from '../js/record.js';
import { createMonitor } from '../js/alerts.js';
import { inBand, share, range } from '../js/bands.js';
import { gaugeAngle } from '../js/gauge.js';
import { sortIds, save, load } from '../js/order.js';
import { BleTransport } from '../js/ble.js';
import { Obd, PIDS, assertReadOnly, dpfZero, retry, messages, dataFor, supportedFrom } from '../js/obd.js';

let failed = 0;
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  print(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`}`);
}

const pid = (id) => PIDS.find((p) => p.id === id);

check('riga singola', dataFor('410C1AF8\r\r', 0x0c), [[0x1a, 0xf8]]);
check('giri', pid('rpm').decode([0x1a, 0xf8]), 1726);
check('due centraline', dataFor('410D32\r410D33\r', 0x0d), [[0x32], [0x33]]);
check('ricerca protocollo', dataFor('SEARCHING...\r4100BE3EA813\r', 0x00), [[0xbe, 0x3e, 0xa8, 0x13]]);
check('nessun dato', messages('NO DATA\r'), []);
check('più righe', messages('00B\r0:417801089800\r1:0000000000AAAA\r'), [[0x41, 0x78, 1, 8, 0x98, 0, 0, 0, 0, 0, 0]]);
check('gas di scarico', pid('egt').decode([0x01, 0x08, 0x98, 0, 0]), 180);
check('secondo sensore', pid('dpf').decode([0x02, 0, 0, 0x08, 0x98]), 180);
const real = dataFor('00B\r0:417803050E04\r1:A700000000AAAA\r', 0x78)[0];
check('auto: gas di scarico', [pid('egt').decode(real), pid('egt2').decode(real)].map(Math.round), [89, 79]);
check('turbo', pid('boostAbs').decode([0x03, 0x0c, 0xa0, 0x0c, 0xa0]), 101);
check('DPF con segno', pid('dpfDelta').decode([0x01, 0xff, 0x9c]), -1);
check('campo non valido', pid('railExt').decode([0x00, 0, 0, 0, 0]), null);
const car = (raw, p) => pid(p).decode(dataFor(raw, pid(p).pid)[0]);
check('auto: turbo', Math.round(car('00C\r0:41700200000C\r1:A90000000000AA\r', 'boostAbs')), 101);
check('auto: rail', car('00D\r0:416D0200000B\r1:A4000000000000\r', 'railExt'), 298);
check('PID supportati', supportedFrom(0, [0x80, 0x00, 0x00, 0x01]), [1, 32]);

// Centralina finta per init e lettura.
const replies = {
  ATRV: '12.4V', '0100': '410000180000', '01051': '41057B', '010C1': 'NO DATA',
};
const obd = new Obd({ send: async (c) => replies[c] ?? 'OK' });
check('init', (await obd.init()).map((p) => p.id), ['rpm', 'speed']);
check('lettura', await obd.read(pid('coolant')), 83);
check('lettura senza dati', await obd.read(pid('rpm')), null);
check('tensione', await obd.voltage(), 12.4);

const silent = new Obd({ send: async () => 'UNABLE TO CONNECT' });
let error = '';
try { await silent.init(); } catch (e) { error = e.message; }
check('quadro spento', error.includes('UNABLE TO CONNECT'), true);

const allowed = (c) => { try { assertReadOnly(c); return true; } catch { return false; } };
// Cancellazione errori, scrittura, comandi di servizio, header personalizzati, comandi concatenati.
for (const c of ['04', '08', '2EF190', '31010203', '1101', '14FFFFFF', '2701', '1003', 'ATSH6F1', 'ATPP', '010C\r04', '010C\n', '']) {
  check(`bloccato ${JSON.stringify(c)}`, allowed(c), false);
}

// Tutto ciò che l'app invia davvero passa il controllo.
const sent = [];
const spy = new Obd({ send: async (c) => (sent.push(c), c.startsWith('01') ? '4100FFFFFFFF\r4120FFFFFFFF\r4140FFFFFFFF\r4160FFFFFFFF' : 'OK') });
for (const def of await spy.init()) await spy.read(def);
await spy.voltage();
check('comandi dell\'app ammessi', sent.filter((c) => !allowed(c)), []);

// Il trasporto Bluetooth rifiuta prima di trasmettere.
let written = 0;
const ble = new BleTransport({ log() {}, onDisconnect() {} });
ble.writer = { properties: {}, writeValue: async () => written++ };
let refused = false;
try { await ble.send('04', 100); } catch { refused = true; }
check('Bluetooth: nulla trasmesso', [refused, written], [true, 0]);

// Registrazione
const memory = (limit = 1e9) => {
  let value = null;
  return { getItem: () => value, setItem: (k, v) => { if (v.length > limit) throw new Error('piena'); value = v; } };
};
const t0 = createTrip([{ id: 'rpm', label: 'Giri', unit: 'giri/min' }, { id: 'voltage', label: 'Batteria', unit: 'V', decimals: 1 }], 1000);
addRow(t0, { rpm: 950 }, 1000);
addRow(t0, { rpm: 1000, voltage: 14.26 }, 3000);
check('righe', t0.rows, [[0, 950, null], [2, 1000, 14.26]]);
check('csv', toCsv(t0).split('\r\n')[2].split(';').slice(1), ['2', '1000', '14,3']);
const store = memory();
for (let i = 1; i <= MAX_TRIPS + 2; i++) saveTrip(store, { start: i, columns: [], rows: [] });
saveTrip(store, { start: MAX_TRIPS + 2, columns: [], rows: [[0]] });
check('ultimi viaggi, senza doppioni', loadTrips(store).map((t) => t.start), [7, 6, 5, 4, 3]);
const small = memory(100);
saveTrip(small, { start: 1, columns: [], rows: [] });
check('memoria piena: resta il nuovo', [saveTrip(small, { start: 2, columns: [], rows: [] }), saveTrip(small, { start: 3, columns: [], rows: [] }), loadTrips(small)[0].start], [true, true, 3]);
check('troppo grande', saveTrip(memory(5), t0), false);
const many = Array.from({ length: 1000 }, (_, i) => [i, i === 500 ? 99 : 0]);
check('picco conservato', [downsample(many, 50).length <= 100, downsample(many, 50).some((p) => p[1] === 99)], [true, true]);

// Riepilogo e acceleratore
const t1 = createTrip(['speed', 'coolant', 'regen'].map((id) => ({ id })), 0);
for (let s = 0; s <= 36; s++) addRow(t1, { speed: 100, coolant: 70 + s, regen: 0 }, s * 1000);
const info = Object.fromEntries(summarize(t1));
check('riepilogo', [info['Distanza stimata'], info.Riscaldamento, info['Rigenerazione DPF']], ['1,0 km', '80 °C dopo 0 min 10 s', 'non rilevata']);
check('pedale', [37, 30, 206, 207].map((raw) => pid('pedal').decode([raw])), [0, 0, 100, 100]);
const z = dpfZero();
check('DPF senza zero', z(-0.9, 950, 0).value, -0.9);
check('motore appena spento', z(-0.5, 0, 1000).zero, null);
check('zero misurato', z(-1.4, 0, 4000).value, 0);
check('zero applicato a motore acceso', Math.round(z(-0.9, 950, 9000).value * 10) / 10, 0.5);
let requests = 0;
const twin = new Obd({ send: async () => (requests++, '417803050E04A700000000') });
check('un comando, due sensori', [(await twin.readGroup([pid('egt'), pid('egt2')])).map(Math.round), requests], [[89, 79], 1]);

check('dati vecchi scartati', fresh({ rpm: 950, rail: 248 }, { rpm: 20000, rail: 1000 }, 21000), { rpm: 950 });

// Riconnessione
let tries = 0;
const ok = await retry(async () => { if (++tries < 3) throw new Error('no'); }, { attempts: 5, wait: async () => {} });
check('riprova finché riesce', [ok, tries], [true, 3]);
check('annullata', await retry(async () => {}, { attempts: 5, wait: async () => {}, cancelled: () => true }), false);

let drops = 0;
const link = new BleTransport({ log() {}, onDisconnect: () => drops++ });
link.disconnect();
link.handleDrop();
check('chiusura voluta non è una perdita', [drops, !!link.lost], [0, false]);
link.closed = false;
link.handleDrop();
link.handleDrop();
check('perdita segnalata una volta', [drops, link.lost], [1, true]);

// Quadranti e ordine dei riquadri
check('lancetta', [gaugeAngle('rpm', 0), gaugeAngle('rpm', 3000), gaugeAngle('speed', 999)], [135, 270, 405]);
check('ordine salvato', sortIds(['a', 'b', 'c', 'd'], ['c', 'a']), ['c', 'a', 'b', 'd']);
const kept = memory();
save(kept, ['a', 'oil']);
save(kept, ['b', 'a']);
check('riquadri assenti ricordati', load(kept), ['b', 'a', 'oil']);

// Fasce
check('fascia', [inBand('coolant', 79), inBand('coolant', 80), inBand('boost', 1)], [false, true, false]);
check('quota e scala', [share('rpm', [900, 1600, 2000, 3000]), range('coolant', [59, 70])], [0.5, [59, 100]]);

const t2 = createTrip([{ id: 'regen' }], 0);
addRow(t2, { regen: 0 }, 0);
addRow(t2, { regen: 1 }, 1000);
check('rigenerazione interrotta', Object.fromEntries(summarize(t2))['Rigenerazione DPF'].includes('ancora in corso'), true);

addRow(t2, { regen: 0 }, 9000);
check('pausa breve: rigenerazione non finita', Object.fromEntries(summarize(t2))['Rigenerazione DPF'].includes('ancora in corso'), true);
addRow(t2, { regen: 0 }, 70000);
check('dopo un minuto: finita', Object.fromEntries(summarize(t2))['Rigenerazione DPF'].includes('ancora in corso'), false);

const track = createTracker();
let done = null;
check('nessun segnale, nessuna voce', track(0, 900, 100, 0), null);
const started = track(1, 900, 100, 1000);
for (let s = 2; s <= 70; s++) done = track(0, 0, 100, s * 1000) ?? done;
check('a motore spento non si completa', done, null);
for (let s = 80; s <= 139; s++) done = track(0, 900, 100, s * 1000) ?? done;
check('59 s di segnale spento non bastano', done, null);
check('dopo un buco si riparte', track(0, 900, 100, 300000), null);
for (let s = 301; s <= 360; s++) done = track(0, 900, 100, s * 1000) ?? done;
check('completata dopo un minuto', done === started && done.done, true);

const rows = describeHistory([{ start: 9e6, last: 9.48e6, km: 1500, done: true }, { start: 5e6, last: 5.1e6, km: 1100, done: false }, { start: 1e6, last: 1.2e6, km: 1000, done: true }], 2e7);
check('km fra due completate', rows[0].detail, 'circa 8 min di segnale · 500 km dalla precedente completata');
check('fine non vista', rows[1].state, '✗ Fine non vista');

// Risposta vera della F20 al minimo
const idle = dataFor('013\r0:418C30000000\r1:0000000000B604\r2:1FD800000000AA\r\r>', 0x8c)[0];
const lambdaDef = PIDS.find((p) => p.id === 'lambda');
check('lambda al minimo', lambdaDef.decode(idle).toFixed(2), '5.68');
check('consumo al minimo', fuelRate(11.7, 5.68, 36).toFixed(2), '0.61');
check('in rilascio zero', fuelRate(20, 7.99, 0), 0);
check('sonda a fondo scala', fuelRate(10, 7.99, 30), null);
const add = createAverage();
let total;
for (let s = 0; s <= 36; s++) total = add(6, 100, s * 1000);
check('media 6 l/h a 100 km/h', total.per100.toFixed(1), '6.0');
check('errori e spia', [PIDS.find((p) => p.id === 'mil').decode([0x82, 7, 0x61, 0]), PIDS.find((p) => p.id === 'dtc').decode([0x82, 7, 0x61, 0])].join(), '1,2');

const monitor = createMonitor();
const kinds = (values, s) => monitor(values, s * 1000).map((a) => a.kind).join();
check('temperatura: normale', kinds({ coolant: 104 }, 0), '');
check('temperatura: alta, poi critica', [kinds({ coolant: 105 }, 1), kinds({ coolant: 112 }, 2)], ['warning', 'critical']);
check('temperatura: margine', [kinds({ coolant: 110 }, 3), kinds({ coolant: 103 }, 4), kinds({}, 5), kinds({ coolant: 102 }, 6)], ['critical', 'warning', 'warning', '']);
const low = { voltage: 11.4, rpm: 900 };
check('ricarica: attesa', [kinds(low, 10), kinds(low, 29), kinds(low, 30)], ['', '', 'critical']);
check('ricarica: motore spento', kinds({ voltage: 12, rpm: 0 }, 31), '');
check('ricarica: calo breve', [kinds(low, 40), kinds({ voltage: 14.2, rpm: 900 }, 50), kinds(low, 65)], ['', '', '']);

// Il simulatore deve essere letto correttamente dal codice vero.
globalThis.setTimeout ??= (f) => f();
const { Simulator } = await import('../js/simulator.js');
const demo = new Obd(new Simulator());
const available = await demo.init();
check('demo: parametri', available.length, 21);
for (const def of available) {
  const v = await demo.read(def);
  check(`demo: ${def.id}`, Number.isFinite(v), true);
}

print(failed ? `${failed} test falliti` : 'Tutti i test superati');
if (failed) imports.system.exit(1);

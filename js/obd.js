// Protocollo ELM327 / STN e decodifica dei PID OBD-II (modo 01). Solo lettura.

const word = (d, i = 0) => d[i] * 256 + d[i + 1];
const percent = (d) => (d[0] * 100) / 255;
const temp = (d) => d[0] - 40;

// PID 0x78 e 0x7C: il primo byte dice quali sensori sono presenti, poi 2 byte ciascuno.
function exhaustTemp(d, nth = 0) {
  let found = 0;
  for (let i = 0; i < 4; i++) {
    if (d[0] & (1 << i) && d.length >= 3 + i * 2 && found++ === nth) return word(d, 1 + i * 2) / 10 - 40;
  }
  return null;
}

// Valori grezzi del pedale sulla F20 116d: rilasciato circa 15%, a fondo circa 81%.
const PEDAL_REST = 37;
const PEDAL_FULL = 206;

// PID diesel estesi: il primo byte indica quali campi sono validi.
// Turbo e rail verificati al minimo sulla F20 116d; DPF ancora da verificare.
const boostActual = (d) => (d[0] & 0x02 ? word(d, 3) / 32 : null); // kPa assoluti
const railActual = (d) => (d[0] & 0x02 ? word(d, 3) / 10 : null); // bar
const dpfDelta = (d) => (d[0] & 0x01 ? ((word(d, 1) << 16) >> 16) / 100 : null); // kPa, con segno

// fast: letto a ogni giro. bytes: lunghezza minima della risposta.
export const PIDS = [
  { id: 'rpm', pid: 0x0c, label: 'Giri motore', unit: 'giri/min', fast: true, hero: true, bytes: 2, max: 5500, decode: (d) => word(d) / 4 },
  { id: 'speed', pid: 0x0d, label: 'Velocità', unit: 'km/h', fast: true, hero: true, bytes: 1, max: 220, decode: (d) => d[0] },
  { id: 'map', pid: 0x0b, label: 'Pressione aspirazione', unit: 'kPa', fast: true, bytes: 1, decode: (d) => d[0] },
  { id: 'boostAbs', pid: 0x70, label: 'Pressione turbo (assoluta)', unit: 'kPa', fast: true, bytes: 5, multi: true, decode: boostActual },
  { id: 'pedal', pid: 0x49, label: 'Acceleratore', unit: '%', fast: true, bytes: 1, decode: (d) => Math.min(100, (Math.max(0, d[0] - PEDAL_REST) * 100) / (PEDAL_FULL - PEDAL_REST)) },
  { id: 'load', pid: 0x04, label: 'Carico motore', unit: '%', fast: true, bytes: 1, decode: percent },
  { id: 'coolant', pid: 0x05, label: 'Liquido refrigerante', unit: '°C', bytes: 1, decode: temp },
  { id: 'oil', pid: 0x5c, label: 'Olio motore', unit: '°C', bytes: 1, decode: temp },
  { id: 'intake', pid: 0x0f, label: 'Aria aspirata', unit: '°C', bytes: 1, decode: temp },
  { id: 'ambient', pid: 0x46, label: 'Temperatura esterna', unit: '°C', bytes: 1, decode: temp },
  { id: 'maf', pid: 0x10, label: 'Flusso aria', unit: 'g/s', fast: true, bytes: 2, decimals: 1, decode: (d) => word(d) / 100 },
  { id: 'rail', pid: 0x23, label: 'Pressione rail', unit: 'bar', bytes: 2, decode: (d) => word(d) / 10 },
  { id: 'railExt', pid: 0x6d, label: 'Pressione rail', unit: 'bar', fast: true, bytes: 5, multi: true, decode: railActual },
  { id: 'dpfDelta', pid: 0x7a, label: 'DPF: salto di pressione', unit: 'kPa', decimals: 2, bytes: 3, multi: true, decode: dpfDelta },
  { id: 'regen', pid: 0x8b, label: 'Rigenerazione DPF (da verificare)', unit: '', text: ['No', 'In corso'], bytes: 2, multi: true, decode: (d) => (d[0] & 0x01 ? d[1] & 1 : null) },
  { id: 'egt', pid: 0x78, label: 'Gas di scarico 1', unit: '°C', bytes: 3, multi: true, decode: (d) => exhaustTemp(d) },
  { id: 'egt2', pid: 0x78, label: 'Gas di scarico 2', unit: '°C', bytes: 5, multi: true, decode: (d) => exhaustTemp(d, 1) },
  { id: 'dpf', pid: 0x7c, label: 'Temperatura DPF', unit: '°C', bytes: 3, multi: true, decode: (d) => exhaustTemp(d) },
  { id: 'cat', pid: 0x3c, label: 'Catalizzatore', unit: '°C', bytes: 2, decode: (d) => word(d) / 10 - 40 },
  { id: 'baro', pid: 0x33, label: 'Pressione atmosferica', unit: 'kPa', bytes: 1, decode: (d) => d[0] },
  { id: 'distance', pid: 0x31, label: 'Km da cancellazione errori', unit: 'km', bytes: 2, decode: word },
  { id: 'mil', pid: 0x01, label: 'Spia motore', unit: '', text: ['Spenta', 'Accesa'], bytes: 4, decode: (d) => d[0] >> 7 },
  { id: 'dtc', pid: 0x01, label: 'Errori memorizzati', unit: '', bytes: 4, decode: (d) => d[0] & 0x7f },
  // Sonda lambda a monte (banco 1, sensore 1): serve a stimare il consumo.
  { id: 'lambda', pid: 0x8c, label: 'Sonda lambda', unit: 'λ', fast: true, decimals: 2, bytes: 11, multi: true, decode: (d) => (d[0] & 0x10 ? word(d, 9) * 0.000122 : null) },
  { id: 'fuel', pid: 0x2f, label: 'Livello carburante', unit: '%', bytes: 1, decode: percent },
  { id: 'voltage', pid: 0x42, label: 'Tensione batteria', unit: 'V', bytes: 2, decimals: 1, decode: (d) => word(d) / 1000 },
];

// SOLA LETTURA. Sono ammessi soltanto questi comandi; tutto il resto viene rifiutato.
//  - AT...: impostazioni dell'adattatore e lettura della sua tensione, non arrivano all'auto
//  - 01xx: modo OBD-II "dati in tempo reale", che per definizione legge e basta
const ALLOWED = /^(ATZ|ATE0|ATL0|ATS0|ATH0|ATSP0|ATRV|01[0-9A-F]{2}1?)$/;

export function assertReadOnly(command) {
  if (!ALLOWED.test(command)) throw new Error(`Comando bloccato (non di sola lettura): ${command}`);
}

// Zero del sensore DPF: a motore fermo il salto di pressione reale è nullo,
// quindi ciò che si legge è l'errore del sensore. Si aspetta qualche secondo
// dopo lo spegnimento perché i gas si fermino (vale anche per lo start/stop).
export function dpfZero(initial = null, settle = 3000) {
  let zero = initial;
  let stoppedAt = null;
  return (raw, rpm, now) => {
    if (rpm !== 0) stoppedAt = null;
    else {
      stoppedAt ??= now;
      if (now - stoppedAt >= settle) zero = raw;
    }
    return { value: raw - (zero ?? 0), zero };
  };
}

// Riprova finché "attempt" riesce, fino a un numero massimo di tentativi.
export async function retry(attempt, { attempts, wait, cancelled = () => false }) {
  for (let i = 1; i <= attempts; i++) {
    await wait();
    if (cancelled()) return false;
    try {
      await attempt(i);
      return true;
    } catch (e) {
      if (i === attempts) throw e;
    }
  }
}

const ERRORS = /UNABLE TO CONNECT|BUS INIT|CAN ERROR|BUS ERROR|STOPPED|\?/;

// Trasforma il testo ricevuto in una lista di messaggi (array di byte),
// ricomponendo le risposte su più righe ("0:...", "1:...").
export function messages(raw) {
  const out = [];
  let multi = null;
  let expected = 0;
  const flush = () => {
    if (multi) out.push(multi.slice(0, expected || multi.length));
    multi = null;
    expected = 0;
  };
  const toBytes = (hex) => (hex.match(/../g) || []).map((h) => parseInt(h, 16));

  for (const line of raw.split(/[\r\n>]+/)) {
    const s = line.replace(/\s/g, '').toUpperCase();
    if (/^[0-9A-F]{3}$/.test(s)) {
      flush();
      expected = parseInt(s, 16);
    } else if (/^[0-9A-F]:[0-9A-F]+$/.test(s)) {
      if (s.startsWith('0:')) {
        if (multi) flush();
        multi = [];
      }
      if (multi) multi.push(...toBytes(s.slice(2)));
    } else if (/^([0-9A-F]{2})+$/.test(s)) {
      flush();
      out.push(toBytes(s));
    }
  }
  flush();
  return out;
}

export function dataFor(raw, pid) {
  return messages(raw)
    .filter((m) => m[0] === 0x41 && m[1] === pid)
    .map((m) => m.slice(2));
}

// Bitmap dei PID supportati restituita da 0100, 0120, ...
export function supportedFrom(base, data) {
  const found = [];
  for (let i = 0; i < 32; i++) {
    if (data[i >> 3] & (0x80 >> (i % 8))) found.push(base + i + 1);
  }
  return found;
}

const hex2 = (n) => n.toString(16).padStart(2, '0').toUpperCase();

export class Obd {
  // transport: { send(command, timeoutMs) -> Promise<string> }
  constructor(transport) {
    this.transport = transport;
    this.supported = new Set();
  }

  send(command, timeout = 3000) {
    return this.transport.send(command, timeout);
  }

  // Impostazioni dell'adattatore: da ripetere dopo ogni riconnessione.
  async configure() {
    await this.send('ATZ', 6000);
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']) await this.send(c);
  }

  async init() {
    await this.configure();

    this.supported = new Set();
    for (let base = 0; base <= 0xc0; base += 0x20) {
      // La prima richiesta può metterci di più: l'adattatore cerca il protocollo.
      const raw = await this.send('01' + hex2(base), base === 0 ? 15000 : 3000);
      const replies = dataFor(raw, base);
      if (!replies.length) {
        if (base === 0) {
          const why = raw.match(ERRORS)?.[0] ?? raw.trim();
          throw new Error(`La centralina non risponde (${why || 'nessun dato'}). Il quadro è acceso?`);
        }
        break;
      }
      for (const data of replies) supportedFrom(base, data).forEach((p) => this.supported.add(p));
      if (!this.supported.has(base + 0x20)) break;
    }
    return PIDS.filter((p) => this.supported.has(p.pid));
  }

  async read(def) {
    return (await this.readGroup([def]))[0];
  }

  // Più riquadri possono usare lo stesso PID: una sola richiesta per tutti.
  async readGroup(defs) {
    const [def] = defs;
    // Il suffisso "1" fa rispondere l'adattatore appena arriva la prima risposta.
    const raw = await this.send('01' + hex2(def.pid) + (def.multi ? '' : '1'));
    const replies = dataFor(raw, def.pid);
    return defs.map((each) => {
      const data = replies.find((d) => d.length >= each.bytes);
      return data ? each.decode(data) : null;
    });
  }

  async voltage() {
    const match = (await this.send('ATRV')).match(/(\d+(\.\d+)?)V/i);
    return match ? Number(match[1]) : null;
  }
}

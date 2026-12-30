// Collegamento Bluetooth Low Energy (Web Bluetooth: in iPhone serve Bluefy).

import { assertReadOnly } from './obd.js';

// I diversi adattatori e firmware usano servizi diversi: li dichiariamo tutti.
const SERVICES = [
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
];

export class BleTransport {
  constructor({ log, onDisconnect }) {
    this.log = log;
    this.onDisconnect = onDisconnect;
    this.buffer = '';
    this.pending = null;
  }

  async connect() {
    if (!navigator.bluetooth) {
      throw new Error('Questo browser non supporta il Bluetooth. Su iPhone apri la pagina con Bluefy.');
    }
    const available = await navigator.bluetooth.getAvailability?.().catch(() => '?');
    this.log(`Bluetooth disponibile: ${available ?? '?'}`);
    this.log('Apro l\'elenco dei dispositivi…');
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: SERVICES,
    });
    this.log(`Dispositivo: ${this.device.name ?? 'senza nome'}`);
    this.device.addEventListener('gattserverdisconnected', () => this.handleDrop());
    await this.open();
  }

  handleDrop() {
    this.fail(new Error('Adattatore scollegato'));
    // Se la chiusura l'abbiamo chiesta noi non è un collegamento perso.
    if (this.closed || this.lost) return;
    this.lost = true;
    this.onDisconnect();
  }

  // Apre il collegamento col dispositivo già scelto: serve anche per riconnettersi,
  // senza dover riaprire l'elenco.
  async open() {
    this.closed = false;
    this.log('Connessione…');
    const server = await this.device.gatt.connect();
    this.log('Connesso, cerco i servizi…');
    const { notify, write } = await this.findCharacteristics(server);
    this.writer = write;
    this.listener ??= (e) => this.receive(e.target.value);
    notify.addEventListener('characteristicvaluechanged', this.listener);
    await notify.startNotifications();
    this.lost = false;
  }

  // Cerca un servizio che abbia sia una caratteristica in ricezione sia una in scrittura.
  async findCharacteristics(server) {
    for (const service of await server.getPrimaryServices()) {
      const chars = await service.getCharacteristics();
      const notify = chars.find((c) => c.properties.notify || c.properties.indicate);
      const write = chars.find((c) => c.properties.writeWithoutResponse || c.properties.write);
      this.log(`Servizio ${service.uuid}: ${chars.map((c) => c.uuid.slice(0, 8)).join(', ')}`);
      if (notify && write) return { notify, write };
    }
    throw new Error('Nessun canale di comunicazione trovato su questo dispositivo');
  }

  receive(value) {
    this.buffer += new TextDecoder().decode(value);
    // Il carattere ">" indica che l'adattatore ha finito di rispondere.
    if (this.pending && this.buffer.includes('>')) {
      const { resolve, timer } = this.pending;
      clearTimeout(timer);
      this.pending = null;
      resolve(this.buffer.replace(/>/g, ''));
    }
  }

  fail(error) {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.reject(error);
    this.pending = null;
  }

  async send(command, timeout) {
    // Unico punto in cui si scrive sul Bluetooth: il controllo va fatto qui.
    assertReadOnly(command);
    this.buffer = '';
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`Nessuna risposta a ${command}`)), timeout);
      this.pending = { resolve, reject, timer };
    });
    const bytes = new TextEncoder().encode(command + '\r');
    const write = this.writer.properties.writeWithoutResponse
      ? this.writer.writeValueWithoutResponse(bytes)
      : this.writer.writeValue(bytes);
    write.catch((e) => this.fail(e));
    return reply;
  }

  disconnect() {
    this.closed = true;
    this.fail(new Error('Collegamento chiuso'));
    this.device?.gatt?.disconnect();
  }
}

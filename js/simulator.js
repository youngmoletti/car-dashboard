// Finto adattatore per provare la dashboard senza auto. I valori sono inventati.

const SUPPORTED = [0x01, 0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x0f, 0x10, 0x20, 0x23, 0x33, 0x40, 0x42, 0x46, 0x49, 0x60, 0x6d, 0x70, 0x78, 0x7a, 0x80, 0x8b, 0x8c];

const hex = (n, bytes = 1) =>
  Math.round(Math.max(0, Math.min(n, 256 ** bytes - 1))).toString(16).padStart(bytes * 2, '0').toUpperCase();

function bitmap(base) {
  let bits = 0;
  for (const pid of SUPPORTED) {
    if (pid > base && pid <= base + 32) bits += 2 ** (32 - (pid - base));
  }
  return hex(bits, 4);
}

export class Simulator {
  start = Date.now();

  async send(command) {
    await new Promise((r) => setTimeout(r, 25));
    if (command === 'ATRV') return '14.2V';
    if (command.startsWith('AT')) return 'OK';

    const pid = parseInt(command.slice(2, 4), 16);
    if (pid % 0x20 === 0) return `41${hex(pid)}${bitmap(pid)}`;

    const t = (Date.now() - this.start) / 1000;
    const pedal = Math.max(0, Math.sin(t / 4)) * 0.7;
    const speed = 55 + 45 * Math.sin(t / 11);
    const rpm = 900 + speed * 14 + pedal * 1200;
    const coolant = Math.min(89, 45 + t);
    const values = {
      0x01: '00076100',
      0x8c: '30' + '00'.repeat(8) + hex((4.5 - pedal * 4) / 0.000122, 2) + '1FD8' + '00000000',
      0x04: hex((0.15 + pedal) * 255),
      0x05: hex(coolant + 40),
      0x0b: hex(100 + pedal * 130),
      0x0c: hex(rpm * 4, 2),
      0x0d: hex(speed),
      0x0f: hex(28 + pedal * 8 + 40),
      0x10: hex((12 + pedal * 70) * 100, 2),
      0x23: hex((300 + pedal * 1300) * 10, 2),
      0x33: hex(101),
      0x42: hex((14.2 + Math.sin(t / 3) * 0.2) * 1000, 2),
      0x46: hex(8 + 40),
      0x49: hex((0.15 + pedal) * 255),
      0x6d: '03' + hex(3000 + pedal * 13000, 2) + hex(3000 + pedal * 13000, 2),
      0x70: '03' + hex((101 + pedal * 130) * 32, 2) + hex((101 + pedal * 130) * 32, 2),
      0x7a: '01' + hex((0.5 + pedal * 6) * 100, 2),
      0x8b: '0100',
      0x78: '03' + hex((220 + pedal * 300 + 40) * 10, 2) + hex((180 + pedal * 200 + 40) * 10, 2),
    };
    if (!(pid in values)) return 'NO DATA';
    return `41${hex(pid)}${values[pid]}`;
  }

  disconnect() {}
}

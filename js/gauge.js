// Quadranti tondi a lancetta, in stile cruscotto.
import { BANDS } from './bands.js';

const GAUGES = {
  rpm: { max: 6000, major: 1000, minor: 500, red: 4500, label: (v) => v / 1000, caption: 'x1000' },
  speed: { max: 240, major: 40, minor: 20, label: (v) => v, caption: '' },
};
const START = 135; // gradi: in basso a sinistra
const SWEEP = 270;

const polar = (deg, r) => [100 + r * Math.cos((deg * Math.PI) / 180), 100 + r * Math.sin((deg * Math.PI) / 180)].map((n) => n.toFixed(1));
const arc = (from, to, r) => `M ${polar(from, r)} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${polar(to, r)}`;

export const hasGauge = (id) => id in GAUGES;

export function gaugeAngle(id, value) {
  return START + (Math.min(Math.max(value, 0), GAUGES[id].max) / GAUGES[id].max) * SWEEP;
}

export function gaugeSvg(id) {
  const g = GAUGES[id];
  let marks = '';
  for (let v = 0; v <= g.max; v += g.minor) {
    const deg = gaugeAngle(id, v);
    const major = v % g.major === 0;
    const red = g.red !== undefined && v >= g.red;
    const [x1, y1] = polar(deg, major ? 78 : 84);
    const [x2, y2] = polar(deg, 90);
    marks += `<line class="mark${red ? ' red' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
    if (major) {
      const [x, y] = polar(deg, 64);
      marks += `<text class="number" x="${x}" y="${y}">${g.label(v)}</text>`;
    }
  }
  const redZone = g.red === undefined ? '' : `<path class="redzone" d="${arc(gaugeAngle(id, g.red), START + SWEEP, 94)}"/>`;
  const b = BANDS[id];
  const bandArc = b ? `<path class="bandarc" d="${arc(gaugeAngle(id, b.min), gaugeAngle(id, b.max), 94)}"/>` : '';
  return `<svg class="gauge" viewBox="0 0 200 170" aria-hidden="true">
    <path class="rim" d="${arc(START, START + SWEEP, 94)}"/>${redZone}${bandArc}${marks}
    <text class="caption" x="100" y="74">${g.caption}</text>
    <line class="needle" x1="124" y1="100" x2="186" y2="100" style="transform: rotate(${START}deg)"/>
  </svg>`;
}

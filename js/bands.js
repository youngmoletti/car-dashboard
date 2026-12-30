// Fasce di riferimento, indicative: non sono soglie ufficiali BMW.
// Solo dove ha senso: pressioni di turbo, rail e DPF dipendono troppo dal carico.
export const BANDS = {
  coolant: { min: 80, max: 100, text: 'Verde: in temperatura, 80–100 °C' },
  rpm: { min: 1500, max: 2500, text: 'Verde: marcia fluida, 1500–2500' },
  voltage: { min: 12.4, max: 15, text: 'Verde: normale, 12,4–15 V' },
};

export const inBand = (id, v) => id in BANDS && v >= BANDS[id].min && v <= BANDS[id].max;

// Quota (0–1) dei valori dentro la fascia.
export const share = (id, values) => (values.length ? values.filter((v) => inBand(id, v)).length / values.length : 0);

// Scala verticale che comprende sempre la fascia.
export function range(id, values) {
  const all = id in BANDS ? [...values, BANDS[id].min, BANDS[id].max] : values;
  return [all.reduce((a, b) => Math.min(a, b)), all.reduce((a, b) => Math.max(a, b))];
}

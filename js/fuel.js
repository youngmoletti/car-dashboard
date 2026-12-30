// Consumo STIMATO: la centralina non lo dà, si ricava da aria aspirata e sonda lambda.

const AFR = 14.5; // kg d'aria per kg di gasolio in combustione stechiometrica
const DENSITY = 835; // g/l
const SATURATED = 7.9; // oltre, la sonda è a fondo scala e il valore non dice nulla

// Litri all'ora, oppure null se non si può stimare.
export function fuelRate(maf, lambda, load) {
  if (load === 0) return 0; // in rilascio l'iniezione è chiusa
  if (maf === undefined || !(lambda > 0.5 && lambda < SATURATED)) return null;
  return ((maf / (lambda * AFR)) * 3600) / DENSITY;
}

// Somma litri e chilometri fra letture vicine; i buchi (>5 s) non contano.
export function createAverage() {
  let last = null;
  let liters = 0;
  let km = 0;
  return (rate, speed, now) => {
    if (rate === null || speed === undefined) last = null;
    else {
      if (last !== null && now - last <= 5000) {
        liters += (rate * (now - last)) / 3600000;
        km += (speed * (now - last)) / 3600000;
      }
      last = now;
    }
    return { liters, km, per100: km >= 0.5 ? (liters / km) * 100 : null };
  };
}

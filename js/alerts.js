// Avvisi da mostrare in cima alla pagina, senza doverli cercare fra i riquadri.

export const COOLANT_WARNING = 105; // °C
export const COOLANT_CRITICAL = 112;
const COOLANT_MARGIN = 2; // per non far lampeggiare l'avviso attorno alla soglia
export const CHARGE_MIN = 12.4; // V, a motore acceso
export const CHARGE_DELAY = 20; // s: l'alternatore delle BMW può scendere per brevi momenti
const RUNNING = 400; // giri/min

// Riceve i valori aggiornati (quelli mancanti non cambiano lo stato) e restituisce gli avvisi attivi.
export function createMonitor() {
  let coolant = null; // null, 'warning' o 'critical'
  let lowSince = null;
  let charging = true;
  return ({ coolant: temp, voltage, rpm }, now) => {
    if (temp !== undefined) {
      if (temp >= COOLANT_CRITICAL || (coolant === 'critical' && temp >= COOLANT_CRITICAL - COOLANT_MARGIN)) coolant = 'critical';
      else if (temp >= COOLANT_WARNING || (coolant && temp >= COOLANT_WARNING - COOLANT_MARGIN)) coolant = 'warning';
      else coolant = null;
    }
    if (rpm < RUNNING || voltage >= CHARGE_MIN) {
      lowSince = null;
      charging = true;
    } else if (rpm >= RUNNING && voltage < CHARGE_MIN) {
      lowSince ??= now;
      if (now - lowSince >= CHARGE_DELAY * 1000) charging = false;
    } else {
      lowSince = null; // lettura mancante: il conteggio riparte
    }

    const alerts = [];
    if (coolant === 'critical') alerts.push({ kind: 'critical', text: '⚠ Motore troppo caldo: fermati appena è sicuro e spegnilo.' });
    if (coolant === 'warning') alerts.push({ kind: 'warning', text: '⚠ Temperatura motore alta: tienila d’occhio.' });
    if (!charging) alerts.push({ kind: 'critical', text: '⚠ La batteria non si ricarica: controlla alternatore e cinghia.' });
    return alerts;
  };
}

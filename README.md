# Car Dashboard

Dashboard live per BMW F20 116d (2015) con adattatore vLinker BM+ (Bluetooth LE).
Web app senza dipendenze né compilazione.

## Regola: sola lettura, sempre
L'app non deve mai scrivere sulle centraline. `assertReadOnly` in `js/obd.js` lascia passare
solo il modo OBD-II 01 (dati in tempo reale) e pochi comandi di configurazione dell'adattatore.
Ogni trasmissione Bluetooth passa da quel controllo.

## Registrazione
**● Registra** salva un campione al secondo (ultimi 5 viaggi, solo sul telefono) con grafici ed export CSV.
Bluefy deve restare in primo piano con lo schermo acceso.

**Avvisi in cima alla pagina:** refrigerante da 105 °C (critico da 112) e batteria sotto 12,4 V per 20 secondi a motore acceso.

**Rigenerazioni DPF:** storico (ultime 50) con esito e km dalla precedente completata, anche senza registrare. "Completata" solo se la dashboard vede il segnale spento per un minuto a motore acceso; altrimenti "Fine non vista".

**Consumo:** è una stima da aria aspirata, sonda lambda e carico (zero in rilascio); non affidabile durante le rigenerazioni. **Spia motore e numero di errori** vengono letti; i codici no.

## Sul PC
    python3 -m http.server 8000
Poi apri http://localhost:8000/?demo

Test: `gjs -m tests/test.js`

## Sull'iPhone
1. Pubblica la cartella su un sito HTTPS (es. GitHub Pages).
2. Installa **Bluefy** dall'App Store e apri l'indirizzo.
3. Inserisci l'adattatore nella presa OBD, accendi il quadro, premi **Collega**.
4. Se qualcosa non va: apri **Diagnostica** e copia il registro.

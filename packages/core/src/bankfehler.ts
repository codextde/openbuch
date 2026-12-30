/*
 * Hilfe zu Fehlern beim Abruf vom Konto: Ursache und nächster Schritt zu den Rückmeldungscodes der FinTS-Banken (Liste „FinTS
 * Rückmeldungscodes“ der DK, Stand 03.02.2026) und zu den Fehlern von Enable Banking. Gelesen wird aus der gespeicherten
 * Meldung: Die Codes stehen darin in Klammern, die von Enable Banking als Wort in Großbuchstaben.
 */

export interface BankfehlerHilfe {
  ursache: string;
  schritt: string;
}

interface Fall extends BankfehlerHilfe {
  codes?: readonly number[];
  worte?: RegExp;
}

/** Der erste passende Fall gilt; „gesperrt“ steht vor „falsch“, weil Banken beides mit demselben Code melden */
const FAELLE: readonly Fall[] = [
  {
    codes: [3931, 3938, 9930, 9931],
    worte: /\bgesperrt\b/i,
    ursache: "Die Bank hat den Zugang gesperrt, meist nach mehreren falschen PINs.",
    schritt: "Entsperre ihn im Online-Banking oder beim Kundenservice der Bank. Trage danach hier unter „Zugang ändern“ die gültige PIN ein.",
  },
  {
    codes: [9340, 9910, 9942],
    ursache: "Anmeldename oder PIN stimmt nicht, etwa nach einem PIN-Wechsel.",
    schritt:
      "Prüfe beide im Online-Banking und trage sie unter „Zugang ändern“ ein. Probiere nicht mehrmals: Nach wenigen falschen PINs sperrt die Bank den Zugang.",
  },
  {
    codes: [9955, 9956, 9957, 9991],
    worte: /TAN-?(Medium|Verfahren|Generator)/i,
    ursache: "TAN-Verfahren oder TAN-Medium gelten nicht mehr, etwa nach einem neuen Handy oder einer neuen Karte.",
    schritt: "Richte das Verfahren im Online-Banking ein und wähle es über „Zugang ändern“ neu.",
  },
  {
    codes: [9941, 9943, 9951],
    ursache: "Die TAN war falsch, schon benutzt oder zu alt.",
    schritt: "Beginne den Abruf noch einmal und nimm die neue TAN.",
  },
  {
    codes: [3905, 9370],
    ursache: "Dein Zugang ist bei der Bank für dieses Konto oder diesen Auftrag nicht freigegeben.",
    schritt: "Lass dich bei der Bank dafür bevollmächtigen oder nimm einen Zugang, der es darf.",
  },
  {
    worte: /CONSENT_TIME_OUT_EXPIRED|(EXPIRED|CLOSED|REVOKED)_SESSION|Zustimmung (ist )?(abgelaufen|gilt nicht mehr)/,
    ursache: "Deine Zustimmung bei der Bank ist abgelaufen oder widerrufen.",
    schritt: "Wähle „Neu anmelden“ und bestätige sie bei der Bank. Umsätze seit dem letzten Abruf holt OpenBuch danach nach.",
  },
  {
    worte: /PERIOD_INVALID|WRONG_TRANSACTIONS_PERIOD|Mindestzeitraum|Zeitraum/,
    ursache: "Die Bank gibt Umsätze aus einem so weit zurückliegenden Zeitraum nicht heraus.",
    schritt: "Importiere die älteren Umsätze als Datei aus dem Online-Banking; der Abruf schließt daran an.",
  },
  {
    worte: /ASPSP_RATE_LIMIT_EXCEEDED|RATE_LIMIT/,
    ursache: "Die Bank erlaubt nur wenige Abrufe am Tag ohne dich, meist vier.",
    schritt: "Warte bis morgen; der tägliche Abruf holt alles nach.",
  },
  {
    codes: [9390],
    ursache: "Die Bank hält den Auftrag für doppelt eingereicht.",
    schritt: "Sieh im Online-Banking nach, ob er schon ausgeführt ist, bevor du ihn noch einmal sendest.",
  },
  {
    codes: [3010, 9010, 9800],
    worte: /nicht erreichbar|HTTP 5\d\d|ASPSP_ERROR|fetch failed/i,
    ursache: "Die Bank kann den Auftrag gerade nicht verarbeiten, oft wegen Wartung in der Nacht oder am Wochenende.",
    schritt: "Versuche es in ein paar Stunden noch einmal. Bleibt der Fehler einen Tag, prüfe, ob das Online-Banking selbst geht.",
  },
];

export const bankfehlerCodes = (meldung: string): number[] => [...meldung.matchAll(/\((\d{4})\)/g)].map((m) => Number(m[1]));

/** Ursache und nächster Schritt zu einer Meldung der Bank; null, wenn die Meldung nichts Bekanntes nennt oder sich selbst erklärt */
export function bankfehlerHilfe(meldung: string): BankfehlerHilfe | null {
  const codes = bankfehlerCodes(meldung);
  // Zur unbekannten Registrierungsnummer steht die Erklärung schon in der Meldung (fints-vorgang.ts)
  if (codes.includes(9078) || codes.includes(9952)) return null;
  const fall = FAELLE.find((f) => f.codes?.some((c) => codes.includes(c)) || f.worte?.test(meldung));
  return fall ? { ursache: fall.ursache, schritt: fall.schritt } : null;
}

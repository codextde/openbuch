/*
 * Grenzen für das, was ein Shop je Bestellung und je Seite schickt. Mehrere Firmen teilen sich einen Prozess: Ein gehackter Shop, der
 * Unmengen liefert, hielte sonst auch die anderen auf. Wie groß eine Antwort sein darf und wie lange ein Abruf dauert, steht in http.ts.
 */

/** So viele Zeilen darf jeder Teil einer Bestellung haben: Artikel, Rabatte, Steuern, Rückzahlungen */
export const MAX_ZEILEN = 1_000;

/** Eine solche Bestellung hält den Abgleich nicht auf, sie steht unter „Zu klären“ */
export const ZU_VIELE_ZEILEN = `Die Bestellung hat mehr als ${MAX_ZEILEN.toLocaleString("de-DE")} Zeilen, so große übernimmt OpenBuch nicht. Schreib die Rechnung von Hand und übergeh die Bestellung hier.`;

export const zuLang = (...listen: readonly (readonly unknown[])[]): boolean => listen.some((liste) => liste.length > MAX_ZEILEN);

/** Länger ist kein Name und keine Anschrift */
const MAX_TEXT = 500;

/** Kürzt auf eine eigene Kopie: Ein Teilstück hielte in JavaScript den ganzen langen Text im Speicher */
export const gekuerzt = (wert: string | null | undefined): string => {
  if (!wert) return "";
  return (wert.length > MAX_TEXT ? (JSON.parse(JSON.stringify(wert.slice(0, MAX_TEXT))) as string) : wert).trim();
};

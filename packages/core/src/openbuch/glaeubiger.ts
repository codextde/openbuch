const KENNUNG = /^([A-Z]{2}\d{2})[A-Z0-9]{3}([A-Z0-9]{1,28})$/;
const DEUTSCHE_IM_TEXT = /\bDE\d{2}[A-Z0-9]{3}0\d{10}\b/;

/**
 * Gläubiger-ID einer Lastschrift, damit sich zwei Einzüge desselben Lieferanten vergleichen lassen: aus dem Feld der Bank, sonst eine
 * deutsche aus dem Verwendungszweck. Die drei Zeichen nach der Prüfziffer wählt er je Geschäftsbereich frei, sie werden zu ZZZ
 * (Deutsche Bundesbank, Gläubiger-Identifikationsnummer).
 */
export function glaeubigerKennung(feld: string | undefined, zweck: string): string | null {
  const teile = KENNUNG.exec((feld ?? "").replace(/\s/g, "").toUpperCase()) ?? KENNUNG.exec(DEUTSCHE_IM_TEXT.exec(zweck.toUpperCase())?.[0] ?? "");
  return teile && `${teile[1]}ZZZ${teile[2]}`;
}

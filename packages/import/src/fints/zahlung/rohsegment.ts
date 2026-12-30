/*
 * Segmente, die lib-fints nicht kennt (Zahlungsaufträge, Namensabgleich), schreibt und liest OpenBuch selbst. Trennzeichen nach
 * FinTS 3.0 Formals, Kap. H: + zwischen Datenelementen, : in Gruppen, ' am Segmentende, ? maskiert, @Länge@ vor Binärdaten.
 */

/** Ein Auftragssegment: `text` ist alles hinter dem Segmentkopf, schon maskiert */
export interface Rohsegment {
  id: string;
  version: number;
  text: string;
}

/**
 * Eine Nachricht geht als ISO 8859-1 hinaus, ein Zeichen je Byte. Von einem anderen Zeichen bliebe nur das untere Byte, aus „ħ“
 * würde so das Trennzeichen ' und der Rest des Textes ein eigenes Segment.
 */
function latin1(text: string): string {
  if (/[\u0100-\uffff]/.test(text)) throw new Error("Ein Zeichen lässt sich in einer FinTS-Nachricht nicht darstellen");
  return text;
}

export const maskieren = (text: string): string => latin1(text).replace(/[?+:'@]/g, (c) => `?${c}`);

/** Binärdaten mit vorangestellter Länge, ein Zeichen je Byte, wie sie aus einer Antwort der Bank kommen */
export const binaer = (bytes: string): string => `@${latin1(bytes).length}@${bytes}`;
/** Text als Binärdaten in UTF-8 */
export const binaerText = (text: string): string => binaer(Buffer.from(text, "utf8").toString("latin1"));

/** Teilt an einem Trennzeichen, das nicht maskiert ist und nicht in Binärdaten steht */
export function zerlegen(text: string, trenner: "+" | ":" | "'"): string[] {
  const teile: string[] = [];
  // let: Beginn des laufenden Teils
  let anfang = 0;
  // let: Lesezeiger durch den Text
  let i = 0;
  while (i < text.length) {
    const zeichen = text[i];
    const laenge = zeichen === "@" ? /^@(\d+)@/.exec(text.slice(i, i + 12)) : null;
    if (laenge) i += laenge[0].length + Number(laenge[1]);
    else if (zeichen === "?") i += 2;
    else {
      if (zeichen === trenner) {
        teile.push(text.slice(anfang, i));
        anfang = i + 1;
      }
      i++;
    }
  }
  return [...teile, text.slice(anfang)];
}

/** Inhalt eines Feldes: Binärdaten ohne Längenangabe, sonst ohne Maskierung; undefined, wenn es fehlt oder leer ist */
export function feldwert(feld: string | undefined): string | undefined {
  if (!feld) return undefined;
  const laenge = /^@(\d+)@/.exec(feld);
  return laenge ? feld.slice(laenge[0].length, laenge[0].length + Number(laenge[1])) : feld.replace(/\?(.)/gs, "$1");
}

/** Binärdaten als Text; die Banken schicken XML in UTF-8 */
export const alsUtf8 = (latin1: string): string => Buffer.from(latin1, "latin1").toString("utf8");

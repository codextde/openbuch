/*
 * Format der Digitalen LohnSchnittstelle (BZSt): Feldlisten und CSV. Leere Datumsfelder heißen „00.00.0000“, alle anderen bleiben leer
 * (Fragen und Antworten 2027.1, Fahrtenbuch Nr. 7 und Lohn Nr. 9).
 */

/** t Text, d Datum, z Zeit und bei Zahlen die Nachkommastellen */
export type DlsFeldTyp = "t" | "d" | "z" | "0" | "1" | "2" | "3";
export type DlsWerte = Record<string, string | number | null | undefined>;
export interface DlsFeld {
  name: string;
  typ: DlsFeldTyp;
}

/** Feldliste aus „Name:Typ“ */
export const dlsFeldliste = (text: string): DlsFeld[] =>
  text
    .trim()
    .split(/\s+/)
    .map((feld) => {
      const ende = feld.lastIndexOf(":");
      return { name: feld.slice(0, ende), typ: feld.slice(ende + 1) as DlsFeldTyp };
    });

const deutschesDatum = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Text nach RFC 4180 mit Semikolon und Formelschutz wie `toCsv`; Zeilenumbrüche werden Leerzeichen, weil jede Zeile ein Datensatz ist */
const text = (wert: string) => {
  const flach = wert.replace(/[\r\n\t]+/g, " ").replace(/^(?=[=+\-@])/, "'");
  return /[;"]/.test(flach) ? `"${flach.replaceAll('"', '""')}"` : flach;
};

function feldText(typ: DlsFeldTyp, wert: DlsWerte[string]): string {
  if (typ === "d") return wert ? deutschesDatum(String(wert)) : "00.00.0000";
  if (wert === null || wert === undefined) return "";
  if (typ === "t" || typ === "z" || typeof wert === "string") return text(String(wert));
  return wert.toFixed(Number(typ)).replace(".", ",");
}

export function dlsCsv(felder: readonly DlsFeld[], zeilen: readonly DlsWerte[]): string {
  const inhalt = zeilen.map((werte) => felder.map(({ name, typ }) => feldText(typ, werte[name])).join(";"));
  return `${[felder.map((f) => f.name).join(";"), ...inhalt].join("\r\n")}\r\n`;
}

/*
 * Wer einen Firmenwagen fährt, je Zeitraum: Die Datei für die Lohnsteuer-Prüfung (dls-fahrtenbuch.ts) führt jede Fahrt bei ihrem Fahrer, und
 * ein Wechsel darf die Fahrten früherer Jahre nicht umschreiben. Je Tag gibt es einen Fahrer.
 */

export interface Fahrerzeitraum {
  fahrerId: string;
  /** JJJJ-MM-TT; leer nur in der Eingabe */
  von: string;
  /** Letzter Tag, null ohne Ende */
  bis: string | null;
}

export type FahrerFeld = `${number}.${keyof Fahrerzeitraum}`;

const reichtBis = (z: Fahrerzeitraum) => z.bis ?? "9999-12-31";

export const fahrerAm = <T extends Fahrerzeitraum>(fahrer: readonly T[], tag: string): T | null =>
  fahrer.find((z) => z.von <= tag && tag <= reichtBis(z)) ?? null;

/** Fehler je Zeile und Feld (`0.von`), null wo alles stimmt; Formular und Server prüfen damit dasselbe */
export function fahrerzeitraumFehler(zeilen: readonly Fahrerzeitraum[]): Record<FahrerFeld, string | null> {
  const belegt = (z: Fahrerzeitraum, i: number) => zeilen.slice(0, i).some((a) => a.von !== "" && a.von <= reichtBis(z) && z.von <= reichtBis(a));
  return Object.fromEntries(
    zeilen.flatMap((z, i) => [
      [`${i}.fahrerId`, z.fahrerId ? null : "Wähl, wer den Wagen fährt."],
      [`${i}.von`, z.von === "" ? "Trag ein, ab wann." : belegt(z, i) ? "In diesem Zeitraum fährt schon jemand. Je Tag gibt es einen Fahrer." : null],
      [`${i}.bis`, z.bis !== null && z.von !== "" && z.bis < z.von ? "Das Ende liegt vor dem Beginn." : null],
    ]),
  );
}

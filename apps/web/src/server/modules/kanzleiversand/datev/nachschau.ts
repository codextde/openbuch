import { listeAuftraege, zugangVon } from "./api.ts";
import { aendere, auftragsende, spaeter } from "./ausgang.ts";
import type { Uebertragung } from "./belege.ts";

/*
 * Nach einer Übertragung ohne klaren Ausgang sieht OpenBuch einige Tage weiter in DATEVs Liste nach (`nachsehen_bis`), auch wenn ein
 * Mensch schon entschieden hat oder der Monat ein zweites Mal hinausging. So wird aus „von dir bestätigt“ ein Beweis, aus „fehlt“ ein
 * Fund, und aus zwei Stapeln eine Warnung. Gesendet wird dabei nie.
 */

const STUNDE = 60 * 60_000;

/** Am ersten Tag stündlich, danach alle sechs Stunden; einen Auftrag, den DATEV noch verarbeitet, bald wieder */
const abstand = ({ fertigAm }: Uebertragung) => (Date.now() - (fertigAm?.getTime() ?? 0) < 24 * STUNDE ? STUNDE : 6 * STUNDE);

/** Sucht den Stapel und hält fest, was DATEV dazu sagt. Liefert, was der Mensch wissen soll, der gerade fragt */
export async function siehNach(zeile: Uebertragung): Promise<string> {
  const liste = await listeAuftraege(await zugangVon(zeile.umgebung), zeile.mandant);
  const auftrag = liste.ok ? liste.daten.auftraege.find((a) => a.referenz === zeile.id) : undefined;
  if (auftrag && auftrag.stand !== "laeuft") {
    await auftragsende(zeile, auftrag);
    return "DATEV kennt den Stapel. Was es dazu sagt, steht jetzt hier.";
  }
  await aendere(zeile, spaeter(auftrag ? STUNDE / 4 : abstand(zeile)));
  if (!liste.ok) return `DATEV lässt sich gerade nicht fragen: ${liste.fehler.text}`;
  return auftrag ? "DATEV hat den Stapel und verarbeitet ihn noch." : "DATEV nennt zu diesem Stapel weiter keinen Auftrag.";
}

import type { BankAnswer, Message, Segment } from "lib-fints";
import { feldwert, zerlegen } from "./rohsegment.ts";

/*
 * Was die Antwort der Bank über den Auftrag sagt, nach der Liste „FinTS Rückmeldungscodes“ der DK (Stand 03.02.2026). Im
 * Zweifel „unklar“: Ein Auftrag, der doch lief, darf nicht als abgelehnt gelten, sonst schickte jemand ihn noch einmal.
 */

export type Urteil = "tan" | "abgleich" | "angenommen" | "abgelehnt" | "unklar";

/** Sagen neben dem eigentlichen Grund nichts: 9050 teilweise fehlerhaft, 9800 Dialog abgebrochen */
const ALLGEMEIN = new Set([9050, 9800]);
/** 0010 entgegengenommen, 0020 ausgeführt, 0021 geändert und freigegeben */
const ANGENOMMEN = new Set([10, 20, 21]);
/** 0030 Freigabe nötig, 3955 über einen anderen Kanal, 3956 noch ausstehend, 3957 auf Push warten */
const FREIGABE = [30, 3955, 3956, 3957];
/** 9010 nicht möglich, 9210 Auftragsreferenz unbekannt oder schon ausgeführt */
const VERLOREN = new Set([9010, 9210]);

type MitAntworten = Segment & { answers: BankAnswer[] };

/** Status einer Echtzeitüberweisung in HIIPZ: 6 fehlgeschlagen, 8 und 9 von einer der Banken abgelehnt */
function echtzeitGescheitert(antwort: Message): boolean {
  const roh = antwort.findAllUnknownSegments("HIIPZ")[0]?.rawData;
  return roh !== undefined && ["6", "8", "9"].includes(feldwert(zerlegen(roh, "+")[2]) ?? "");
}

/**
 * Urteil zu einem eingereichten Auftrag. `abgleichSegment`: Nummer des Prüfauftrags daneben, dessen „ausgeführt“ nichts über den
 * Zahlungsauftrag sagt. `status`: Antwort auf die Frage, ob in der App freigegeben wurde. Kennt die Bank den Auftrag dabei nicht
 * mehr, kann er schon ausgeführt sein.
 */
export function urteilen(antwort: Message, { abgleichSegment, status = false }: { abgleichSegment?: number; status?: boolean } = {}): Urteil {
  const codes = antwort.getBankAnswers().map((a) => a.code);
  const fehler = codes.filter((c) => c >= 9000);
  if (fehler.length > 0) {
    const genau = fehler.filter((c) => !ALLGEMEIN.has(c));
    const zumAuftrag = antwort.findAllSegments<MitAntworten>("HIRMS").filter((s) => abgleichSegment === undefined || s.header.refSegNr !== abgleichSegment);
    const widerspruch = zumAuftrag.some((s) => s.answers.some((a) => ANGENOMMEN.has(a.code)));
    // 9000 „Status indifferent“: Die Bank weiß selbst nicht, ob sie den Auftrag verarbeitet hat
    if (genau.length === 0 || genau.includes(9000) || widerspruch || (status && genau.every((c) => VERLOREN.has(c)))) return "unklar";
    return "abgelehnt";
  }
  if (codes.includes(3945)) return "abgleich";
  // Ohne HITAN fehlt, worauf sich die Freigabe bezieht: Der Auftrag liegt bei der Bank und wartet, angenommen ist er nicht
  if (FREIGABE.some((c) => codes.includes(c))) return antwort.findSegment("HITAN") ? "tan" : "unklar";
  // 3001 „Auftrag fehlgeschlagen“ kommt bei Echtzeitüberweisungen als Warnung
  if (codes.includes(3001) || echtzeitGescheitert(antwort)) return "abgelehnt";
  return codes.some((c) => ANGENOMMEN.has(c)) ? "angenommen" : "unklar";
}

/** Auftragsnummer der Bank: aus der Bestätigung (HICSE, HICME, HICDE, HIIPZ, HIIPM), sonst die Referenz aus Code 3070 */
export function auftragsnummer(antwort: Message): string | null {
  for (const id of ["HICSE", "HICME", "HICDE", "HIIPZ", "HIIPM"]) {
    const roh = antwort.findAllUnknownSegments(id)[0]?.rawData;
    const nummer = roh === undefined ? undefined : feldwert(zerlegen(roh, "+")[0]);
    if (nummer) return nummer;
  }
  return antwort.getBankAnswers().find((a) => a.code === 3070)?.params?.[0] ?? null;
}

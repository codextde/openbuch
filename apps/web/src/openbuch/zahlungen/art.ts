import { compactIban, isEwrIban, isValidIban, SEPA_AUSSERHALB_EWR } from "@haben/core";
import { FINTS_BANKEN } from "../../lib/fints-banken.ts";
import type { AuftragZeile, RHYTHMEN, UeberweisungPosten, Zahlungszeile } from "../../server/modules/zahlungen/index.ts";

export const ART_TEXT: Record<Zahlungszeile["art"], string> = {
  beleg: "Belege",
  frei: "Ohne Beleg",
  eigen: "Umbuchungen",
  lohn: "Lohn",
  steuer: "Steuern",
};

export const ARTEN = Object.keys(ART_TEXT) as Zahlungszeile["art"][];

/** Name der Zeile für Kontrollkästchen und Menüs */
export const zeilenName = (z: Zahlungszeile): string =>
  z.beleg ? `${z.titel} ${z.untertitel === "ohne Rechnungsnummer" ? "" : z.untertitel}`.trim() : `${z.titel}, ${z.untertitel}`;

/** Woran man die Bank einer IBAN erkennt: Name, soweit bekannt, sonst Bankleitzahl oder Land; leer bei ungültiger IBAN */
export function bankZurIban(eingabe: string): string {
  const iban = compactIban(eingabe);
  if (!isValidIban(iban)) return "";
  if (!iban.startsWith("DE")) return SEPA_AUSSERHALB_EWR[iban.slice(0, 2)] ?? new Intl.DisplayNames("de", { type: "region" }).of(iban.slice(0, 2)) ?? "";
  const blz = iban.slice(4, 12);
  const bank = FINTS_BANKEN.find((b) => b.kontoBlz === blz) ?? FINTS_BANKEN.find((b) => b.blz === blz && !b.kontoBlz);
  const nummer = `BLZ ${blz.slice(0, 3)} ${blz.slice(3, 6)} ${blz.slice(6)}`;
  return bank ? `${bank.name}, ${nummer}` : nummer;
}

/** Ob das Formular nach der BIC fragt: nur für SEPA-Länder außerhalb des EWR */
export const brauchtBic = (iban: string): boolean => isValidIban(iban) && !isEwrIban(iban);

export const standText = (p: UeberweisungPosten): { text: string; tone: "ok" | "neutral" | "warn" } =>
  p.stand === "gefunden"
    ? { text: "Im Kontoauszug", tone: "ok" }
    : p.stand === "zurueck"
      ? { text: "Zurückgekommen", tone: "warn" }
      : p.stand === "nicht_ausgefuehrt"
        ? { text: "Nicht ausgeführt", tone: "neutral" }
        : p.stand === "ausgefuehrt"
          ? { text: "Ausgeführt", tone: "ok" }
          : p.auftrag === "angenommen" || p.auftrag === "ausgefuehrt"
            ? { text: "Von der Bank angenommen", tone: "ok" }
            : p.auftrag === "unklar"
              ? { text: "Unklar", tone: "warn" }
              : { text: "Erzeugt", tone: "warn" };

/** Ein Auftrag an die Bank, der noch läuft oder unklar ist: Über seine Überweisungen entscheidet nur er selbst */
const auftragOffen = ({ auftrag }: UeberweisungPosten): boolean =>
  auftrag !== null && ["vorbereitet", "gesendet", "abgleich", "tan", "unklar"].includes(auftrag);

/** Abgelehnt, abgebrochen oder nicht ausgeführt: Seine Überweisungen stehen von selbst wieder unter „Vorbereitet“ */
const auftragOhneZahlung = ({ auftrag }: UeberweisungPosten): boolean =>
  auftrag !== null && ["abgelehnt", "abgebrochen", "nicht_ausgefuehrt"].includes(auftrag);

/**
 * Wohin „Noch einmal überweisen“ führt, immer nur auf einem Weg. Belege, Löhne, Steuern und alles aus einem Auftrag ohne Zahlung
 * stehen unter „Vorbereitet“; nur dort greifen die Sperren gegen doppelte Zahlungen, eine freie Kopie käme noch dazu. Beiträge
 * und Lohnsteuer entstehen auf der Seite Lohn und gehen nur dort, die Erstattung einer Reise nur an der Reise. null: gar nicht.
 */
export function nochmalUeber(p: UeberweisungPosten): "vorbereitet" | "frei" | "eigen" | "reise" | null {
  if (auftragOffen(p) || (p.art === "lohn" && p.payslipId === null)) return null;
  if (p.reiseId && !auftragOhneZahlung(p)) return "reise";
  return (p.art === "frei" || p.art === "eigen") && !auftragOhneZahlung(p) ? p.art : "vorbereitet";
}

export type Vermerk = "offen" | "ausgefuehrt" | "nicht_ausgefuehrt";

/** Welche Vermerke zu einer Überweisung gehen; „offen“ nimmt den letzten zurück */
export function vermerke(p: UeberweisungPosten): Vermerk[] {
  if (p.stand === "gefunden" || p.stand === "zurueck" || auftragOffen(p) || auftragOhneZahlung(p)) return [];
  if (p.stand === "erzeugt") return ["ausgefuehrt", "nicht_ausgefuehrt"];
  // Mit Buchungstag stammt „ausgeführt“ aus dem Bankabgleich, nicht aus einem Vermerk
  return p.stand === "ausgefuehrt" && p.gebuchtAm !== null ? [] : ["offen"];
}

/** Was ein Auftrag an die Bank ist: „3 Überweisungen in Echtzeit“ */
export function auftragsartText({ art, anzahl }: Pick<AuftragZeile, "art" | "anzahl">): string {
  if (art === "dauerauftrag") return "Dauerauftrag einrichten";
  if (art === "dauerauftrag_loeschen") return "Dauerauftrag löschen";
  const was = anzahl === 1 ? "Überweisung" : `${anzahl} Überweisungen`;
  return `${was}${art.endsWith("echtzeit") ? " in Echtzeit" : art.endsWith("termin") ? " mit Termin" : ""}`;
}

export const RHYTHMUS_TEXT: Record<(typeof RHYTHMEN)[number], string> = {
  monatlich: "Jeden Monat",
  vierteljaehrlich: "Alle drei Monate",
  halbjaehrlich: "Alle sechs Monate",
  jaehrlich: "Jedes Jahr",
  woechentlich: "Jede Woche",
};

const MONATE: Record<number, string> = { 1: "Jeden Monat", 3: "Alle drei Monate", 6: "Alle sechs Monate", 12: "Jedes Jahr" };
const WOCHENTAGE = ["montags", "dienstags", "mittwochs", "donnerstags", "freitags", "samstags", "sonntags"];

/** „Jeden Monat am 1.“; 97 bis 99 zählt vom Monatsende (FinTS Data Dictionary, Ausführungstage pro Monat) */
export function planText({ einheit, turnus, tag }: { einheit: "M" | "W"; turnus: number; tag: number }): string {
  if (einheit === "W") return `${turnus === 1 ? "Jede Woche" : `Alle ${turnus} Wochen`} ${WOCHENTAGE[tag - 1] ?? ""}`.trim();
  const am = tag === 99 ? "am Monatsletzten" : tag > 31 ? `${99 - tag} Tage vor dem Monatsletzten` : `am ${tag}.`;
  return `${MONATE[turnus] ?? `Alle ${turnus} Monate`} ${am}`;
}

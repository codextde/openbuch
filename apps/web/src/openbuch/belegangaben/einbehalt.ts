import { addMonthsAnchored, type Cents, discountInput, einbehaltBetrag, einbehaltProblem, type EinbehaltRechnung, parseDiscount } from "@haben/core";
import type { Belegangaben } from "./vorgaben.ts";

/** Eingabe des Sicherheitseinbehalts im Editor: „5 %“ oder „1.000,00“ und der Tag, an dem er fällig wird; null = keiner */
export type EinbehaltEingabe = { hoehe: string; faellig: string } | null;

export type EinbehaltAngaben = Pick<Belegangaben, "retentionPercent" | "retentionAmount" | "retentionDue">;
export const OHNE_EINBEHALT: EinbehaltAngaben = { retentionPercent: null, retentionAmount: null, retentionDue: null };

export function einbehaltEingabe({ retentionPercent, retentionAmount, retentionDue }: EinbehaltAngaben): EinbehaltEingabe {
  if (!retentionDue) return null;
  const hoehe = retentionPercent !== null ? { kind: "prozent" as const, value: retentionPercent } : { kind: "betrag" as const, value: retentionAmount ?? 0 };
  return { hoehe: discountInput(hoehe), faellig: retentionDue };
}

/** Vorschlag: fünf Jahre nach der Leistung, die Frist für Mängel an einem Bauwerk (§ 634a Abs. 1 Nr. 2 BGB) */
export const einbehaltVorschlag = (leistung: string): EinbehaltEingabe => ({
  hoehe: "5 %",
  faellig: leistung ? addMonthsAnchored(leistung, 60, Number(leistung.slice(8))) : "",
});

export interface EinbehaltStand {
  extras: EinbehaltAngaben;
  /** Fehler am Feld für die Höhe und am Datum, als Satz */
  hoehe: string | null;
  faellig: string | null;
}

/** Aus der Eingabe, was gespeichert wird und was daran nicht stimmt; `leistung` ist die Rechnungssumme vor Abzug der Abschläge */
export function einbehaltStand(eingabe: EinbehaltEingabe, leistung: Cents, rechnung: EinbehaltRechnung): EinbehaltStand {
  if (!eingabe) return { extras: OHNE_EINBEHALT, hoehe: null, faellig: null };
  const gelesen = parseDiscount(eingabe.hoehe);
  if (gelesen === null || gelesen === "ungültig") {
    return { extras: OHNE_EINBEHALT, hoehe: "Gib den Einbehalt als Prozentsatz bis 100 % oder als Betrag an.", faellig: null };
  }
  const percent = gelesen.kind === "prozent" ? gelesen.value : null;
  const amount = einbehaltBetrag({ percent, amount: gelesen.kind === "betrag" ? gelesen.value : 0 }, leistung);
  if (!eingabe.faellig) return { extras: OHNE_EINBEHALT, hoehe: null, faellig: "Wähle den Tag, an dem der Einbehalt fällig wird." };
  const zuFrueh = rechnung.dueDate !== "" && eingabe.faellig <= rechnung.dueDate;
  const problem = zuFrueh ? null : einbehaltProblem({ amount, dueDate: eingabe.faellig }, rechnung);
  return {
    extras: { retentionPercent: percent, retentionAmount: amount, retentionDue: eingabe.faellig },
    // Ohne Positionen gibt es noch keinen Betrag; ein Entwurf lässt sich trotzdem speichern
    hoehe: problem && leistung > 0 ? `${problem}.` : null,
    faellig: zuFrueh ? "Der Einbehalt wird erst nach der Rechnung fällig." : null,
  };
}

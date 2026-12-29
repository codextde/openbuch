import {
  type Cents,
  type DirectSuggestion,
  type LohnbueroZahlung,
  type MatchTransaction,
  type OwnAccount,
  suggestLohnbuero,
  suggestLohnsteuer,
  suggestSozialversicherung,
  suggestStammeinlage,
} from "@haben/core";
import { offeneEinlage } from "../buchhaltung/index.ts";
import { lstaZahlbetraege } from "../lohn/index.ts";
import { offeneLohnzahlungen } from "../lohnbuero/index.ts";
import { offeneSvBeitraege } from "./sv-offen.ts";

/** Offene Beträge, an denen die Vorschläge aus Lohn und Stammkapital hängen */
export interface RegelStand {
  lohnsteuer: Awaited<ReturnType<typeof lstaZahlbetraege>>;
  svOffen: Cents;
  lohnbuero: LohnbueroZahlung[];
  einlageOffen: Cents;
}

export async function regelStand(): Promise<RegelStand> {
  return {
    lohnsteuer: await lstaZahlbetraege(),
    svOffen: await offeneSvBeitraege(),
    lohnbuero: await offeneLohnzahlungen(),
    einlageOffen: await offeneEinlage(),
  };
}

/**
 * Vorschlag ohne Rechnung und Beleg für Liste und Detailansicht, nach den Kontozwecken und vor dem Gelernten: Lastschrift des
 * Finanzamts über eine Lohnsteuer-Anmeldung, Abbuchung der Minijob-Zentrale, Zahlungen aus Lohnbuchungen eines Lohnbüros,
 * Einzahlung auf das Stammkapital (#4172)
 */
export function regelVorschlag(tx: MatchTransaction, konto: OwnAccount | undefined, stand: RegelStand): DirectSuggestion | null {
  return (
    suggestLohnsteuer(tx, stand.lohnsteuer) ??
    suggestLohnbuero(tx, stand.lohnbuero) ??
    suggestSozialversicherung(tx, stand.svOffen) ??
    (konto ? suggestStammeinlage(tx, stand.einlageOffen, konto) : null)
  );
}

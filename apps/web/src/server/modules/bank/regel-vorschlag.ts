import {
  type Cents,
  type DirectSuggestion,
  type LohnbueroZahlung,
  type MatchTransaction,
  type OffeneErstattung,
  type OwnAccount,
  suggestErstattung,
  suggestLohnbuero,
  suggestLohnsteuer,
  suggestSozialversicherung,
  suggestStammeinlage,
} from "@haben/core";
import { offeneEinlage } from "../buchhaltung/index.ts";
import { lstaZahlbetraege, offeneErstattungen } from "../lohn/index.ts";
import { offeneLohnzahlungen } from "../lohnbuero/index.ts";
import { eigeneRegeln, type RegelAnwendung } from "./eigene-regeln.ts";
import { offeneSvBeitraege } from "./sv-offen.ts";

/** Offene Beträge, an denen die Vorschläge aus Lohn und Stammkapital hängen */
export interface RegelStand {
  lohnsteuer: Awaited<ReturnType<typeof lstaZahlbetraege>>;
  svOffen: Cents;
  lohnbuero: LohnbueroZahlung[];
  erstattungen: OffeneErstattung[];
  einlageOffen: Cents;
  /** Von Hand angelegte Regeln (eigene-regeln.ts) */
  eigene: RegelAnwendung;
}

export async function regelStand(): Promise<RegelStand> {
  return {
    lohnsteuer: await lstaZahlbetraege(),
    svOffen: await offeneSvBeitraege(),
    lohnbuero: await offeneLohnzahlungen(),
    erstattungen: await offeneErstattungen(),
    einlageOffen: await offeneEinlage(),
    eigene: await eigeneRegeln(),
  };
}

/**
 * Vorschlag ohne Rechnung und Beleg für Liste und Detailansicht, nach den Kontozwecken und vor dem Gelernten: Lastschrift des
 * Finanzamts über eine Lohnsteuer-Anmeldung, Abbuchung der Minijob-Zentrale, Zahlungen aus Lohnbuchungen eines Lohnbüros,
 * Einzahlung auf das Stammkapital (#4172), zuletzt die eigenen Regeln
 */
export function regelVorschlag(tx: MatchTransaction & { bankAccountId: string }, konto: OwnAccount | undefined, stand: RegelStand): DirectSuggestion | null {
  return (
    suggestLohnsteuer(tx, stand.lohnsteuer) ??
    suggestLohnbuero(tx, stand.lohnbuero) ??
    suggestErstattung(tx, stand.erstattungen) ??
    suggestSozialversicherung(tx, stand.svOffen) ??
    (konto ? suggestStammeinlage(tx, stand.einlageOffen, konto) : null) ??
    stand.eigene(tx, konto)
  );
}

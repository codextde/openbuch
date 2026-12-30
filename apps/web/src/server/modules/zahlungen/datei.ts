import type { SepaTransaction } from "@haben/core";
import type { z } from "zod";
import type { Tx } from "../../db/index.ts";
import {
  auftraggeber,
  type BelegzahlungInput,
  createLohnTransfer,
  type belegUeberSchema,
  belegUeber,
  erfasseBelegzahlung,
  erfasseBelegzahlungIn,
  type lohnBarSchema,
  type LohnTransferInput,
  openAmount,
  schreibeUeberweisungsdatei,
  zahleLohnBar,
} from "../bank/index.ts";
import { type abgabenTransferSchema, createAbgabenTransfer, lohnAbgaben } from "../sv-meldungen/index.ts";
import { SCHON_BEAUFTRAGT } from "./liste.ts";
import { type Auswahl, fruehestes, planen, planPruefen, planSpeichern } from "./plan.ts";
import { auftragLaeuftText, beauftragterBetrag, nurEineErzeugung, ueberweisungenJeBeleg, ueberwieseneLoehne } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { ZahlungError } from "./zahlung-error.ts";

const NEU_LADEN = "Lade die Seite neu und prüfe, ob du sie hochgeladen hast.";

/** Erzeugt aus der Auswahl eine pain.001-Datei fürs Online-Banking; gebucht wird nichts */
export async function ueberweisungsdateiErzeugen(actor: string, auswahl: Auswahl, now = new Date()): Promise<{ id: string; filename: string }> {
  const plan = await planen(auswahl, now);
  const auftrag = await auftraggeber(auswahl.bankAccountId, fruehestes(plan), now);
  return schreibeUeberweisungsdatei(
    actor,
    auftrag,
    plan,
    now,
    (tx, transferId) => planSpeichern(tx, transferId, plan),
    (tx) => planPruefen(tx, plan, auswahl, now),
  );
}

/** Wirft, wenn eine Überweisung an eine IBAN auf der Sperrliste ginge */
async function ohneGesperrte(tx: Tx, geplant: readonly { transaction: SepaTransaction }[]): Promise<void> {
  const gesperrt = await gesperrteIbans(
    geplant.map((p) => p.transaction.creditor.iban),
    tx,
  );
  for (const { transaction } of geplant) {
    const grund = gesperrt.get(transaction.creditor.iban);
    if (grund !== undefined) throw new ZahlungError(`${transaction.creditor.name}: ${sperrText(grund)}`);
  }
}

/**
 * Wirft, wenn einer dieser Löhne in einem Auftrag an die Bank steht oder als überwiesen vermerkt ist, auch zu einer stornierten
 * Abrechnung des Monats. Eine Datei hindert nur, wenn die Person sie nicht gesehen hat (`trotzdem`).
 */
async function ohneAuftrag(tx: Tx, payslipIds: readonly string[], trotzdem = false): Promise<void> {
  await nurEineErzeugung(tx);
  const schon = [...(await ueberwieseneLoehne(payslipIds, tx)).values()];
  if (schon.some((l) => l.auftrag)) throw new ZahlungError(SCHON_BEAUFTRAGT);
  if (schon.some((l) => l.vermerkt))
    throw new ZahlungError("Dieser Lohn ist unter „Überweisungen“ als überwiesen vermerkt. Stimmt das nicht, nimm den Vermerk dort zurück.");
  if (schon.length > 0 && !trotzdem) throw new ZahlungError(`Für diesen Lohn gibt es schon eine Überweisung. ${NEU_LADEN}`);
}

/** Nicht, solange ein Auftrag an die Bank den Betrag schon überweist */
async function belegOhneAuftrag(tx: Tx, { documentId, amount, skonto }: Pick<BelegzahlungInput, "documentId" | "amount" | "skonto">): Promise<void> {
  await nurEineErzeugung(tx);
  const beauftragt = beauftragterBetrag((await ueberweisungenJeBeleg([{ id: documentId, iban: null }], tx)).get(documentId) ?? []);
  if (beauftragt > 0 && (skonto || amount + beauftragt > (await openAmount(documentId, tx)))) throw new ZahlungError(auftragLaeuftText(beauftragt));
}

/** Eine Auslage, die mit einer Reise erstattet wird, in deren Transaktion */
export async function auslageErfassenIn(...[tx, actor, eingabe, ...rest]: Parameters<typeof erfasseBelegzahlungIn>): Promise<{ id: string }> {
  await belegOhneAuftrag(tx, eingabe);
  return erfasseBelegzahlungIn(tx, actor, eingabe, ...rest);
}

/** Bar oder privat bezahlt */
export const belegzahlungErfassen = (actor: string, eingabe: BelegzahlungInput, heute: string) =>
  erfasseBelegzahlung(actor, eingabe, heute, (tx) => belegOhneAuftrag(tx, eingabe));

/** Von einem Darlehensgeber bezahlt oder mit einer Anzahlung verrechnet */
export const belegUeberErfassen = (actor: string, eingabe: z.input<typeof belegUeberSchema>, heute: string) =>
  belegUeber(actor, eingabe, heute, (tx) => belegOhneAuftrag(tx, eingabe));

/** Eine Datei von der Seite Lohn: nicht an eine gesperrte IBAN und nicht zusätzlich zu einem Auftrag an die Bank */
export function lohndateiErzeugen(actor: string, eingabe: LohnTransferInput, now = new Date()): Promise<{ id: string; filename: string }> {
  return createLohnTransfer(actor, eingabe, now, async (tx, geplant) => {
    const payslipIds = eingabe.abrechnungen.map((a) => a.payslipId);
    await ohneAuftrag(tx, payslipIds, eingabe.trotzdem);
    await ohneGesperrte(tx, geplant);
  });
}

/** Lohn aus der Kasse: nicht, wenn OpenBuch ihn schon an die Bank gesendet hat oder ein Auftrag darauf wartet */
export const lohnBarAuszahlen = (actor: string, eingabe: z.input<typeof lohnBarSchema>, heute: string) =>
  zahleLohnBar(actor, eingabe, heute, (tx) => ohneAuftrag(tx, [eingabe.payslipId], eingabe.trotzdem));

/** Beiträge und Lohnsteuer von der Seite Lohn: nicht an eine gesperrte IBAN und nicht ungesehen ein zweites Mal */
export const abgabendateiErzeugen = (actor: string, eingabe: z.input<typeof abgabenTransferSchema>, heute: string, now = new Date()) =>
  createAbgabenTransfer(actor, eingabe, heute, now, async (tx, geplant) => {
    await nurEineErzeugung(tx);
    const schon = (await lohnAbgaben(eingabe.year, eingabe.month, heute)).filter(
      (a) => a.vorbereitet && eingabe.abgaben.some((x) => x.gegenstand === a.gegenstand),
    );
    if (schon.length > 0 && !eingabe.trotzdem) throw new ZahlungError(`Für ${schon[0]!.wofuer} gibt es schon eine Überweisung. ${NEU_LADEN}`);
    await ohneGesperrte(tx, geplant);
  });

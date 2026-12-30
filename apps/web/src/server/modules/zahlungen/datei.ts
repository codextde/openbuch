import type { SepaTransaction } from "@haben/core";
import type { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { auftraggeber, createLohnTransfer, type lohnBarSchema, type LohnTransferInput, schreibeUeberweisungsdatei, zahleLohnBar } from "../bank/index.ts";
import { type abgabenTransferSchema, createAbgabenTransfer } from "../sv-meldungen/index.ts";
import { SCHON_BEAUFTRAGT } from "./liste.ts";
import { type Auswahl, fruehestes, planen, planPruefen, planSpeichern } from "./plan.ts";
import { nurEineErzeugung, ueberwieseneLoehne } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { ZahlungError } from "./zahlung-error.ts";

/** Erzeugt aus der Auswahl eine pain.001-Datei fürs Online-Banking; gebucht wird nichts */
export async function ueberweisungsdateiErzeugen(actor: string, auswahl: Auswahl, now = new Date()): Promise<{ id: string; filename: string }> {
  const plan = await planen(auswahl, now);
  const auftrag = await auftraggeber(auswahl.bankAccountId, fruehestes(plan), now);
  return schreibeUeberweisungsdatei(
    actor,
    auftrag,
    plan.map((p) => p.transaction),
    now,
    (tx, transferId) => planSpeichern(tx, transferId, plan),
    (tx) => planPruefen(tx, plan, now),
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

/** Wirft, wenn einer dieser Löhne schon in einem Auftrag an die Bank steht, auch zu einer stornierten Abrechnung des Monats */
async function ohneAuftrag(tx: Tx, payslipIds: readonly string[]): Promise<void> {
  await nurEineErzeugung(tx);
  const schon = await ueberwieseneLoehne(payslipIds, tx);
  if ([...schon.values()].some((l) => l.auftrag)) throw new ZahlungError(SCHON_BEAUFTRAGT);
}

/** Eine Datei von der Seite Lohn: nicht an eine gesperrte IBAN und nicht zusätzlich zu einem Auftrag an die Bank */
export function lohndateiErzeugen(actor: string, eingabe: LohnTransferInput, now = new Date()): Promise<{ id: string; filename: string }> {
  return createLohnTransfer(actor, eingabe, now, async (tx, geplant) => {
    await ohneAuftrag(
      tx,
      eingabe.abrechnungen.map((a) => a.payslipId),
    );
    await ohneGesperrte(tx, geplant);
  });
}

/** Lohn aus der Kasse: nicht, wenn OpenBuch ihn schon an die Bank gesendet hat oder ein Auftrag darauf wartet */
export const lohnBarAuszahlen = (actor: string, eingabe: z.input<typeof lohnBarSchema>, heute: string) =>
  zahleLohnBar(actor, eingabe, heute, (tx) => ohneAuftrag(tx, [eingabe.payslipId]));

/** Beiträge und Lohnsteuer von der Seite Lohn: nicht an eine gesperrte IBAN */
export const abgabendateiErzeugen = (actor: string, eingabe: z.input<typeof abgabenTransferSchema>, heute: string, now = new Date()) =>
  createAbgabenTransfer(actor, eingabe, heute, now, ohneGesperrte);

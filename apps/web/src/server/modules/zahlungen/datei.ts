import { auftraggeber, createLohnTransfer, type LohnTransferInput, schreibeUeberweisungsdatei } from "../bank/index.ts";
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

/** Eine Datei von der Seite Lohn: nicht an eine gesperrte IBAN und nicht zusätzlich zu einem Auftrag an die Bank */
export function lohndateiErzeugen(actor: string, eingabe: LohnTransferInput, now = new Date()): Promise<{ id: string; filename: string }> {
  return createLohnTransfer(actor, eingabe, now, async (tx, geplant) => {
    await nurEineErzeugung(tx);
    const schon = await ueberwieseneLoehne(eingabe.payslipIds, tx);
    if ([...schon.values()].some((l) => l.auftrag)) throw new ZahlungError(SCHON_BEAUFTRAGT);
    const gesperrt = await gesperrteIbans(
      geplant.map((p) => p.transaction.creditor.iban),
      tx,
    );
    for (const { transaction } of geplant) {
      const grund = gesperrt.get(transaction.creditor.iban);
      if (grund !== undefined) throw new ZahlungError(`${transaction.creditor.name}: ${sperrText(grund)}`);
    }
  });
}

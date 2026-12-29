import { auftraggeber, schreibeUeberweisungsdatei } from "../bank/index.ts";
import { type Auswahl, fruehestes, planen, planPruefen, planSpeichern } from "./plan.ts";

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

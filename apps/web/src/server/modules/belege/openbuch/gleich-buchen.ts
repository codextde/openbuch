import { dauerbelegSummen, formatEuro } from "@haben/core";
import { eq } from "drizzle-orm";
import { formatDate } from "../../../../lib/format.ts";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { dauerbelegZusatz } from "../../../db/openbuch/belege.ts";
import { UserError } from "../../../errors.ts";
import { andereAbbuchung } from "../../bank/index.ts";
import { bookDocumentIn } from "../beleg-buchen.ts";
import type { Dauerbeleg } from "../dauerbelege.ts";

/*
 * „Gleich buchen“ an einem Dauerbeleg (BE-138): Der Beleg zum Termin wird sofort gebucht und steht im Bankabgleich bereit. Hat
 * die Bank zuletzt einen anderen Betrag abgebucht oder geht das Buchen nicht, bleibt er zum Prüfen liegen, und der Dauerbeleg
 * nennt den Grund.
 */

export async function buchtGleich(id: string, q: Tx | typeof db = db): Promise<boolean> {
  const [zeile] = await q.select({ an: dauerbelegZusatz.gleichBuchen }).from(dauerbelegZusatz).where(eq(dauerbelegZusatz.id, id));
  return zeile?.an ?? false;
}

export async function setzeGleichBuchen(actor: string, id: string, an: boolean): Promise<void> {
  await withActor(actor, (tx) => tx.update(dauerbelegZusatz).set({ gleichBuchen: an }).where(eq(dauerbelegZusatz.id, id)));
}

/** Bucht den eben angelegten Beleg, wenn der Dauerbeleg das vorsieht; sonst der Grund, warum er liegen bleibt */
export async function gleichBuchen(tx: Tx, vorlage: Dauerbeleg, belegId: string, termin: string): Promise<string | null> {
  if (!(await buchtGleich(vorlage.id, tx))) return null;
  const betrag = dauerbelegSummen(vorlage.amounts).gross;
  const liegt = `Der Beleg vom ${formatDate(termin)} ist nicht gebucht:`;
  const anders = await andereAbbuchung(tx, vorlage.id, betrag);
  if (anders) {
    return `${liegt} Am ${formatDate(anders.am)} wurden ${formatEuro(anders.betrag)} abgebucht, hier stehen ${formatEuro(betrag)}. Pass den Betrag an und buche den Beleg.`;
  }
  try {
    // Eigener Sicherungspunkt: Geht das Buchen nicht, bleibt der angelegte Beleg
    await tx.transaction((sp) => bookDocumentIn(sp, belegId));
    return null;
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    return `${liegt} ${error.message}`;
  }
}

import { and, eq } from "drizzle-orm";
import { db, type Tx } from "../../db/index.ts";
import { fintsZugaenge } from "../../db/openbuch/bankzugang.ts";
import { BankError } from "./bank-error.ts";
import type { Abruf } from "./fints-abruf.ts";
import { fintsGeheimnisLesen, fintsGeheimnisVerschluesseln } from "./fints-geheim.ts";
import { type FintsSchritt, vorgangMerken } from "./fints-vorgang.ts";

/*
 * Abruf ohne gespeicherte PIN: Die Person tippt sie ein, sie bleibt nur im Speicher, bis der Vorgang endet
 * (fints-vorgang.ts). Hat sie einen eigenen Zugang zu den Konten der Verbindung (fints-eigener.ts), gilt der.
 */

export type EigenerZugang = typeof fintsZugaenge.$inferSelect;

export async function eigenerZugang(connectionId: string, actor: string): Promise<EigenerZugang | null> {
  const [row] = await db
    .select()
    .from(fintsZugaenge)
    .where(and(eq(fintsZugaenge.connectionId, connectionId), eq(fintsZugaenge.userId, actor)));
  return row ?? null;
}

/** Schritt für den Browser: die PIN zu diesem Anmeldenamen eintippen; er zeigt, an welchen Server sie geht */
export function pinFragen(
  actor: string,
  verbindungId: string,
  ziel: { login: string; bank: string; host: string },
  dann: (pin: string) => Promise<unknown>,
  zahlung?: (actor: string) => Promise<void>,
): Extract<FintsSchritt, { art: "pin" }> {
  const weiter = async ({ pin }: { pin?: string }) => {
    if (!pin) throw new BankError("Die PIN fehlt.");
    return dann(pin);
  };
  return { art: "pin", vorgang: vorgangMerken(actor, "pin", weiter, undefined, verbindungId, zahlung), ...ziel };
}

/** Bankdaten des eigenen Zugangs nach einem Abruf; hat die Person ihn währenddessen neu angelegt, bleibt der neue */
export async function eigenerZugangNachAbruf(tx: Tx, a: Abruf): Promise<void> {
  const [jetzt] = await tx.select().from(fintsZugaenge).where(eq(fintsZugaenge.id, a.eigenerZugang!)).for("update");
  if (!jetzt || fintsGeheimnisLesen(jetzt.ciphertext).bankdaten.systemId !== a.kundensystem) return;
  await tx
    .update(fintsZugaenge)
    .set({ ciphertext: fintsGeheimnisVerschluesseln({ pin: "", bankdaten: a.client.config.bankingInformation }) })
    .where(eq(fintsZugaenge.id, jetzt.id));
}

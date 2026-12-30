import { type Cents, formatEuro, type LohnZahlung } from "@haben/core";
import { sql } from "drizzle-orm";
import { alsLohnZugeordnet, REFERENZEN } from "../../db/bank-rueckgabe.ts";
import type { Tx } from "../../db/index.ts";
import { ladeLohnZahlstaende } from "../lohn/index.ts";

/** Warum ein Eingang nicht als Lohn zählt. Nennt eine Rückgabe keine Referenz, weiß nur die Person, zu welcher Abbuchung sie gehört */
export function eingangZuHoch(kind: LohnZahlung, offen: Cents, konto: string): string {
  const grund =
    offen < 0
      ? `Auf Konto ${konto} ist nur ${formatEuro(-offen)} überzahlt; mehr kann ein Eingang nicht erstatten.`
      : `Ein Eingang erstattet nur eine Überzahlung; auf Konto ${konto} ist nichts überzahlt.`;
  if (kind !== "lohn") return grund;
  return `${grund} Kam eine Überweisung zurück, hebe die Zuordnung ihrer Abbuchung auf und verrechne die beiden Umsätze miteinander.`;
}

/**
 * Gehört der Umsatz zum Lohn, obwohl der Saldo aller Löhne `offen` nicht dazu passt? Im Saldo hebt sich auf, was der eine zu viel
 * hat und dem anderen fehlt. Er passt auch, wenn der Umsatz eine Überweisung aus OpenBuch nennt, von der noch so viel fehlt:
 * abgebucht, obwohl der Lohn inzwischen nach unten korrigiert ist, oder zurückgekommen; dann ist der Lohn wieder offen.
 */
export async function istBekannterLohn(tx: Tx, transactionId: string, betrag: Cents, offen: Cents): Promise<boolean> {
  const [zeile] = await tx.execute<{ rest: string }>(sql`
    select coalesce(sum(i.amount - ${alsLohnZugeordnet(sql`i.end_to_end_id`, betrag < 0 ? -1 : 1)}), 0) as rest
      from bank_transactions x cross join lateral ${REFERENZEN} r join sepa_payslip_items i on i.end_to_end_id = r.ref
     where x.id = ${transactionId}`);
  if (Math.abs(betrag) <= Number(zeile!.rest)) return true;
  const { ueberzahlt, saldoAusgleich } = await ladeLohnZahlstaende(tx);
  return betrag > 0 ? betrag <= ueberzahlt : -betrag <= offen + saldoAusgleich;
}

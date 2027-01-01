import { addDays } from "@haben/core";
import { type FintsAuszug, fintsSpeichertage, type ParsedStatement } from "@haben/import";
import type { Tx } from "../../../db/index.ts";
import { abrufBeginn } from "../../../db/openbuch/bankabgleich.ts";
import { sha256Of } from "../../../storage.ts";
import type { Abruf } from "../fints-abruf.ts";

/*
 * Ein Abruf über FinTS beginnt seit #4348 mit dem ersten Umsatz, den die Bank liefert. Der Mahnlauf braucht dazu den Tag, ab dem
 * OpenBuch gefragt hat: Sonst fehlte ihm vor jedem ruhigen Anfang ein Auszug, den es nicht gibt (mahn-bankstand.ts).
 */

/** Woher ein Abruf stammt und ab wann er vollständig ist: ab dem angefragten Tag, aber nicht weiter zurück, als die Bank Umsätze herausgibt */
export function abrufQuelle({ client, bankName, today }: Pick<Abruf, "client" | "bankName" | "today">, statements: readonly FintsAuszug[], von: string) {
  const tage = fintsSpeichertage(client);
  const fruehestens = tage === null ? von : addDays(today, -tage);
  return {
    filename: `FinTS-Abruf ${bankName} ${today}`,
    sha256: sha256Of(Buffer.from(JSON.stringify(statements), "utf8")),
    kenntAb: fruehestens > von ? fruehestens : von,
  };
}

/** Hält den Tag fest, wenn er vor dem Zeitraum des Imports liegt */
export async function merkeKenntAb(tx: Tx, importId: string, { periodFrom }: ParsedStatement, ab: string | undefined): Promise<void> {
  if (ab && periodFrom && ab < periodFrom) await tx.insert(abrufBeginn).values({ importId, ab });
}

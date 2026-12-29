import { type Kontenrahmen, kontoImKontenrahmen, resolveOwnAccount } from "@haben/core";
import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { kontenrahmenKonten } from "../../db/openbuch/kontenrahmen.ts";
import { loadOwnAccountParents } from "./own-accounts.ts";

/**
 * Kontonummer im anderen Kontenrahmen: das Gegenstück eines eigenen Kontos aus dem Wechsel, sonst das Konto gleicher Rolle; ein
 * eigenes Konto ohne Gegenstück steht dort auf dem Konto seiner Elternkategorie. null ohne eindeutige Entsprechung.
 */
export async function ladeKontoUebersetzung(von: Kontenrahmen, nach: Kontenrahmen, q: Db | Tx = db): Promise<(konto: string) => string | null> {
  if (von === nach) return (konto) => konto;
  const alt = alias(schema.ownAccounts, "alt");
  const neu = alias(schema.ownAccounts, "neu");
  const [altSpalte, neuSpalte] =
    von === "SKR03" ? [kontenrahmenKonten.skr03Id, kontenrahmenKonten.skr04Id] : [kontenrahmenKonten.skr04Id, kontenrahmenKonten.skr03Id];
  const paare = await q
    .select({ alt: alt.account, neu: neu.account })
    .from(kontenrahmenKonten)
    .innerJoin(alt, eq(alt.id, altSpalte))
    .innerJoin(neu, eq(neu.id, neuSpalte));
  const eigene = new Map(paare.map((p) => [p.alt, p.neu]));
  const eltern = await loadOwnAccountParents(von, q);
  return (konto) => eigene.get(konto) ?? kontoImKontenrahmen(von, nach, resolveOwnAccount(von, konto, eltern));
}

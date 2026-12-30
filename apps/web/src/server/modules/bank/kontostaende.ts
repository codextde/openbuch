import type { Kontostand } from "@haben/import";
import { sql } from "drizzle-orm";
import { type Db, db, type Tx } from "../../db/index.ts";
import { kontostaende } from "../../db/openbuch/bankzugang.ts";

/** Merkt sich, was die Bank zuletzt als Stand genannt hat; einen älteren Tag überschreibt es damit nie rückwärts */
export async function kontostandMerken(bankAccountId: string, stand: Kontostand, q: Db | Tx = db): Promise<void> {
  const { tag, ...betraege } = stand;
  await q
    .insert(kontostaende)
    .values({ bankAccountId, tag, ...betraege })
    .onConflictDoUpdate({
      target: kontostaende.bankAccountId,
      set: { ...betraege, tag, abgerufenAm: sql`now()` },
      setWhere: sql`${kontostaende.tag} <= excluded.tag`,
    });
}

export type StandBeiDerBank = Omit<Kontostand, "tag"> & { bankAccountId: string; tag: string; abgerufenAm: Date };

export const kontostaendeLesen = (q: Db | Tx = db): Promise<StandBeiDerBank[]> => q.select().from(kontostaende);

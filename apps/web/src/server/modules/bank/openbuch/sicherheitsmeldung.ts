import { addDays } from "@haben/core";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { sicherheitsmeldungen as meldungen, sicherheitsmeldungenGelesen as gelesen } from "../../../db/openbuch/sicherheitsmeldungen.ts";
import { today } from "../../../today.ts";

/*
 * Änderungen, die entscheiden, wohin Geld geht und wer es freigibt, erfahren alle Inhaber: in der App, bis jeder sie gelesen
 * hat, und per E-Mail (konto/sicherheitsmails.ts). So fällt auf, wenn sie jemand mit einer fremden Sitzung macht.
 */

export interface Sicherheitsmeldung {
  titel: string;
  text: string;
}

/** So lange steht eine Meldung in der App, wenn niemand sie bestätigt */
const TAGE = 30;

/** Hält die Meldung in der Transaktion der Änderung fest */
export async function sicherheitSchreiben(tx: Tx, actor: string, meldung: Sicherheitsmeldung): Promise<void> {
  await tx.insert(meldungen).values({ ...meldung, createdBy: actor });
}

/** Meldungen, die diese Person noch nicht gelesen hat, neueste zuerst */
export function offeneSicherheitsmeldungen(userId: string, now = new Date()) {
  return db
    .select({ id: meldungen.id, titel: meldungen.titel, text: meldungen.text, createdAt: meldungen.createdAt, von: schema.user.name })
    .from(meldungen)
    .leftJoin(schema.user, eq(schema.user.id, meldungen.createdBy))
    .where(
      and(
        gte(meldungen.createdAt, new Date(`${addDays(today(now), -TAGE)}T00:00:00Z`)),
        sql`not exists (select 1 from openbuch_sicherheitsmeldungen_gelesen g where g.meldung_id = ${meldungen.id} and g.user_id = ${userId})`,
      ),
    )
    .orderBy(desc(meldungen.createdAt))
    .limit(20);
}

export type OffeneSicherheitsmeldung = Awaited<ReturnType<typeof offeneSicherheitsmeldungen>>[number];

export async function sicherheitGelesen(actor: string, meldungId: string): Promise<void> {
  await withActor(actor, (tx) => tx.insert(gelesen).values({ meldungId, userId: actor }).onConflictDoNothing());
}

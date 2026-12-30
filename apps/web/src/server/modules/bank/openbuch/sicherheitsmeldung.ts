import { addDays } from "@haben/core";
import { and, desc, eq, gte, isNull, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { sicherheitsmeldungen as meldungen, sicherheitsmeldungenGelesen as gelesen } from "../../../db/openbuch/sicherheitsmeldungen.ts";
import { ssoOnly } from "../../../sso-policy.ts";
import { today } from "../../../today.ts";
import { baseUrl, errorCause, escapeHtml, loadMailSettings, logFailure, MAIL_ACTOR, send } from "../../mail/index.ts";

/*
 * Änderungen, die entscheiden, wohin Geld geht und wer es freigibt, erfahren alle Inhaber: in der App, bis jeder sie gelesen
 * hat, und per E-Mail. So fällt auf, wenn sie jemand mit einer fremden Sitzung macht.
 */

export interface Sicherheitsmeldung {
  titel: string;
  text: string;
}

/** So lange steht eine Meldung in der App, wenn niemand sie bestätigt */
const TAGE = 30;

const inhaber = () => and(eq(schema.user.role, "inhaber"), isNull(schema.user.lockedAt));

async function mailen(actor: string, { titel, text }: Sicherheitsmeldung): Promise<void> {
  // Im SSO-Modus folgen die gespeicherten Adressen dem Anmeldedienst nicht
  if (ssoOnly() || !(await loadMailSettings())) return;
  const { user } = schema;
  const personen = await db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(inhaber());
  const wer = personen.find((p) => p.id === actor)?.name ?? "Jemand";
  const zeilen = [text, `Geändert von ${wer}. Warst du das nicht und kennst den Grund nicht, melde dich an und prüfe es: ${baseUrl()}/ueberweisungen`];
  for (const { email } of personen) {
    const html = zeilen.map((z) => `<p>${escapeHtml(z)}</p>`).join("");
    await send(MAIL_ACTOR, { kind: "sicherheit", to: email, subject: `OpenBuch: ${titel}`, text: zeilen.join("\n\n"), html });
  }
}

/** Hält die Meldung in der Transaktion der Änderung fest */
export async function sicherheitSchreiben(tx: Tx, actor: string, meldung: Sicherheitsmeldung): Promise<void> {
  await tx.insert(meldungen).values({ ...meldung, createdBy: actor });
}

/** Schickt sie den Inhabern, ohne die Anfrage aufzuhalten; scheitert das, steht sie trotzdem in der App */
export function sicherheitMailen(actor: string, meldung: Sicherheitsmeldung): void {
  void mailen(actor, meldung).catch((error: unknown) => logFailure("E-Mail an die Inhaber", errorCause(error)));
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

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { dunningWithdrawals } from "../../../db/openbuch/mahnen.ts";
import { MAYBE_ACCEPTED } from "../../mail/index.ts";

/* Was laut Protokoll aus dem Versand einer Mahnung wurde: gesendet, gescheitert oder ungewiss */

const m = schema.mailLog;
/**
 * Der Mailserver kann sie angenommen haben; ältere Zeilen haben keinen Inhalt und sagen es nur im Text. Die Spalten stehen
 * ausgeschrieben: Drizzle lässt ohne Join den Tabellennamen weg
 */
const ungewiss = sql<boolean>`coalesce((select c.ungewiss from openbuch_mail_contents c where c.id = mail_log.id), mail_log.error like ${`%${MAYBE_ACCEPTED}`}, false)`;

export interface Versuch {
  gesendet: boolean;
  /** Ob sie ankam, weiß OpenBuch nicht: Ohne jemanden, der nachsieht, geht sie nicht noch einmal hinaus */
  ungewiss: boolean;
  /** Grund des letzten gescheiterten Versuchs */
  fehler: string;
  am: Date;
}

/** Versand je Mahnung laut Protokoll; ohne Eintrag fehlt sie */
export async function versandStand(dunningIds: readonly string[]): Promise<Map<string, Versuch>> {
  if (dunningIds.length === 0) return new Map();
  const rows = await db
    .select({ dunningId: m.dunningId, ok: m.ok, error: m.error, ungewiss, am: m.createdAt })
    .from(m)
    .where(and(inArray(m.dunningId, [...dunningIds]), eq(m.kind, "mahnung")))
    .orderBy(desc(m.createdAt));
  const stand = new Map<string, Versuch>();
  for (const { dunningId, ok, error, ungewiss: offen, am } of rows) {
    if (!dunningId) continue;
    const spaeter = stand.get(dunningId) ?? { gesendet: false, ungewiss: false, fehler: error ?? "", am };
    stand.set(dunningId, { ...spaeter, gesendet: spaeter.gesendet || ok, ungewiss: spaeter.ungewiss || offen });
  }
  return stand;
}

/**
 * Vom Mahnlauf erstellt und sicher nie hinausgegangen: Jeder Versuch scheiterte. So eine Mahnung kennt der Kunde nicht, sie zählt für
 * keine Stufe. Ohne Eintrag im Protokoll wurde der Versand unterbrochen, dann ist es ungewiss.
 */
const nieGesendet = sql<boolean>`(dunnings.prepared
  and exists (select 1 from mail_log where mail_log.dunning_id = dunnings.id and mail_log.kind = 'mahnung')
  and not exists (select 1 from mail_log where mail_log.dunning_id = dunnings.id and mail_log.kind = 'mahnung' and (mail_log.ok or ${ungewiss})))`;

/** Was OpenBuch an jeder Mahnung ergänzt; `nieGesendet`: vom Mahnlauf erstellt, aber sicher nicht hinausgegangen */
export interface Mahnzusatz {
  withdrawnAt: Date | null;
  withdrawnReason: string | null;
  nieGesendet: boolean;
}
/** Dazu gehört ein leftJoin auf dunningWithdrawals */
export const mahnzusatz = { withdrawnAt: dunningWithdrawals.createdAt, withdrawnReason: dunningWithdrawals.reason, nieGesendet };
export const NEUE_MAHNUNG: Mahnzusatz = { withdrawnAt: null, withdrawnReason: null, nieGesendet: false };

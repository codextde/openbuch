import { sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import { tageseinnahmen } from "../../../db/openbuch/kasse.ts";
import { ladenkasseTse } from "../../../db/openbuch/ladenkasse.ts";
import { lohnbuchungen } from "../../../db/openbuch/lohnbuero.ts";
import { posten } from "../../../db/openbuch/posten.ts";
import { reisen } from "../../../db/openbuch/reisen.ts";
import { ueberweisungen } from "../../../db/openbuch/zahlungen.ts";

/** Woran man sieht, dass ein Menüpunkt schon benutzt wird; nur die, die die Einrichtung beim ersten Mal weglässt (menue.ts) */
const SPUREN: Readonly<Record<string, readonly PgTable[]>> = {
  "/auftragsbestaetigungen": [schema.orderConfirmations],
  "/lieferscheine": [schema.deliveryNotes, schema.deliveryNoteDrafts],
  "/artikel": [schema.articles],
  "/leistungen": [schema.serviceEntries],
  "/lastschriften": [schema.sepaDirectDebits, schema.sepaMandates],
  "/textbausteine": [schema.textBlocks],
  "/ueberweisungen": [schema.sepaTransfers, ueberweisungen],
  "/reisekosten": [reisen],
  "/fahrtenbuch": [schema.trips],
  "/kasse": [schema.cashEntries, tageseinnahmen],
  "/ladenkasse": [ladenkasseTse],
  "/darlehen": [schema.loans],
  "/sonstige-posten": [posten],
  "/lohn": [schema.employees, lohnbuchungen],
  "/sv-meldeportal": [schema.employees],
  "/archiv": [schema.archiveFiles, schema.lexofficeImports, schema.legacyOrderDocuments],
};

/** Menüpunkte mit Daten: Die Einrichtung blendet sie von sich aus nicht aus */
export async function genutzteMenuepunkte(q: Db | Tx): Promise<string[]> {
  const spalten = Object.entries(SPUREN).map(
    ([punkt, tabellen]) =>
      sql`(${sql.join(
        tabellen.map((tabelle) => sql`exists (select 1 from ${tabelle})`),
        sql` or `,
      )}) as ${sql.identifier(punkt)}`,
  );
  const [row] = await q.execute<Record<string, boolean>>(sql`select ${sql.join(spalten, sql`, `)}`);
  return Object.keys(SPUREN).filter((punkt) => row![punkt]);
}

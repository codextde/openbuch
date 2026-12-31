import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { kontaktangaben } from "../../../db/openbuch/kontakte.ts";
import { mitAufgegangenen } from "./aufgegangene-kontakte.ts";

/** Wie im Kontaktformular (stammdaten/kontaktangaben.ts) */
const MAX_STEUERNUMMER = 50;

/**
 * Steuernummer eines Kontakts aus Lexware Office in ihr Feld, solange dort nie eine stand; was jemand geleert oder geändert hat,
 * bleibt so. Passt sie nicht hinein und stand sie dort nie, kommt die Zeile für die Notiz zurück, sonst "".
 */
export async function steuernummerUebernehmen(tx: Tx, contactId: string, steuernummer: string): Promise<string> {
  if (!steuernummer) return "";
  const a = schema.auditLog;
  const stand = sql<string>`${a.newValue} ->> 'steuernummer'`;
  const bisher = await tx
    .selectDistinct({ wert: stand })
    .from(a)
    .where(and(eq(a.tableName, "openbuch_kontaktangaben"), inArray(a.rowId, await mitAufgegangenen(tx, contactId)), sql`${stand} <> ''`));
  if (bisher.some(({ wert }) => wert === steuernummer)) return "";
  if (bisher.length > 0 || steuernummer.length > MAX_STEUERNUMMER) return `Steuernummer in Lexware Office: ${steuernummer}`;
  await tx.insert(kontaktangaben).values({ id: contactId, steuernummer }).onConflictDoUpdate({ target: kontaktangaben.id, set: { steuernummer } });
  return "";
}

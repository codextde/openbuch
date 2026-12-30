import { and, eq } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { fintsHost } from "./fints-adresse.ts";
import type { Sicherheitsmeldung } from "./sicherheitsmeldung.ts";

/**
 * Ob Verbinden den Server oder den Anmeldenamen ändert, an den die PIN künftig geht; auch beim ersten Mal. Dann braucht es eine
 * frische Anmeldung (server/frische-anmeldung.ts). Eine neue PIN zum selben Zugang braucht keine.
 */
export async function fintsZielGeaendert({ blz, url, benutzer }: { blz: string; url: string; benutzer: string }): Promise<boolean> {
  const c = schema.fintsConnections;
  const gleich = and(eq(c.bankCode, blz.trim()), eq(c.login, benutzer.trim()), eq(c.url, url.trim()));
  return (await db.select({ id: c.id }).from(c).where(gleich)).length === 0;
}

/** Alle Inhaber erfahren, an welchen Server ab jetzt PIN und Aufträge gehen */
export const zugangsmeldung = (bankName: string, url: string, bisher: string | undefined): Sicherheitsmeldung => ({
  titel: bisher ? "Adresse der Bank geändert" : "Bankzugang eingerichtet",
  text: `${bankName}: Abruf, PIN und Zahlungsaufträge gehen ab jetzt an ${fintsHost(url)}${bisher ? `, bisher an ${fintsHost(bisher)}` : ""}.`,
});

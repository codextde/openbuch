import { lte, max } from "drizzle-orm";
import { wirtschaftsjahrZu } from "@haben/core";
import { db, schema } from "../../../db/index.ts";
import { type Company, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";

/**
 * Tag, um den sich Auswertungen, Konten und Buchungen ohne gewählten Zeitraum drehen: heute. Hat das neue Wirtschaftsjahr noch
 * keine Buchung, ist es der letzte Buchungstag des alten: Anfang Januar wäre sonst jede dieser Seiten leer
 */
export async function berichtsTag(company: Pick<Company, "wirtschaftsjahrBeginn">, heute: string): Promise<string> {
  const { date } = schema.journalEntries;
  const [row] = await db
    .select({ tag: max(date) })
    .from(schema.journalEntries)
    .where(lte(date, heute));
  const tag = row?.tag ?? heute;
  const jahr = (datum: string) => wirtschaftsjahrZu(datum, wirtschaftsjahrEinstellung(company)).jahr;
  return jahr(tag) === jahr(heute) - 1 ? tag : heute;
}

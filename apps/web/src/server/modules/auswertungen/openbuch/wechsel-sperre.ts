import { gewinnermittlungImJahr, wirtschaftsjahrZu } from "@haben/core";
import { eq, gte } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import { formatDate } from "../../../../lib/format.ts";
import { type Company, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";

/**
 * Warum der Kontenrahmen gerade nicht wechseln kann; null = frei. Er gilt für ein ganzes Wirtschaftsjahr, also darf im laufenden noch
 * nichts gebucht sein. Mit Bilanz ist außerdem das vorige abgeschlossen: Erst dann stehen die Bestände fest, die auf die Konten des
 * neuen Rahmens gehen. Die Datenbank prüft beides selbst (drizzle-openbuch/funktionen/haben_check_company_kontenrahmen_kapg.sql,
 * haben_check_company_settings.sql). `jahressperre` gilt für das Kalenderjahr, wie bei Versteuerung und Kleinunternehmer.
 */
export async function kontenrahmenSperre(
  q: Db | Tx,
  firma: Pick<Company, "rechtsform" | "bilanzAbJahr" | "bilanzEinstieg" | "wirtschaftsjahrBeginn">,
  today: string,
  jahressperre: string | null,
): Promise<string | null> {
  const e = schema.journalEntries;
  const [erste] = await q.select({ id: e.id }).from(e).limit(1);
  const { jahr, von } = wirtschaftsjahrZu(today, wirtschaftsjahrEinstellung(firma));
  const bilanz = gewinnermittlungImJahr(firma, jahr) === "bilanz";
  if (!erste || (!bilanz && firma.wirtschaftsjahrBeginn === 1)) return jahressperre;
  const [imJahr] = await q.select({ id: e.id }).from(e).where(gte(e.date, von)).limit(1);
  if (imJahr)
    return firma.wirtschaftsjahrBeginn === 1
      ? jahressperre
      : `Im Wirtschaftsjahr ${jahr} (ab ${formatDate(von)}) gibt es schon Buchungen. Wechseln geht nur zu seinem Beginn, bevor darin gebucht wird.`;
  const c = schema.yearClosings;
  const [abgeschlossen] = await q
    .select({ year: c.year })
    .from(c)
    .where(eq(c.year, jahr - 1));
  if (bilanz && !abgeschlossen)
    return `Das Jahr ${jahr - 1} ist noch nicht abgeschlossen. Mit Bilanz wechselt der Kontenrahmen nach dem Jahresabschluss und vor der ersten Buchung im neuen Jahr, damit die Bestände feststehen.`;
  return null;
}

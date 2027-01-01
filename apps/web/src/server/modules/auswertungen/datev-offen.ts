import { and, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { ledgerRangeDerFirma } from "../buchhaltung/index.ts";
import { offeneVorgaenge } from "../vollstaendigkeit/index.ts";
import { gibtEroeffnungswerte } from "./datev-eroeffnungswerte.ts";
import { datevNachbuchungen } from "./datev-stand.ts";

/** Was vor dem Download auffällt; er geht trotzdem */
export interface DatevOffenes {
  buchungen: number;
  umsaetze: number;
  belege: number;
  rechnungsentwuerfe: number;
  /** Nachträglich gebuchte Monate als JJJJ-MM mit der Zahl ihrer Buchungen, der jüngste zuletzt */
  nachgebucht: { monat: string; buchungen: number }[];
  /** Es gibt die Bestände zum Beginn des Jahres als eigenen Stapel */
  eroeffnungswerte: boolean;
}

export async function datevOffenes(year: number, zeitraum?: string): Promise<DatevOffenes> {
  const { from, to } = await ledgerRangeDerFirma(year, zeitraum);
  const { date } = schema.journalEntries;
  const [[gebucht], offen, nachbuchungen] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.journalEntries)
      .where(and(gte(date, from), lt(date, to))),
    offeneVorgaenge(from, to),
    datevNachbuchungen(year, zeitraum),
  ]);
  const jeMonat = new Map<string, number>();
  for (const b of nachbuchungen) jeMonat.set(b.date.slice(0, 7), (jeMonat.get(b.date.slice(0, 7)) ?? 0) + 1);
  return {
    buchungen: gebucht?.n ?? 0,
    umsaetze: offen.ausgaben + offen.eingaenge,
    belege: offen.belege,
    rechnungsentwuerfe: offen.rechnungsentwuerfe,
    eroeffnungswerte: await gibtEroeffnungswerte(year),
    nachgebucht: [...jeMonat].map(([monat, buchungen]) => ({ monat, buchungen })).sort((a, b) => a.monat.localeCompare(b.monat)),
  };
}

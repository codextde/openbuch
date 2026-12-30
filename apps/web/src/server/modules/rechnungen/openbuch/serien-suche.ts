import { computeInvoiceTotals, inCentRange, isInvoiceRecurrence, recurrenceLabel, TAX_TREATMENTS } from "@haben/core";
import { eq, or, type SQL, sql } from "drizzle-orm";
import { parseSuchbetrag } from "../../../../lib/suchbetrag.ts";
import { likePattern, unaccentIlike } from "../../../../lib/search.ts";
import { db, schema } from "../../../db/index.ts";

/*
 * Suche in wiederkehrenden Rechnungen, in der Liste und in der Befehlspalette: Name, Kunde und seine Adressen, Positionen, Kopf- und
 * Fußtext, E-Mail, Intervall („monatlich“) und Betrag. Vorlagen gibt es wenige, deshalb ohne Index und in einer Abfrage über alle:
 * Texte vergleicht die Datenbank, Intervall und Betrag kennt erst `trifft`.
 */

const r = schema.recurringInvoices;
const c = schema.contacts;

const positionstexte = sql`(select string_agg(concat_ws(' ', l ->> 'heading', l ->> 'description', l ->> 'detail', l ->> 'textAfter', l ->> 'itemNumber'), ' ') from jsonb_array_elements(${r.lines}) l)`;

/** Eigener Text der E-Mail oder Name und Text der gewählten benannten Vorlage */
const mailtexte = sql`(select concat_ws(' ', m.openbuch_mail ->> 'subject', m.openbuch_mail ->> 'body', n ->> 'name', n ->> 'subject', n ->> 'body')
  from recurring_invoices m left join mail_settings s on true
  left join jsonb_array_elements(s.named_templates) n on n ->> 'id' = m.openbuch_mail ->> 'id' where m.id = ${r.id})`;

/** Felder für `trifft`; sie verlangen die Verknüpfung mit dem Kontakt */
export function suchfelder(suche: string) {
  const muster = likePattern(suche);
  const texte = [r.name, r.intro, r.note, c.name, c.email, sql`${c.kommunikation}::text`, positionstexte, mailtexte];
  return {
    textPasst: sql`coalesce(${or(...texte.map((feld) => unaccentIlike(feld, muster)))}, false)` as SQL<boolean>,
    ...{ recurrence: r.recurrence, lines: r.lines, taxTreatment: r.taxTreatment, priceMode: r.priceMode },
  };
}

type Vorlage = Pick<typeof r.$inferSelect, "recurrence" | "lines" | "taxTreatment" | "priceMode"> & { textPasst: boolean };

/** Prüft eine Vorlage gegen den Suchtext; der Betrag zählt netto wie in der Liste und brutto wie auf der Rechnung */
export function trifft(suche: string): (vorlage: Vorlage) => boolean {
  const klein = suche.toLocaleLowerCase("de");
  const bereich = parseSuchbetrag(suche);
  return ({ textPasst, recurrence, lines, taxTreatment, priceMode }) => {
    if (textPasst || (isInvoiceRecurrence(recurrence) && recurrenceLabel(recurrence).includes(klein))) return true;
    if (!bereich) return false;
    const { net, gross } = computeInvoiceTotals(lines, TAX_TREATMENTS[taxTreatment].showsVat ? priceMode : "netto");
    return inCentRange(bereich, net) || inCentRange(bereich, gross);
  };
}

/** Kennungen der Vorlagen, zu denen der Text passt */
export async function passendeVorlagen(suche: string): Promise<string[]> {
  const text = suche.trim();
  if (!text) return [];
  const rows = await db
    .select({ id: r.id, ...suchfelder(text) })
    .from(r)
    .innerJoin(c, eq(c.id, r.contactId));
  return rows.filter(trifft(text)).map((row) => row.id);
}

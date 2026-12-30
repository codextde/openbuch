import { computeInvoiceTotals, inCentRange, isInvoiceRecurrence, recurrenceLabel, TAX_TREATMENTS } from "@haben/core";
import { eq, inArray, or, sql } from "drizzle-orm";
import { parseSuchbetrag } from "../../../../lib/suchbetrag.ts";
import { likePattern, unaccentIlike } from "../../../../lib/search.ts";
import { db, schema } from "../../../db/index.ts";
import { loadMailSettings } from "../../mail/index.ts";

/*
 * Suche in wiederkehrenden Rechnungen, in der Liste und in der Befehlspalette: Name, Kunde und seine Adressen, Positionen, Kopf- und
 * Fußtext, E-Mail, Intervall („monatlich“) und Betrag. Vorlagen gibt es wenige, deshalb ohne Index.
 */

const r = schema.recurringInvoices;
const c = schema.contacts;

/** Ausgeschriebene Intervalle, die zum Text passen; freie wie „alle 5 Monate“ kennt nur die Tabelle */
async function intervalle(suche: string): Promise<string[]> {
  const klein = suche.toLocaleLowerCase("de");
  const vorhanden = await db.selectDistinct({ recurrence: r.recurrence }).from(r);
  return vorhanden.map((row) => row.recurrence).filter((wert) => isInvoiceRecurrence(wert) && recurrenceLabel(wert).includes(klein));
}

/** Benannte E-Mail-Vorlagen, deren Name oder Text passt; die Vorlage der Rechnung nennt nur ihre Kennung */
async function mailVorlagen(suche: string): Promise<string[]> {
  const klein = suche.toLocaleLowerCase("de");
  const { namedTemplates = [] } = (await loadMailSettings()) ?? {};
  return namedTemplates.filter((t) => `${t.name}\n${t.subject}\n${t.body}`.toLocaleLowerCase("de").includes(klein)).map((t) => t.id);
}

/** Netto wie in der Liste oder brutto wie auf der Rechnung */
async function betragPasst(suche: string): Promise<string[]> {
  const bereich = parseSuchbetrag(suche);
  if (!bereich) return [];
  const rows = await db.select({ id: r.id, lines: r.lines, taxTreatment: r.taxTreatment, priceMode: r.priceMode }).from(r);
  return rows.flatMap(({ id, lines, taxTreatment, priceMode }) => {
    const { net, gross } = computeInvoiceTotals(lines, TAX_TREATMENTS[taxTreatment].showsVat ? priceMode : "netto");
    return inCentRange(bereich, net) || inCentRange(bereich, gross) ? [id] : [];
  });
}

const positionstexte = sql`(select string_agg(concat_ws(' ', l ->> 'heading', l ->> 'description', l ->> 'detail', l ->> 'textAfter', l ->> 'itemNumber'), ' ') from jsonb_array_elements(${r.lines}) l)`;

/** Kennungen der Vorlagen, zu denen der Text passt */
export async function passendeVorlagen(suche: string): Promise<string[]> {
  const text = suche.trim();
  if (!text) return [];
  const muster = likePattern(text);
  const [nachIntervall, nachMail, nachBetrag] = await Promise.all([intervalle(text), mailVorlagen(text), betragPasst(text)]);
  const rows = await db
    .select({ id: r.id })
    .from(r)
    .innerJoin(c, eq(c.id, r.contactId))
    .innerJoin(sql`(select id, openbuch_mail from recurring_invoices) m`, sql`m.id = ${r.id}`)
    .where(
      or(
        ...[r.name, r.intro, r.note, c.name, c.email, sql`${c.kommunikation}::text`, positionstexte].map((feld) => unaccentIlike(feld, muster)),
        ...["subject", "body"].map((feld) => unaccentIlike(sql`m.openbuch_mail ->> ${feld}::text`, muster)),
        nachMail.length > 0 ? inArray(sql`m.openbuch_mail ->> 'id'`, nachMail) : undefined,
        nachIntervall.length > 0 ? inArray(r.recurrence, nachIntervall) : undefined,
        nachBetrag.length > 0 ? inArray(r.id, nachBetrag) : undefined,
      ),
    );
  return rows.map((row) => row.id);
}

import { abschluss, gewinnermittlungImJahr, type Groessenmerkmale, groessenklasse, stichtagsklasse } from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { firmaImJahr, ledgerRange, saldenliste } from "../../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { mitKapitalausweis } from "./kapital.ts";

/** Arbeitnehmer im Jahresdurchschnitt, je Jahr unter „arbeitnehmer“ bei den Angaben zum Jahr (corporate_tax_inputs) */
const anzahl = z.number().int().min(0, "Die Zahl darf nicht negativ sein.").max(1_000_000);
export const arbeitnehmerSchema = z
  .object({ year: z.number().int().min(2000).max(2100), arbeitnehmer: anzahl.nullable() })
  .array()
  .max(2);

export async function arbeitnehmerSpeichern(actor: string, input: z.input<typeof arbeitnehmerSchema>): Promise<void> {
  const angaben = arbeitnehmerSchema.parse(input);
  const t = schema.corporateTaxInputs;
  await withActor(actor, async (tx) => {
    if ((await loadCompany(tx)).rechtsform !== "gmbh_co_kg") throw new UserError("Nach der Zahl der Arbeitnehmer fragt OpenBuch nur bei einer GmbH & Co. KG.");
    for (const { year, arbeitnehmer } of angaben)
      await tx
        .insert(t)
        .values({ year, data: { arbeitnehmer } })
        .onConflictDoUpdate({ target: t.year, set: { data: sql`${t.data} || excluded.data`, updatedAt: new Date() } });
  });
}

async function arbeitnehmerFuer(jahre: number[]): Promise<ReadonlyMap<number, number | null>> {
  const t = schema.corporateTaxInputs;
  const rows = await db.select({ year: t.year, data: t.data }).from(t).where(inArray(t.year, jahre));
  return new Map(rows.map((r) => [r.year, anzahl.nullable().catch(null).parse(r.data.arbeitnehmer)]));
}

/**
 * Merkmale eines Jahres; der Fehlbetrag auf der Aktivseite zählt nicht zur Bilanzsumme (§ 267 Abs. 4a HGB). null ohne Bilanz oder
 * ohne Buchungen im Jahr.
 */
async function merkmale(year: number, arbeitnehmer: number | null): Promise<Groessenmerkmale | null> {
  const company = await firmaImJahr(year);
  if (gewinnermittlungImJahr(company, year) !== "bilanz") return null;
  const rows = (await saldenliste(ledgerRange(wirtschaftsjahrEinstellung(company), year), { aufgeloest: true })).filter(
    (r) => r.kontenrahmen === company.kontenrahmen && r.saldo !== 0,
  );
  if (rows.length === 0) return null;
  const bilanz = abschluss(
    company.kontenrahmen,
    rows.map((r) => ({ account: r.account, saldo: r.saldo })),
  );
  const { report, fehlbetraege } = await mitKapitalausweis(year, company, bilanz);
  return { bilanzsumme: report.aktiva - fehlbetraege.reduce((s, f) => s + f.betrag, 0), umsatz: report.guv.umsatzerloese, arbeitnehmer };
}

/** Größenklasse einer GmbH & Co. KG, die wie eine Kapitalgesellschaft bilanziert (§ 264a Abs. 1 HGB); null bei anderen Rechtsformen */
export async function groessenklasseStand(year: number) {
  const company = await loadCompany();
  if (company.rechtsform !== "gmbh_co_kg") return null;
  const zahlen = await arbeitnehmerFuer([year - 1, year]);
  const [jahr, vorjahr] = [await merkmale(year, zahlen.get(year) ?? null), await merkmale(year - 1, zahlen.get(year - 1) ?? null)];
  if (!jahr) return null;
  // Gefragt wird nur, wo Bilanzsumme und Umsatz allein die Klasse offen lassen
  const offen = (m: Groessenmerkmale) => {
    const { mindestens, hoechstens } = stichtagsklasse({ ...m, arbeitnehmer: null });
    return mindestens !== hoechstens;
  };
  const fragen = [...(vorjahr && offen(vorjahr) ? [year - 1] : []), ...(offen(jahr) ? [year] : [])];
  return { year, jahr, vorjahr, fragen, amStichtag: stichtagsklasse(jahr), klasse: groessenklasse(jahr, vorjahr) };
}
export type GroessenklasseStand = NonNullable<Awaited<ReturnType<typeof groessenklasseStand>>>;

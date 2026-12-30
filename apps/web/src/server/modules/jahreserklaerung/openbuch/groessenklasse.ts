import { abschluss, gewinnermittlungImJahr, type Groessenmerkmale, groessenklasse, stichtagsklasse } from "@haben/core";
import { ledgerRange, saldenliste } from "../../buchhaltung/index.ts";
import { type Company, loadCompany, wirtschaftsjahrEinstellung } from "../../stammdaten/index.ts";
import { mitKapitalausweis } from "./kapital.ts";

/**
 * Merkmale eines Jahres; der Fehlbetrag auf der Aktivseite zählt nicht zur Bilanzsumme (§ 267 Abs. 4a HGB). null ohne Bilanz oder
 * ohne Buchungen im Jahr.
 */
async function merkmale(year: number, company: Company): Promise<Groessenmerkmale | null> {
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
  return { bilanzsumme: report.aktiva - fehlbetraege.reduce((s, f) => s + f.betrag, 0), umsatz: report.guv.umsatzerloese };
}

/** Größenklasse einer GmbH & Co. KG, die wie eine Kapitalgesellschaft bilanziert (§ 264a Abs. 1 HGB); null bei anderen Rechtsformen */
export async function groessenklasseStand(year: number) {
  const company = await loadCompany();
  if (company.rechtsform !== "gmbh_co_kg") return null;
  const [jahr, vorjahr] = [await merkmale(year, company), await merkmale(year - 1, company)];
  return jahr && { year, jahr, vorjahr, amStichtag: stichtagsklasse(jahr), klasse: groessenklasse(jahr, vorjahr) };
}
export type GroessenklasseStand = NonNullable<Awaited<ReturnType<typeof groessenklasseStand>>>;

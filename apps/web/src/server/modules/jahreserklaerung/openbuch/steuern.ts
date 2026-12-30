import { type Cents, gewinnermittlungImJahr, isPersonengesellschaft, type VerguetungUnterart } from "@haben/core";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { gbrPartnerDerBuchung, gesellschafterListe, loadCompany, wirtschaftsjahrDerFirma } from "../../stammdaten/index.ts";
import { mitGewerbesteuer } from "../gbr-gewerbesteuer.ts";
import { listGbrSpecialItems } from "../gbr-sonderbetrieb.ts";
import { gbrReport } from "../gbr.ts";
import { gesamthandsgewinn } from "./gewerbesteuer-grundlage.ts";
import { jahresergebnis } from "./gewinnverteilung.ts";
import { kommanditisten } from "./kommanditisten.ts";
import { sondervermoegen } from "./sonderbetriebsvermoegen.ts";
import { journalverguetungen } from "./sonderverguetung.ts";
import { steuerangabenAb } from "./steuerangaben.ts";

/*
 * Was die gesonderte und einheitliche Feststellung (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. a AO) je Gesellschafter braucht: Anteil am
 * Gewinn, Sonderbetrieb, Ergänzungsbilanz, verrechenbare Verluste, Anteile an der Gewerbesteuer. Grundlage der Seite und der
 * Übergabe an die Steuerberatung.
 */

/** Privatkonten „Zuwendungen, Spenden“ (SKR03 Art.-Nr. 11174 S. 11 f., SKR04 Art.-Nr. 11175 S. 8 f.) */
const SPENDEN = { SKR03: /^(1[89]4\d|944\d)$/, SKR04: /^2[26][567]\d$/ } as const;

/** Spenden vom Konto der Gesellschaft, die der Gesellschafter in seiner Steuererklärung abzieht (§ 10b EStG) */
async function spenden(von: string, bis: string): Promise<ReadonlyMap<number | null, Cents>> {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const partner = gbrPartnerDerBuchung();
  const rows = await db
    .select({ partner, kontenrahmen: e.kontenrahmen, account: l.account, saldo: sql<string>`sum(${l.debit} - ${l.credit})` })
    .from(e)
    .innerJoin(l, eq(l.entryId, e.id))
    .where(and(gte(e.date, von), lte(e.date, bis), sql`${l.account} ~ '^(1[89]4|2[26][567]|944)'`))
    .groupBy(sql`1`, sql`2`, sql`3`);
  const je = new Map<number | null, Cents>();
  for (const r of rows) {
    const number = r.partner === null ? null : Number(r.partner);
    if (SPENDEN[r.kontenrahmen].test(r.account)) je.set(number, (je.get(number) ?? 0) + Number(r.saldo));
  }
  return je;
}

interface Verguetung {
  partnerNumber: number | null;
  subkind: VerguetungUnterart;
  amount: Cents;
}

/** Feststellung eines Jahres mit allem, was die Steuerberatung dazu braucht */
export async function gesellschafterSteuern(year: number) {
  const company = await loadCompany();
  if (!isPersonengesellschaft(company.rechtsform)) throw new UserError("Eine Feststellung für die Gesellschafter gibt es nur bei einer Personengesellschaft.");
  const bilanz = gewinnermittlungImJahr(company, year) === "bilanz";
  const gewinn = await gesamthandsgewinn(year);
  const report = await mitGewerbesteuer(await gbrReport(year, gewinn));
  const jahr = wirtschaftsjahrDerFirma(company, year);
  const [liste, angaben, gespendet, vermoegen] = await Promise.all([
    gesellschafterListe(),
    steuerangabenAb(year, year),
    spenden(jahr.von, jahr.bis),
    sondervermoegen(jahr),
  ]);
  const verluste = await kommanditisten(year);
  const verguetungen: Verguetung[] = [
    ...(await journalverguetungen(year)).map(({ partnerNumber, subkind, amount }) => ({ partnerNumber, subkind, amount })),
    ...(await listGbrSpecialItems(year)).flatMap(({ partnerNumber, kind, subkind, amount }) =>
      kind === "verguetung" && subkind && subkind !== "zinsen" ? [{ partnerNumber, subkind, amount }] : [],
    ),
  ];
  const rows = report.rows.map((r) => {
    const person = liste.find((g) => g.number === r.number)!;
    const angabe = angaben.find((a) => a.partnerNumber === r.number) ?? null;
    const verlust = verluste.find((k) => k.number === r.number) ?? null;
    const ergaenzung = angabe?.ergaenzungsergebnis ?? 0;
    return {
      number: r.number,
      name: r.name,
      person,
      gewicht: r.gewicht,
      gewinnanteil: r.gewinnanteil,
      ergaenzung,
      sonderbetrieb: r.sonderbetrieb,
      verlust,
      /** Was § 15a EStG daran ändert: nicht ausgleichsfähige Verluste, verrechnete Verluste, Zurechnungen */
      korrektur15a: verlust ? verlust.aufstellung.einkuenfte - verlust.aufstellung.ergebnis : 0,
      einkuenfte: r.gewinnanteil === null ? null : r.gewinnanteil + ergaenzung + r.sonderbetrieb.ergebnis,
      gewst: report.gewst?.anteile.find((a) => a.number === r.number) ?? null,
      spenden: gespendet.get(r.number) ?? 0,
      einlagen: r.einlagen,
      entnahmen: r.entnahmen,
      angaben: angabe,
    };
  });
  return {
    year,
    jahr,
    rechtsform: company.rechtsform,
    bilanz,
    /** Mit Bilanz das Ergebnis laut Büchern, sonst der Gewinn laut EÜR; die Differenz zum steuerlichen Gewinn sind Korrekturen */
    ergebnis: bilanz ? await jahresergebnis(year) : gewinn,
    gewinn,
    gewichtSumme: report.gewichtSumme,
    rows,
    verguetungen,
    gewst: report.gewst ?? null,
    vermoegen,
    ohneZuordnung: report.ohneZuordnung,
    spendenOhneZuordnung: gespendet.get(null) ?? 0,
  };
}
export type GesellschafterSteuern = Awaited<ReturnType<typeof gesellschafterSteuern>>;

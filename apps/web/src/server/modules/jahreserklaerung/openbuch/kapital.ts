import {
  type Abschluss,
  type BilanzVermerk,
  type Kapitalanteil,
  VERMERK,
  ACCOUNTS,
  type Cents,
  type GesellschafterRolle,
  gewinnermittlungImJahr,
  isPersonengesellschaft,
  kapitalausweis,
  kapitalkontenentwicklung,
  type KapitalStelle,
  type KapitalZeile,
  kapitalZuordnung,
  eigenkapital,
  type Kontenentwicklung,
  resolveOwnAccount,
  type Wirtschaftsjahr,
} from "@haben/core";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { bilanzBeginn } from "../../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../../eigene-konten/index.ts";
import {
  type Company,
  einlageAm,
  gbrPartnerDerBuchung,
  type Gesellschafter,
  gesellschafterListe,
  loadCompany,
  wirtschaftsjahrDerFirma,
} from "../../stammdaten/index.ts";

/*
 * Kapitalkonten je Gesellschafter aus dem Journal, nur in Jahren mit Bilanz. DATEV führt alle Gesellschafter auf denselben
 * Konten; wem ein Betrag gehört, sagt die Beteiligtennummer der Buchung oder ihre nachträgliche Zuordnung.
 */

export type Kontenstand = Partial<Record<KapitalStelle, Kontenentwicklung>>;

export interface KapitalJeGesellschafter {
  gesellschafter: Gesellschafter;
  konten: Kontenstand;
  eigenkapital: { anfang: Cents; ende: Cents };
  /** Laut Vertrag am letzten Tag des Jahres */
  vereinbart: Cents;
  haftsumme: Cents | null;
}

export interface Kapitalkonten {
  year: number;
  jahr: Wirtschaftsjahr;
  rows: KapitalJeGesellschafter[];
  /** Kapital auf Konten der Gesellschafter ohne Beteiligtennummer, je Rolle der Konten */
  ohneZuordnung: { rolle: GesellschafterRolle; konten: Kontenstand }[];
}

/** Firmendaten einer Personengesellschaft mit Bilanz im Jahr; sonst eine Meldung */
export async function bilanzierendeGesellschaft(q: Db | Tx, year: number): Promise<Company> {
  const company = await loadCompany(q);
  if (!isPersonengesellschaft(company.rechtsform)) throw new UserError("Kapitalkonten je Gesellschafter gibt es nur in einer Personengesellschaft.");
  if (gewinnermittlungImJahr(company, year) !== "bilanz")
    throw new UserError(`Für ${year} gilt die EÜR. Kapitalkonten im Journal gibt es erst mit der Bilanz.`);
  return company;
}

/**
 * Zeilen auf Kapitalkonten bis zum Ende des Jahres: aus Vorjahren je Konto summiert, im Jahr je Buchung. Eröffnungen zählen zum
 * Anfang, ebenso alles davor; Buchungen vor dem Bilanzbeginn und in einem früheren Kontenrahmen bleiben außen vor.
 */
export async function kapitalzeilen(q: Db | Tx, company: Company, wj: Wirtschaftsjahr) {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const partner = gbrPartnerDerBuchung();
  const beginn = bilanzBeginn(company);
  // Wie in der Saldenliste gehört zur Eröffnung auch, was sonst gegen 9000 gebucht ist (uebernahmen). Storno und Buchung im selben
  // Jahr heben sich auf, sie sind keine Einlage und Entnahme.
  const eroeffnung = sql`${e.sourceType} = 'eroeffnung' or exists (select 1 from journal_lines v where v.entry_id = ${e.id}
    and v.account = ${ACCOUNTS[company.kontenrahmen].saldenvortrag})`;
  // Die Umbuchung einer nachträglichen Zuordnung (kommanditist-umbuchen.ts) gehört zu ihrer Buchung: Zusammen sind sie dieselbe
  // Entnahme, als wäre der Kommanditist schon beim Buchen gewählt.
  const umgebuchte = sql`(select u.id from journal_entries u where ${e.sourceType} = 'manuell' and u.id = ${e.sourceId})`;
  const buchung = sql<string>`case when ${e.date} < ${wj.von} then 'vortrag' when ${eroeffnung} then 'eroeffnung'
    else coalesce(${umgebuchte}, ${e.reversesId}, ${e.id})::text end`;
  const rows = await q
    .select({ partner, account: l.account, entry: buchung, saldo: sql<string>`sum(${l.debit} - ${l.credit})` })
    .from(e)
    .innerJoin(l, eq(l.entryId, e.id))
    .where(
      and(
        lte(e.date, wj.bis),
        beginn ? gte(e.date, beginn) : undefined,
        eq(e.kontenrahmen, company.kontenrahmen),
        // Nur Kontenklassen, in denen Kapitalkonten liegen (openbuch/gesellschafterkonten.ts in @haben/core)
        company.kontenrahmen === "SKR03" ? sql`${l.account} ~ '^(0[89]|1[89]|9)'` : sql`${l.account} ~ '^(00[5-8]|2|9)'`,
      ),
    )
    .groupBy(sql`1`, sql`2`, sql`3`);
  const eigene = await loadOwnAccountParents(company.kontenrahmen, q);
  return rows.map((r) => ({
    partner: r.partner === null ? null : Number(r.partner),
    zeile: {
      entry: r.entry,
      account: resolveOwnAccount(company.kontenrahmen, r.account, eigene),
      saldo: Number(r.saldo),
      anfang: r.entry === "vortrag" || r.entry === "eroeffnung",
    } satisfies KapitalZeile,
  }));
}

export async function kapitalkonten(year: number, q: Db | Tx = db): Promise<Kapitalkonten> {
  const company = await bilanzierendeGesellschaft(q, year);
  const jahr = wirtschaftsjahrDerFirma(company, year);
  const [liste, zeilen] = [await gesellschafterListe(q), await kapitalzeilen(q, company, jahr)];
  const kr = company.kontenrahmen;
  const rows = liste.map((g) => {
    const konten = kapitalkontenentwicklung(
      kr,
      zeilen.filter((z) => z.partner === g.number).map((z) => z.zeile),
    );
    const { agreed, liability } = einlageAm(g, jahr.bis);
    return {
      gesellschafter: g,
      konten: Object.fromEntries(konten),
      eigenkapital: { anfang: eigenkapital(konten, "anfang"), ende: eigenkapital(konten) },
      vereinbart: agreed,
      haftsumme: liability,
    };
  });
  const ohne = zeilen.filter((z) => z.partner === null).map((z) => z.zeile);
  const ohneZuordnung = (["vollhafter", "teilhafter"] as const).flatMap((rolle) => {
    const konten = kapitalkontenentwicklung(
      kr,
      ohne.filter((z) => kapitalZuordnung(kr, z.account)?.rolle === rolle),
    );
    const offen = [...konten].filter(([, k]) => k.ende !== 0 || k.anfang !== 0);
    return offen.length > 0 ? [{ rolle, konten: Object.fromEntries(offen) }] : [];
  });
  return { year, jahr, rows, ohneZuordnung };
}

/** Eigenkapital und Verrechnung je Gesellschafter zu Beginn oder Ende des Jahres, für den Ausweis nach § 264c HGB */
export function kapitalanteile({ rows, ohneZuordnung }: Kapitalkonten, stand: "anfang" | "ende" = "ende"): Kapitalanteil[] {
  return [
    ...rows.map((r) => ({ rolle: r.gesellschafter.role, betrag: r.eigenkapital[stand], verrechnung: r.konten.darlehen?.[stand] ?? 0 })),
    // Ohne Gesellschafter bleibt das Kapital unter „ohne Gesellschafter“ stehen, die Verrechnung zählt wie eine eigene Person
    ...ohneZuordnung.map((o) => ({ rolle: o.rolle, betrag: 0, verrechnung: o.konten.darlehen?.[stand] ?? 0 })),
  ];
}

export async function jahrAbgeschlossen(year: number, q: Db | Tx = db): Promise<boolean> {
  const c = schema.yearClosings;
  return (await q.select({ year: c.year }).from(c).where(eq(c.year, year))).length > 0;
}

/** Vermerke aus Restlaufzeiten und Kapitalausweis: gleiche Zeilen zusammen; getrennt Ausgewiesenes ist täglich fällig */
export function vermerkeZusammen(bilanz: readonly BilanzVermerk[], kapital: { vermerke: readonly BilanzVermerk[]; getrennt: Cents }): BilanzVermerk[] {
  const alle = [...bilanz.map((v) => (v.label === VERMERK.verbindlichkeitenBis1Jahr ? { ...v, betrag: v.betrag + kapital.getrennt } : v)), ...kapital.vermerke];
  return alle
    .filter((v, i) => alle.findIndex((x) => x.posten === v.posten && x.label === v.label) === i)
    .map((v) => ({ ...v, betrag: alle.filter((x) => x.posten === v.posten && x.label === v.label).reduce((s, x) => s + x.betrag, 0) }));
}

/** Bilanz einer Personengesellschaft mit dem Eigenkapital nach § 264c Abs. 2 HGB; bei anderen Rechtsformen unverändert */
export async function mitKapitalausweis(year: number, company: Pick<Company, "rechtsform" | "kontenrahmen">, report: Abschluss) {
  if (!isPersonengesellschaft(company.rechtsform)) return { report, fehlbetraege: [], vermerke: [], getrennt: 0 };
  return kapitalausweis(company.kontenrahmen, report, kapitalanteile(await kapitalkonten(year)));
}

import {
  type Cents,
  formatEuro,
  GESELLSCHAFTERKONTEN,
  guvArt,
  inCents,
  type Kontenrahmen,
  MITUNTERNEHMER_KONTEN,
  type PostingLine,
  resolveOwnAccount,
  VERGUETUNG_UNTERARTEN,
  type VerguetungUnterart,
  verguetungsart,
} from "@haben/core";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { firmaImJahr, ledgerRange, post, saldenliste } from "../../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../../eigene-konten/index.ts";
import {
  gbrPartnerDerBuchung,
  gbrPartnerNumberSchema,
  gesellschafterRolle,
  jahrDesTages,
  listGbrPartners,
  wirtschaftsjahrDerFirma,
  wirtschaftsjahrEinstellung,
} from "../../stammdaten/index.ts";
import { bilanzierendeGesellschaft } from "./kapital.ts";

/*
 * Vergütungen der Gesellschaft an ihre Gesellschafter für Tätigkeit, Darlehen und Überlassung (§ 15 Abs. 1 Satz 1 Nr. 2 EStG). Mit
 * Bilanz stehen sie im Journal auf eigenen Aufwandskonten mit der Person an der Buchung: Der Handelsbilanzgewinn sinkt, die
 * Feststellung rechnet sie dem Gesellschafter wieder zu.
 */

export interface Journalverguetung {
  partnerNumber: number | null;
  kind: "verguetung";
  subkind: VerguetungUnterart;
  amount: Cents;
}

/** Ob ein Konto, auch ein eigenes, Vergütungen an Gesellschafter aufnimmt */
export async function istVerguetungskonto(kontenrahmen: Kontenrahmen, q: Db | Tx = db): Promise<(account: string) => boolean> {
  const eigene = await loadOwnAccountParents(kontenrahmen, q);
  return (account) => verguetungsart(kontenrahmen, resolveOwnAccount(kontenrahmen, account, eigene)) !== null;
}

/** Vergütungen des Jahres aus dem Journal je Gesellschafter und Unterart; ohne Person steht null */
export async function journalverguetungen(year: number, q: Db | Tx = db): Promise<Journalverguetung[]> {
  const company = await firmaImJahr(year, q);
  const { von, bis } = wirtschaftsjahrDerFirma(company, year);
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const partner = gbrPartnerDerBuchung();
  const [rows, eigene] = [
    await q
      .select({ partner, account: l.account, saldo: sql<string>`sum(${l.debit} - ${l.credit})` })
      .from(e)
      .innerJoin(l, eq(l.entryId, e.id))
      .where(and(gte(e.date, von), lte(e.date, bis), eq(e.kontenrahmen, company.kontenrahmen), sql`${l.account} ~ '^[2467]'`))
      .groupBy(sql`1`, sql`2`),
    await loadOwnAccountParents(company.kontenrahmen, q),
  ];
  return rows.flatMap(({ partner, account, saldo }) => {
    const subkind = verguetungsart(company.kontenrahmen, resolveOwnAccount(company.kontenrahmen, account, eigene));
    return subkind && Number(saldo) !== 0
      ? [{ partnerNumber: partner === null ? null : Number(partner), kind: "verguetung" as const, subkind, amount: Number(saldo) }]
      : [];
  });
}

export const mitPerson = (rows: readonly Journalverguetung[]) =>
  rows.filter((r): r is Journalverguetung & { partnerNumber: number } => r.partnerNumber !== null);

/** Vor dem Abschluss: Ohne Person fehlt eine Vergütung in der Feststellung, und der Gewinn der Gesellschaft ist um sie zu niedrig */
export async function verguetungHinweise(year: number, q: Db | Tx = db): Promise<{ tone: "hinweis"; text: string }[]> {
  const ohne = (await journalverguetungen(year, q)).filter((v) => v.partnerNumber === null).reduce((s, v) => s + v.amount, 0);
  if (ohne === 0) return [];
  return [
    {
      tone: "hinweis",
      text: `Vergütungen an Gesellschafter über ${formatEuro(ohne)} sind keinem Gesellschafter zugeordnet und fehlen in der Feststellung. Ordne sie in der Jahreserklärung ${year} zu.`,
    },
  ];
}

export const verguetungBuchenSchema = z.object({
  partnerNumber: gbrPartnerNumberSchema,
  date: z.iso.date("Das Datum ist ungültig."),
  art: z.enum(VERGUETUNG_UNTERARTEN, "Wähle, wofür die Vergütung gezahlt wird."),
  amount: inCents(z.number().int().min(1, "Der Betrag muss größer als null sein.").max(100_000_000_000)),
  /** Aufwandskonto, auf dem die Zahlung schon steht; null = noch nicht gezahlt, Gutschrift auf dem Konto des Gesellschafters */
  konto: z
    .string()
    .regex(/^\d{4}$/)
    .nullable(),
  text: z.string().trim().max(200).default(""),
});

export async function verguetungBuchen(actor: string, input: z.input<typeof verguetungBuchenSchema>, today: string): Promise<string> {
  const { partnerNumber, date, art, amount, konto, text } = verguetungBuchenSchema.parse(input);
  if (date > today) throw new UserError("Das Datum liegt in der Zukunft.", { felder: ["date"] });
  return withActor(actor, async (tx) => {
    const company = await bilanzierendeGesellschaft(tx, await jahrDesTages(date, tx));
    const kr = company.kontenrahmen;
    const person = (await listGbrPartners(tx)).find((p) => p.number === partnerNumber);
    if (!person) throw new UserError("Gesellschafter nicht gefunden.", { felder: ["partnerNumber"] });
    const elternkonto = konto && resolveOwnAccount(kr, konto, await loadOwnAccountParents(kr, tx));
    if (elternkonto && (guvArt(kr, elternkonto) !== "aufwand" || verguetungsart(kr, elternkonto)))
      throw new UserError(`Konto ${konto} ist kein Aufwandskonto, von dem sich eine Vergütung umbuchen lässt.`, { felder: ["konto"] });
    const gegenkonto = konto ?? GESELLSCHAFTERKONTEN[kr][await gesellschafterRolle(tx, partnerNumber)].einlage;
    const lines: PostingLine[] = [
      { account: MITUNTERNEHMER_KONTEN[kr][art], debit: amount, credit: 0, taxCode: null },
      { account: gegenkonto, debit: 0, credit: amount, taxCode: null },
    ];
    return post(tx, company, {
      date,
      description: text || `Vergütung an ${person.name}`,
      sourceType: "manuell",
      sourceId: crypto.randomUUID(),
      gbrPartnerNumber: partnerNumber,
      lines,
    });
  });
}

/** Aufwandskonten mit Saldo im Jahr, von denen sich eine schon gebuchte Zahlung umbuchen lässt */
export async function aufwandskonten(year: number, q: Db | Tx = db): Promise<{ account: string; name: string; saldo: Cents }[]> {
  const company = await firmaImJahr(year, q);
  const kr = company.kontenrahmen;
  const eigene = await loadOwnAccountParents(kr, q);
  const rows = await saldenliste(ledgerRange(wirtschaftsjahrEinstellung(company), year), {}, q);
  return rows
    .filter((r) => r.kontenrahmen === kr && r.saldo > 0)
    .filter(({ account }) => {
      const eltern = resolveOwnAccount(kr, account, eigene);
      return guvArt(kr, eltern) === "aufwand" && verguetungsart(kr, eltern) === null;
    })
    .map(({ account, name, saldo }) => ({ account, name, saldo }));
}

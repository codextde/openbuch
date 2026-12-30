import { isKommanditgesellschaft, type PostingLine, teilhafterKonto } from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { schema, type Tx } from "../../../db/index.ts";
import { post } from "../../buchhaltung/index.ts";
import { gesellschafterRolle, loadCompany } from "../../stammdaten/index.ts";

const e = schema.journalEntries;
const l = schema.journalLines;

const gegen = (line: PostingLine): PostingLine => ({ ...line, debit: line.credit, credit: line.debit });

async function zeilen(tx: Tx, entryId: string): Promise<PostingLine[]> {
  const rows = await tx.select({ account: l.account, debit: l.debit, credit: l.credit }).from(l).where(eq(l.entryId, entryId)).orderBy(l.id);
  return rows.map((r) => ({ ...r, taxCode: null }));
}

/**
 * Eine nachträglich zugeordnete Einlage oder Entnahme steht auf den Privatkonten der persönlich Haftenden. Gehört sie einem
 * Kommanditisten, bucht das hier am selben Tag auf seine Konten um; eine Umbuchung für den bisher Zugeordneten nimmt es zurück.
 */
export async function aufKommanditistUmbuchen(tx: Tx, entryId: string, partnerNumber: number): Promise<void> {
  const company = await loadCompany(tx);
  if (!isKommanditgesellschaft(company.rechtsform)) return;
  const nichtStorniert = sql`not exists (select 1 from journal_entries s where s.reverses_id = ${e.id})`;
  const bisher = await tx
    .select({ id: e.id, date: e.date, description: e.description })
    .from(e)
    .where(and(eq(e.sourceType, "manuell"), eq(e.sourceId, entryId), isNull(e.reversesId), nichtStorniert));
  for (const alt of bisher)
    await post(tx, company, {
      date: alt.date,
      description: `Storno: ${alt.description}`,
      sourceType: "manuell",
      sourceId: entryId,
      reversesId: alt.id,
      lines: (await zeilen(tx, alt.id)).map(gegen),
    });
  const [buchung] = await tx
    .select({ date: e.date, description: e.description, kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(eq(e.id, entryId), nichtStorniert));
  if (!buchung || (await gesellschafterRolle(tx, partnerNumber)) !== "teilhafter") return;
  const privat = (await zeilen(tx, entryId)).filter((z) => teilhafterKonto(buchung.kontenrahmen, z.account) !== z.account);
  if (privat.length === 0) return;
  await post(tx, company, {
    date: buchung.date,
    description: `Kommanditist: ${buchung.description}`,
    sourceType: "manuell",
    sourceId: entryId,
    gbrPartnerNumber: partnerNumber,
    kontenUnveraendert: true,
    lines: [...privat.map((z) => ({ ...z, account: teilhafterKonto(buchung.kontenrahmen, z.account) })), ...privat.map(gegen)],
  });
}

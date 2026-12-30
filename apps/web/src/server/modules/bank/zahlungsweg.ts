import { isPersonengesellschaft, addDays, type Cents, documentOpen, skontoOffer } from "@haben/core";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { db, schema } from "../../db/index.ts";
import { belegZahlungsangaben, belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { darlehenAuszahlungen, posten, postenBewegungen } from "../../db/openbuch/posten.ts";
import { paidByTarget } from "../rechnungen/index.ts";
import { listGbrPartners, loadCompany } from "../stammdaten/index.ts";
import { anlagenUnter } from "./barzahlung.ts";
import { belegzahlungMoeglich } from "./beleg-bezahlen.ts";
import { transferCandidates } from "./ueberweisbar.ts";
import { type Zahlungsangaben, zahlungsangabenZu } from "./zahlungsangaben.ts";

/* Was der Beleg und die Übersicht über seine Zahlung wissen: Angaben, laufendes Skonto, ausbleibende Abbuchung */

/** So lange nach dem angekündigten Tag darf eine Abbuchung noch kommen */
const ABBUCHUNG_FEHLT_NACH_TAGEN = 7;

export interface SpaetereZahlung {
  id: string;
  weg: "kasse" | "privat" | "posten" | "darlehen";
  /** Name des Postens oder Darlehens, das bezahlt hat */
  ueber: string | null;
  date: string;
  amount: Cents;
  /** Nummer der Zeile im Kassenbuch */
  cashNumber: number | null;
}

export interface Zahlungsweg {
  angaben: Pick<Zahlungsangaben, "abbuchung" | "abbuchungAm" | "mandat" | "iban" | "skonto">;
  /** Skonto, das heute noch läuft und sich ausbuchen lässt */
  skonto: { percent: number; until: string; amount: Cents; payable: Cents } | null;
  abbuchungFehlt: boolean;
  /** Offener Betrag, wenn sich eine Zahlung bar oder privat erfassen lässt */
  erfassen: { offen: Cents; gbrPartners: Awaited<ReturnType<typeof listGbrPartners>> | null } | null;
  spaeter: SpaetereZahlung[];
  /** Anlagegut: für den Hinweis zu Barzahlungen über 10.000 € */
  anlage: boolean;
}

const OHNE: Zahlungsweg["angaben"] = { abbuchung: false, abbuchungAm: null, mandat: "", iban: "", skonto: null };

/** Bar oder privat erfasste Zahlungen, die noch gelten */
async function spaetereZahlungen(documentId: string): Promise<SpaetereZahlung[]> {
  const b = belegzahlungen;
  const rows = await db
    .select({
      ...{ id: b.id, weg: b.weg, date: b.date, amount: b.amount, cashNumber: schema.cashEntries.number },
      ueber: sql<string | null>`coalesce(${posten.bezeichnung}, ${schema.loans.name})`,
    })
    .from(b)
    .leftJoin(schema.cashEntries, eq(schema.cashEntries.id, b.cashEntryId))
    .leftJoin(postenBewegungen, eq(postenBewegungen.belegzahlungId, b.id))
    .leftJoin(posten, eq(posten.id, postenBewegungen.postenId))
    .leftJoin(darlehenAuszahlungen, eq(darlehenAuszahlungen.belegzahlungId, b.id))
    .leftJoin(schema.loans, eq(schema.loans.id, darlehenAuszahlungen.loanId))
    .where(and(eq(b.documentId, documentId), isNull(b.reversesId), sql`not exists (select 1 from openbuch_belegzahlungen r where r.reverses_id = ${b.id})`))
    .orderBy(b.date, b.createdAt);
  return rows.map((r) => ({ ...r, amount: -r.amount }));
}

/** Ohne `ids` für alle offenen Belege */
async function laufendesSkonto(ids: string[] | undefined, heute: string) {
  return (await transferCandidates(ids)).flatMap((c) => {
    const angebot = c.documentDate ? skontoOffer(c.skontoTerms, c.documentDate, heute, c.open) : null;
    return angebot ? [{ c, skonto: { percent: angebot.term.percent, until: angebot.until, amount: angebot.amount, payable: c.open - angebot.amount } }] : [];
  });
}

const fehltSeit = (heute: string) => addDays(heute, -ABBUCHUNG_FEHLT_NACH_TAGEN);

export async function zahlungswegAmBeleg(documentId: string, heute: string): Promise<Zahlungsweg> {
  const angaben = (await zahlungsangabenZu([documentId])).get(documentId);
  const erfassen = await belegzahlungMoeglich(documentId);
  const { rechtsform } = await loadCompany();
  const [laufend] = await laufendesSkonto([documentId], heute);
  return {
    angaben: angaben ? { ...OHNE, ...angaben } : OHNE,
    skonto: laufend?.skonto ?? null,
    abbuchungFehlt: erfassen !== null && Boolean(angaben?.abbuchungAm && angaben.abbuchungAm < fehltSeit(heute)),
    erfassen: erfassen && { ...erfassen, gbrPartners: isPersonengesellschaft(rechtsform) ? await listGbrPartners() : null },
    spaeter: await spaetereZahlungen(documentId),
    anlage: (await anlagenUnter(db, [documentId])).size > 0,
  };
}

export interface Zahlungshinweise {
  /** Offene Belege mit laufendem Skonto, die kürzeste Frist zuerst */
  skonto: { id: string; lieferant: string; bis: string; spart: Cents }[];
  /** Angekündigte Abbuchungen, die seit über sieben Tagen fehlen */
  abbuchungen: { id: string; lieferant: string; am: string; offen: Cents }[];
}

export async function zahlungshinweise(heute: string): Promise<Zahlungshinweise> {
  const skonto = (await laufendesSkonto(undefined, heute))
    .map(({ c, skonto: s }) => ({ id: c.documentId, lieferant: c.supplierName, bis: s.until, spart: s.amount }))
    .sort((a, b) => a.bis.localeCompare(b.bis));
  const a = belegZahlungsangaben;
  const d = schema.documents;
  const angekuendigt = await db
    .select({ id: d.id, lieferant: d.supplierName, am: a.abbuchungAm, gross: d.gross })
    .from(a)
    .innerJoin(d, eq(d.id, a.documentId))
    .where(and(eq(a.abbuchung, true), lt(a.abbuchungAm, fehltSeit(heute)), eq(d.status, "gebucht"), eq(d.payment, "bank"), documentNotCancelled()));
  const bezahlt = await paidByTarget(
    "document_id",
    angekuendigt.map((z) => z.id),
  );
  const abbuchungen = angekuendigt
    .map(({ gross, am, ...z }) => ({ ...z, am: am!, offen: -documentOpen(gross, bezahlt.get(z.id) ?? 0) }))
    .filter((z) => z.offen > 0)
    .sort((x, y) => x.am.localeCompare(y.am));
  return { skonto, abbuchungen };
}

/** Tag der angekündigten Abbuchung je Beleg, für die Liquiditätsvorschau */
export async function abbuchungstage(ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const a = belegZahlungsangaben;
  const rows = await db
    .select({ id: a.documentId, am: a.abbuchungAm })
    .from(a)
    .where(and(inArray(a.documentId, [...ids]), eq(a.abbuchung, true)));
  return new Map(rows.flatMap((r) => (r.am ? [[r.id, r.am] as const] : [])));
}

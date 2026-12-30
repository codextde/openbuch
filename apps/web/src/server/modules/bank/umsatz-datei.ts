import { toCsv, type Cents } from "@haben/core";
import { companyFilename } from "@haben/dokumente";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { xlsx, type XlsxSpalte, type XlsxWert } from "../../xlsx.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { listTransactions, UMSATZ_LISTENLIMIT, type UmsatzSuche } from "./transaction-list.ts";
import { umsatzauswahl } from "./umsatzauswahl.ts";
import { STANDARD_SORTIERUNG, type UmsatzSortierung } from "./umsatzliste.ts";

/* Die gefilterte Umsatzliste der Bankseite als CSV oder Excel, ohne ihre Grenze von 500 */

type Konten = Parameters<typeof umsatzauswahl>[0];
type Filter = Parameters<typeof umsatzauswahl>[1];
type Umsatz = Awaited<ReturnType<typeof listTransactions>>[number];

/** Seite für Seite, damit die Datei alle Treffer hat; „Mit Vorschlag“ rechnet die Seite aus und endet an ihrer Grenze */
async function umsaetze(konten: Konten, filter: Filter, suche: UmsatzSuche, sortierung: UmsatzSortierung): Promise<Umsatz[]> {
  if (filter === "vorschlag") return umsatzauswahl(konten, filter, suche, sortierung);
  const ids = konten.map((k) => k.id);
  const alle: Umsatz[] = [];
  // let: nächste Seite, bis eine nicht mehr voll ist
  let seite: Umsatz[];
  do {
    seite = await listTransactions(ids, filter, suche, sortierung, alle.length);
    alle.push(...seite);
  } while (seite.length === UMSATZ_LISTENLIMIT);
  return alle;
}

type Zusatz = { id: string; wertstellung: string | null; belege: string | null };

/** Wertstellung und die Nummern der Rechnungen und Belege je Umsatz, ohne aufgehobene Zuordnungen */
async function zusaetze(ids: readonly string[]): Promise<Map<string, Zusatz>> {
  if (ids.length === 0) return new Map();
  const rows = await db.execute<Zusatz>(sql`
    select b.id, b.value_date::text as wertstellung, (
      select string_agg(distinct coalesce(i.number, d.invoice_number, d.filename), ', ')
      from allocations a left join invoices i on i.id = a.invoice_id left join documents d on d.id = a.document_id
      where a.transaction_id = b.id and a.reverses_id is null and not exists (select 1 from allocations r where r.reverses_id = a.id)
    ) as belege
    from bank_transactions b where b.id = any(${sql.param(ids)}::uuid[])`);
  return new Map([...rows].map((r) => [r.id, r]));
}

const SPALTEN: XlsxSpalte[] = [
  { titel: "Konto", art: "text", breite: 24 },
  { titel: "Buchungsdatum", art: "datum", breite: 14 },
  { titel: "Wertstellung", art: "datum", breite: 14 },
  { titel: "Betrag", art: "betrag", breite: 13 },
  { titel: "Währung", art: "text", breite: 9 },
  { titel: "Name", art: "text", breite: 30 },
  { titel: "IBAN", art: "text", breite: 26 },
  { titel: "Verwendungszweck", art: "text", breite: 60 },
  { titel: "Umsatzart", art: "text", breite: 18 },
  { titel: "Referenz", art: "text", breite: 24 },
  { titel: "Zugeordnet zu", art: "text", breite: 28 },
  { titel: "Nicht zugeordnet", art: "betrag", breite: 16 },
];

export interface UmsatzDateiAuswahl {
  konten: (Konten[number] & { name: string })[];
  filter: Filter;
  suche: UmsatzSuche;
  sortierung?: UmsatzSortierung;
}

export async function umsatzDatei(format: "csv" | "xlsx", { konten, filter, suche, sortierung = STANDARD_SORTIERUNG }: UmsatzDateiAuswahl, heute: string) {
  const zeilen = konten.length > 0 ? await umsaetze(konten, filter, suche, sortierung) : [];
  const zusatz = await zusaetze(zeilen.map((z) => z.id));
  const namen = new Map(konten.map((k) => [k.id, k.name]));
  const werte = zeilen.map((z): XlsxWert[] => [
    namen.get(z.bankAccountId) ?? "",
    z.bookingDate,
    zusatz.get(z.id)?.wertstellung ?? null,
    z.amount satisfies Cents,
    z.currency,
    z.counterpartyName,
    z.counterpartyIban,
    z.purpose,
    z.type,
    z.bankReference,
    zusatz.get(z.id)?.belege ?? "",
    z.open,
  ]);
  const { name: firma } = await loadCompany();
  const stamm = ["Umsaetze", ...(konten.length === 1 ? [konten[0]!.name] : []), heute].join("-").replaceAll(/[^\p{L}\p{N}-]+/gu, "-");
  if (format === "csv")
    return { format, filename: companyFilename(stamm, firma, format), csv: toCsv([SPALTEN.map((s) => s.titel), ...werte.map((w) => w.map((v) => v ?? ""))]) };
  return { format, filename: companyFilename(stamm, firma, "csv").replace(/csv$/, "xlsx"), xlsx: xlsx("Umsätze", SPALTEN, werte) };
}

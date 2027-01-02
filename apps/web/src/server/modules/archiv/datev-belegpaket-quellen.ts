import { kaeuferAnzeige } from "@haben/core";
import { xmlBytes } from "@haben/dokumente";
import { and, asc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db, schema } from "../../db/index.ts";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { inVorlageSql } from "../../db/vorlagegrundlage.ts";
import { generatedPdf } from "../../erzeugtes-pdf.ts";
import { fileSize, loadFile } from "../../storage.ts";
import { type BelegbildQuelle, belegbildQuellenImZeitraum, DATEV_BILDTYPEN } from "../auswertungen/index.ts";
import { weitereDateienVon } from "../belege/index.ts";
import { ledgerRangeDerFirma } from "../buchhaltung/index.ts";
import { EXTENSIONS } from "./export-paths.ts";
import { groupBy } from "./group-by.ts";

/*
 * Woher die Dateien des DATEV-Belegpakets kommen: zum Buchungsstapel die Quellen seiner Buchungen, ohne Stapel alle Belege
 * und Rechnungen mit Datum im Zeitraum, auch noch nicht gebuchte.
 */

export interface PaketBelegDatei {
  endung: string;
  bytes: number;
  /** Fehlt, wenn OpenBuch die Datei aus der Rechnung erzeugt */
  sha256?: string;
  laden: () => Promise<Uint8Array>;
}

export interface PaketBeleg extends BelegbildQuelle {
  datum: string;
  /** Rechnungs- oder Belegnummer, sonst leer */
  nummer: string;
  name: string;
  dateien: PaketBelegDatei[];
}

const nachArt = (quellen: readonly BelegbildQuelle[], art: BelegbildQuelle["art"]) => quellen.filter((q) => q.art === art).map((q) => q.id);

const datei = (mimeType: string, sha256: string, bytes: number): PaketBelegDatei => ({
  endung: EXTENSIONS[mimeType] ?? "bin",
  bytes,
  sha256,
  laden: async () => new Uint8Array(await loadFile(sha256)),
});

const GLEICHZEITIG = 20;

/** Größen abgelegter PDFs, sie stehen in keiner Tabelle. Eine fehlende oder nicht lesbare Datei zählt 0 und fällt beim Packen auf */
async function dateigroessen(hashes: readonly string[]): Promise<Map<string, number>> {
  const groessen = new Map<string, number>();
  const offen = hashes.values();
  const abarbeiten = async () => {
    for (const sha256 of offen) groessen.set(sha256, (await fileSize(sha256).catch(() => null)) ?? 0);
  };
  await Promise.all(Array.from({ length: GLEICHZEITIG }, abarbeiten));
  return groessen;
}

async function rechnungen(ids: string[]): Promise<Omit<PaketBeleg, "art">[]> {
  if (ids.length === 0) return [];
  const { invoices } = schema;
  const zeilen = await db
    .select({
      id: invoices.id,
      datum: invoices.issueDate,
      nummer: invoices.number,
      buyer: invoices.buyer,
      format: invoices.format,
      sha256: invoices.pdfSha256,
      xmlSha256: invoices.xmlFileSha256,
      pdfBytes: sql<number | null>`octet_length(${invoices.pdf})`,
      xmlBytes: sql<number | null>`octet_length(${invoices.xml})`,
    })
    .from(invoices)
    .where(inArray(invoices.id, ids));
  const abgelegt = await dateigroessen(zeilen.flatMap((r) => [...(r.pdfBytes === null && r.sha256 ? [r.sha256] : []), ...(r.xmlSha256 ? [r.xmlSha256] : [])]));
  return zeilen.map((r) => {
    const pdfLaden = async () => {
      const [zeile] = await db.select({ pdf: invoices.pdf, sha256: invoices.pdfSha256 }).from(invoices).where(eq(invoices.id, r.id));
      const pdf = zeile && (await generatedPdf(zeile.pdf, zeile.sha256));
      if (!pdf) throw new Error("PDF fehlt");
      return new Uint8Array(pdf);
    };
    const xmlLaden = async () => {
      const [zeile] = await db.select({ xml: invoices.xml }).from(invoices).where(eq(invoices.id, r.id));
      return xmlBytes(zeile?.xml ?? "");
    };
    const pdfBytes = r.pdfBytes ?? (r.sha256 ? abgelegt.get(r.sha256)! : null);
    return {
      id: r.id,
      datum: r.datum,
      nummer: r.nummer ?? "",
      name: kaeuferAnzeige(r.buyer),
      dateien: [
        ...(pdfBytes === null ? [] : [{ endung: "pdf", bytes: Number(pdfBytes), laden: pdfLaden }]),
        // Ohne PDF ist die XML-Datei selbst das Original (#4203); im ZUGFeRD-PDF steckt das XML schon
        ...(r.xmlSha256 ? [datei("application/xml", r.xmlSha256, abgelegt.get(r.xmlSha256)!)] : []),
        ...(r.xmlBytes && r.format !== "zugferd" && !r.xmlSha256 ? [{ endung: "xml", bytes: Number(r.xmlBytes), laden: xmlLaden }] : []),
      ],
    };
  });
}

const belegTag = sql<string>`coalesce(${schema.documents.documentDate}, (${schema.documents.uploadedAt} at time zone 'Europe/Berlin')::date)::text`;

async function belege(ids: string[]): Promise<Omit<PaketBeleg, "art">[]> {
  if (ids.length === 0) return [];
  const { documents } = schema;
  const zeilen = await db
    .select({
      id: documents.id,
      datum: belegTag,
      nummer: documents.invoiceNumber,
      name: documents.supplierName,
      filename: documents.filename,
      sha256: documents.sha256,
      mimeType: documents.mimeType,
      size: documents.size,
    })
    .from(documents)
    .where(inArray(documents.id, ids));
  const weitere = groupBy(await weitereDateienVon(ids), (d) => d.documentId);
  return zeilen.map((d) => ({
    id: d.id,
    datum: d.datum,
    nummer: d.nummer,
    name: d.name || d.filename,
    dateien: [d, ...(weitere.get(d.id) ?? [])].map(({ mimeType, sha256, size }) => datei(mimeType, sha256, size)),
  }));
}

async function direktbuchungen(ids: string[]): Promise<Omit<PaketBeleg, "art">[]> {
  if (ids.length === 0) return [];
  const { allocationFiles, allocations, bankTransactions } = schema;
  const zeilen = await db
    .select({
      id: allocations.id,
      datum: bankTransactions.bookingDate,
      filename: allocationFiles.filename,
      sha256: allocationFiles.sha256,
      size: allocationFiles.size,
    })
    .from(allocationFiles)
    .innerJoin(allocations, eq(allocations.id, allocationFiles.allocationId))
    .innerJoin(bankTransactions, eq(bankTransactions.id, allocations.transactionId))
    .where(inArray(allocations.id, ids))
    .orderBy(asc(allocationFiles.createdAt));
  return ids.flatMap((id) => {
    const eigene = zeilen.filter((z) => z.id === id);
    const [erste] = eigene;
    if (!erste) return [];
    return [{ id, datum: erste.datum, nummer: "", name: erste.filename, dateien: eigene.map((z) => datei("application/pdf", z.sha256, z.size)) }];
  });
}

async function kassenzeilen(ids: string[]): Promise<Omit<PaketBeleg, "art">[]> {
  if (ids.length === 0) return [];
  const { cashEntryFiles, cashEntries } = schema;
  const zeilen = await db
    .select({
      id: cashEntries.id,
      datum: cashEntries.date,
      nummer: cashEntries.number,
      text: cashEntries.text,
      sha256: cashEntryFiles.sha256,
      mimeType: cashEntryFiles.mimeType,
      size: cashEntryFiles.size,
    })
    .from(cashEntryFiles)
    .innerJoin(cashEntries, eq(cashEntries.id, cashEntryFiles.cashEntryId))
    .where(inArray(cashEntries.id, ids))
    .orderBy(asc(cashEntryFiles.createdAt));
  return ids.flatMap((id) => {
    const eigene = zeilen.filter((z) => z.id === id);
    const [erste] = eigene;
    if (!erste) return [];
    return [{ id, datum: erste.datum, nummer: `Kasse-${erste.nummer}`, name: erste.text, dateien: eigene.map((z) => datei(z.mimeType, z.sha256, z.size)) }];
  });
}

/** Zum Stapel: nur Quellen mit Buchung im Zeitraum. Direktbuchungen und Kassenzeilen ohne Datei fallen weg, sie haben nie eine */
async function zumStapel(year: number, zeitraum: string | undefined, nachbuchungen: boolean) {
  return belegbildQuellenImZeitraum(year, zeitraum, nachbuchungen);
}

/** Ohne Stapel: alles mit Datum im Zeitraum außer Entwürfen, Abgelegtem, Verträgen und Storniertem */
const ohneStapel = async (year: number, zeitraum: string | undefined) => belegquellen(await ledgerRangeDerFirma(year, zeitraum));

/** `erfasstAb`: nur, was seit diesem Tag nach OpenBuch kam; bei Rechnungen zählt, wann der Entwurf entstand */
export async function belegquellen({ from, to, erfasstAb }: { from: string; to: string; erfasstAb?: string }): Promise<BelegbildQuelle[]> {
  const seit = (spalte: PgColumn) => (erfasstAb ? sql`(${spalte} at time zone 'Europe/Berlin')::date >= ${erfasstAb}::date` : undefined);
  const { invoices, documents, allocations, allocationFiles, bankTransactions, cashEntries, cashEntryFiles } = schema;
  const [r, b, d, k] = await Promise.all([
    db
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.status, "final"), gte(invoices.issueDate, from), lt(invoices.issueDate, to), seit(invoices.createdAt))),
    db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          sql`${belegTag}::date >= ${from}::date and ${belegTag}::date < ${to}::date`,
          isNull(documents.abgelegtAm),
          documentNotCancelled(),
          sql`not ${inVorlageSql(documents)}`,
          seit(documents.uploadedAt),
        ),
      ),
    db
      .selectDistinct({ id: allocations.id })
      .from(allocationFiles)
      .innerJoin(allocations, eq(allocations.id, allocationFiles.allocationId))
      .innerJoin(bankTransactions, eq(bankTransactions.id, allocations.transactionId))
      .where(and(gte(bankTransactions.bookingDate, from), lt(bankTransactions.bookingDate, to), seit(allocationFiles.createdAt))),
    db
      .selectDistinct({ id: cashEntries.id })
      .from(cashEntryFiles)
      .innerJoin(cashEntries, eq(cashEntries.id, cashEntryFiles.cashEntryId))
      .where(and(gte(cashEntries.date, from), lt(cashEntries.date, to), seit(cashEntryFiles.createdAt))),
  ]);
  const quellen = (zeilen: { id: string }[], art: BelegbildQuelle["art"]) => zeilen.map(({ id }) => ({ id, art }));
  return [...quellen(r, "rechnung"), ...quellen(b, "beleg"), ...quellen(d, "direktbuchung"), ...quellen(k, "kasse")];
}

export interface PaketAuswahl {
  year: number;
  /** „m3“, „q1“ oder nichts für das ganze Jahr */
  zeitraum?: string | undefined;
  /** `stapel`: Bilder zu den Buchungen, `vorschlag`: alle Belege mit Rechnungsdaten, ohne Stapel */
  modus: "stapel" | "vorschlag";
  nachbuchungen?: boolean | undefined;
  /** Lässt alles andere weg, bevor Dateien und Größen gelesen werden */
  nur?: (quelle: BelegbildQuelle) => boolean;
}

export async function paketBelege({ year, zeitraum, modus, nachbuchungen = false, nur }: PaketAuswahl): Promise<PaketBeleg[]> {
  const alle = modus === "stapel" ? await zumStapel(year, zeitraum, nachbuchungen) : await ohneStapel(year, zeitraum);
  const quellen = nur ? alle.filter(nur) : alle;
  const gelesen = await Promise.all([
    rechnungen(nachArt(quellen, "rechnung")).then((z) => z.map((b): PaketBeleg => ({ ...b, art: "rechnung" }))),
    belege(nachArt(quellen, "beleg")).then((z) => z.map((b): PaketBeleg => ({ ...b, art: "beleg" }))),
    direktbuchungen(nachArt(quellen, "direktbuchung")).then((z) => z.map((b): PaketBeleg => ({ ...b, art: "direktbuchung" }))),
    kassenzeilen(nachArt(quellen, "kasse")).then((z) => z.map((b): PaketBeleg => ({ ...b, art: "kasse" }))),
  ]);
  return gelesen.flat().sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id));
}

export const nimmtDatevAn = (endung: string) => DATEV_BILDTYPEN.some((typ) => EXTENSIONS[typ] === endung);

import {
  ausgewiesenesSvBrutto,
  berichtCsv,
  type JournalAbgleich,
  type Kontenrahmen,
  LOHN_KONTEN,
  LOHN_KONTO_NAMEN,
  lohnjournal,
  lohnjournalBericht,
  type LohnjournalDaten,
  monatsname,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { formatDate } from "../../../../lib/format.ts";
import { db, schema } from "../../../db/index.ts";
import { listCostCenters } from "../../kostenstellen/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { ladeLohndaten } from "../lohndaten.ts";

/* Lohnjournal eines Monats oder Jahres (docs/lohn-journal.md); gerechnet wird in @haben/core (openbuch/lohn-journal.ts) */

const { payslips: p, payslipCancellations: storno, journalEntries: e, journalLines: l } = schema;

/** Gültige Abrechnungen im Zeitraum, auch Entwürfe; stornierte nicht */
const abrechnungenIm = (jahr: number, monat: number | null) =>
  db
    .select({ p })
    .from(p)
    .leftJoin(storno, eq(storno.payslipId, p.id))
    .where(and(eq(p.year, jahr), monat === null ? undefined : eq(p.month, monat), isNull(storno.id)))
    .orderBy(asc(p.month), asc(p.createdAt))
    .then((zeilen) => zeilen.map((z) => z.p));

/** Was zu den Abrechnungen auf den drei Verbindlichkeiten gebucht ist (Haben − Soll) */
async function gebucht(ids: readonly string[], kontenrahmen: Kontenrahmen): Promise<ReadonlyMap<string, number>> {
  if (ids.length === 0) return new Map();
  const zeilen = await db
    .select({ konto: l.account, betrag: sql<number>`sum(${l.credit} - ${l.debit})`.mapWith(Number) })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(and(eq(e.sourceType, "lohn"), inArray(e.sourceId, [...ids]), isNull(e.reversesId), eq(e.kontenrahmen, kontenrahmen)))
    .groupBy(l.account);
  return new Map(zeilen.map((z) => [z.konto, z.betrag]));
}

/** Kostenstelle, mit der jede Abrechnung gebucht ist; leer ohne. Spätere Änderungen an den Lohndaten ändern sie nicht */
async function gebuchteKostenstellen(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const zeilen = await db
    .select({ id: e.sourceId, kost1: sql<string>`coalesce(max(${l.kost1}), '')` })
    .from(l)
    .innerJoin(e, eq(e.id, l.entryId))
    .where(and(eq(e.sourceType, "lohn"), inArray(e.sourceId, [...ids]), isNull(e.reversesId)))
    .groupBy(e.sourceId);
  return new Map(zeilen.map((z) => [z.id!, z.kost1]));
}

/** `employeeIds`: wessen Lohn darin steht, für das Protokoll der Zugriffe (personalakte/zugriff.ts) */
export async function lohnjournalSeite(jahr: number, monat: number | null): Promise<LohnjournalDaten & { employeeIds: string[] }> {
  const alle = await abrechnungenIm(jahr, monat);
  const fertig = alle.filter((a) => a.lockedAt);
  const ids = [...new Set(alle.map((a) => a.employeeId))];
  const [company, stellen, daten, personen] = await Promise.all([
    loadCompany(),
    listCostCenters(),
    ladeLohndaten(db, ids),
    ids.length === 0 ? [] : db.select().from(schema.employees).where(inArray(schema.employees.id, ids)),
  ]);
  const zeile = new Map(personen.map((x) => [x.id, x]));
  const kostenstellen = await gebuchteKostenstellen(fertig.map((a) => a.id));
  const journal = lohnjournal(
    fertig.map((a) => ({
      ...a,
      personalnummer: a.mitarbeiter.personalnummer,
      name: `${a.mitarbeiter.nachname}, ${a.mitarbeiter.vorname}`,
      jahr: a.year,
      monat: a.month,
      svBrutto: ausgewiesenesSvBrutto({ jahr: a.year, monat: a.month, svBrutto: a.svBrutto, lohn: a.mitarbeiter.lohn }),
      // Ohne Buchung, etwa bei 0 €, die aus den Lohndaten des Monats
      kostenstelle: kostenstellen.get(a.id) ?? daten.imMonat(zeile.get(a.employeeId)!, a.year, a.month).kostenstelle,
    })),
  );
  const { kontenrahmen } = company;
  const k = LOHN_KONTEN[kontenrahmen];
  const buch = await gebucht(
    fertig.map((a) => a.id),
    kontenrahmen,
  );
  const abgleich = (konto: string, abrechnungen: number): JournalAbgleich => ({
    konto,
    name: LOHN_KONTO_NAMEN[kontenrahmen][konto]!,
    abrechnungen,
    gebucht: buch.get(konto) ?? 0,
  });
  const v = journal.verbindlichkeiten;
  return {
    jahr,
    monat,
    firma: company.name,
    employeeIds: [...new Set(fertig.map((a) => a.employeeId))],
    journal,
    kostenstellen: Object.fromEntries(stellen.filter((s) => s.dimension === "kost1").map((s) => [s.code, s.name])),
    abgleich: fertig.length === 0 ? [] : [abgleich(k.verbLohn, v.lohn), abgleich(k.verbLohnsteuer, v.lohnsteuer), abgleich(k.verbSv, v.sv)],
    entwuerfe: alle
      .filter((a) => !a.lockedAt)
      .map((a) => `${a.mitarbeiter.vorname} ${a.mitarbeiter.nachname}${monat === null ? ` (${monatsname(a.year, a.month)})` : ""}`),
  };
}

export async function lohnjournalDatei(jahr: number, monat: number | null, format: "pdf" | "csv", heute: string) {
  const { employeeIds, ...seite } = await lohnjournalSeite(jahr, monat);
  const bericht = lohnjournalBericht(seite, formatDate(heute));
  const zeitraum = monat === null ? String(jahr) : `${jahr}-${String(monat).padStart(2, "0")}`;
  const filename = companyFilename(`Lohnjournal-${zeitraum}`, bericht.firma, format);
  return format === "csv"
    ? { format, filename, employeeIds, csv: berichtCsv(bericht) }
    : { format, filename, employeeIds, pdf: await buildBerichtPdf(bericht, heute) };
}

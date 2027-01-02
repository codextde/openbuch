import { istOss, leistungsdatum, ossLand } from "@haben/core";
import type { DatevZusatz } from "@haben/import";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { originalSha256 } from "../../db/invoice-original.ts";
import { datevBuchungstexte } from "../../db/openbuch/datev.ts";
import { ossBareinnahmen, ossEinnahmen } from "../../db/openbuch/oss.ts";
import { ledgerRangeDerFirma } from "../buchhaltung/index.ts";
import { DatevExportError } from "./datev-fehler.ts";
import { datevNachbuchungen } from "./datev-stand.ts";

/*
 * Was der Buchungsstapel über das Journal hinaus nennt: das Belegbild, das Leistungsdatum, die USt-IdNr. des Kunden und
 * den eigenen Buchungstext. Alles hängt an der Quelle der Buchung.
 */

type Buchung = Pick<typeof schema.journalEntries.$inferSelect, "sourceType" | "sourceId">;

/** Welche Tabelle hinter der Quelle einer Buchung Dateien hat; Zahlungen auf Rechnungen und Belege haben keine eigenen */
export type BelegbildArt = "rechnung" | "beleg" | "direktbuchung" | "kasse";

const BILD_ART: Partial<Record<Buchung["sourceType"], BelegbildArt>> = {
  invoice: "rechnung",
  document: "beleg",
  freigabe: "beleg",
  allocation: "direktbuchung",
  kasse: "kasse",
};

export interface BelegbildQuelle {
  /** Kennung der Quelle, zugleich die GUID in DATEV: Sie bleibt bei jedem Export und nach einem Restore gleich */
  id: string;
  art: BelegbildArt;
}

const ohneDoppelte = (quellen: readonly BelegbildQuelle[]) => [...new Map(quellen.map((q) => [q.id, q])).values()];

export const belegbildQuellen = (buchungen: readonly Buchung[]): BelegbildQuelle[] =>
  ohneDoppelte(
    buchungen.flatMap((b) => {
      const art = BILD_ART[b.sourceType];
      return art ? [{ id: b.sourceId, art }] : [];
    }),
  );

/** Quellen der Buchungen eines Zeitraums, in der Reihenfolge ihres Buchungstags */
export async function belegbildQuellenImZeitraum(year: number, zeitraum: string | undefined, nachbuchungen: boolean) {
  const { id, date, sourceType, sourceId, createdAt } = schema.journalEntries;
  const { from, to } = await ledgerRangeDerFirma(year, zeitraum);
  const zeilen = await db
    .select({ id, date, sourceType, sourceId })
    .from(schema.journalEntries)
    .where(and(gte(date, from), lt(date, to)))
    .orderBy(asc(date), asc(createdAt), asc(id));
  const nur = nachbuchungen ? new Set((await datevNachbuchungen(year, zeitraum)).map((b) => b.id)) : null;
  return belegbildQuellen(nur ? zeilen.filter((z) => nur.has(z.id)) : zeilen);
}

const ids = (quellen: readonly BelegbildQuelle[], art: BelegbildArt) => quellen.filter((q) => q.art === art).map((q) => q.id);

/** Was DATEV als Belegbild annimmt (Dok.-Nr. 1071558); WebP und HEIC nicht */
export const DATEV_BILDTYPEN = ["application/pdf", "image/jpeg", "image/png", "application/xml", "text/xml"];

/** Quellen mit mindestens einer Datei, die DATEV annimmt; ob sie lesbar ist, zeigt sich erst beim Packen */
export async function quellenMitDatei(quellen: readonly BelegbildQuelle[]): Promise<Set<string>> {
  const { invoices, documents, allocationFiles, cashEntryFiles } = schema;
  const zeilen = await Promise.all([
    ids(quellen, "beleg").length
      ? db
          .select({ id: documents.id })
          .from(documents)
          .where(and(inArray(documents.id, ids(quellen, "beleg")), inArray(documents.mimeType, DATEV_BILDTYPEN)))
      : [],
    ids(quellen, "rechnung").length
      ? db
          .select({ id: invoices.id })
          .from(invoices)
          .where(sql`${inArray(invoices.id, ids(quellen, "rechnung"))} and (${invoices.pdf} is not null or ${originalSha256} is not null)`)
      : [],
    ids(quellen, "direktbuchung").length
      ? db
          .selectDistinct({ id: allocationFiles.allocationId })
          .from(allocationFiles)
          .where(inArray(allocationFiles.allocationId, ids(quellen, "direktbuchung")))
      : [],
    ids(quellen, "kasse").length
      ? db
          .selectDistinct({ id: cashEntryFiles.cashEntryId })
          .from(cashEntryFiles)
          .where(and(inArray(cashEntryFiles.cashEntryId, ids(quellen, "kasse")), inArray(cashEntryFiles.mimeType, DATEV_BILDTYPEN)))
      : [],
  ]);
  return new Set(zeilen.flat().map((z) => z.id));
}

export interface ZusatzWahl {
  leistungsdatum: boolean;
  ustId: boolean;
  /** Nur zusammen mit dem Belegpaket: Ein Verweis ohne Bild in DATEV ließe sich dort nicht öffnen. Eine Menge nennt die Quellen mit Bild */
  belege: boolean | ReadonlySet<string>;
}

/** Zusatzangaben je Quelle; Zahlungen bekommen keine */
export async function datevZusaetze(buchungen: readonly Buchung[], wahl: ZusatzWahl): Promise<Map<string, DatevZusatz>> {
  const quellen = belegbildQuellen(buchungen);
  const mitBild = wahl.belege === true ? await quellenMitDatei(quellen) : wahl.belege || new Set<string>();
  const { invoices, documents } = schema;
  const rechnungen = ids(quellen, "rechnung");
  const belege = ids(quellen, "beleg");
  const direkt = ids(quellen, "direktbuchung");
  const kasse = ids(quellen, "kasse");
  const { allocations, cashEntries } = schema;
  const [rechnungszeilen, belegzeilen, osszeilen, ossBar] = await Promise.all([
    rechnungen.length
      ? db
          .select({
            id: invoices.id,
            datum: invoices.issueDate,
            tag: invoices.serviceDate,
            von: invoices.serviceFrom,
            bis: invoices.serviceTo,
            buyer: invoices.buyer,
            behandlung: invoices.taxTreatment,
            details: invoices.taxDetails,
            einzigerSatz: sql<number | null>`(select case when count(*) = 1 then min(t.rate) end from invoice_taxes t where t.invoice_id = invoices.id)`,
          })
          .from(invoices)
          .where(inArray(invoices.id, rechnungen))
      : [],
    belege.length
      ? db
          .select({
            id: documents.id,
            datum: documents.documentDate,
            von: documents.serviceFrom,
            bis: documents.serviceTo,
            text: datevBuchungstexte.buchungstext,
          })
          .from(documents)
          .leftJoin(datevBuchungstexte, eq(datevBuchungstexte.id, documents.id))
          .where(inArray(documents.id, belege))
      : [],
    direkt.length
      ? db
          .select({ id: allocations.id, land: ossEinnahmen.land, satz: allocations.taxRate, tag: ossEinnahmen.leistungstag })
          .from(allocations)
          .innerJoin(ossEinnahmen, eq(ossEinnahmen.allocationId, sql`coalesce(${allocations.reversesId}, ${allocations.id})`))
          .where(inArray(allocations.id, direkt))
      : [],
    kasse.length
      ? db
          .select({ id: cashEntries.id, land: ossBareinnahmen.land, satz: cashEntries.taxRate, tag: ossBareinnahmen.leistungstag })
          .from(cashEntries)
          .innerJoin(ossBareinnahmen, eq(ossBareinnahmen.cashEntryId, sql`coalesce(${cashEntries.reversesId}, ${cashEntries.id})`))
          .where(inArray(cashEntries.id, kasse))
      : [],
  ]);
  const zusatz = new Map<string, DatevZusatz>(quellen.filter((q) => mitBild.has(q.id)).map((q) => [q.id, { belegGuid: q.id }]));
  const ergaenze = (id: string, werte: DatevZusatz) => zusatz.set(id, { ...zusatz.get(id), ...werte });
  for (const r of rechnungszeilen) {
    ergaenze(r.id, {
      leistungsdatum: wahl.leistungsdatum ? leistungsdatum({ belegdatum: r.datum, leistungVon: r.von, leistungBis: r.bis ?? r.tag }) : null,
      ustId: wahl.ustId && MIT_USTID.has(r.behandlung) ? r.buyer?.ustId || null : null,
      ...(istOss(r.behandlung) ? { euLand: ossLand(r.behandlung, r.details), euSatz: r.einzigerSatz } : {}),
    });
  }
  for (const o of [...osszeilen, ...ossBar]) ergaenze(o.id, { leistungsdatum: wahl.leistungsdatum ? o.tag : null, euLand: o.land, euSatz: o.satz });
  for (const b of belegzeilen) {
    ergaenze(b.id, {
      leistungsdatum: wahl.leistungsdatum && b.datum ? leistungsdatum({ belegdatum: b.datum, leistungVon: b.von, leistungBis: b.bis }) : null,
      buchungstext: b.text,
    });
  }
  return zusatz;
}

/** Umsätze der Zusammenfassenden Meldung (§ 18a UStG): Nur dort prüft die Kanzlei die Nummer des Kunden */
const MIT_USTID: ReadonlySet<string> = new Set(["reverse_charge", "ig_lieferung"]);

export const BUCHUNGSTEXT_HOECHSTENS = 60;

export async function kanzleiBuchungstext(documentId: string): Promise<string> {
  const [zeile] = await db.select({ text: datevBuchungstexte.buchungstext }).from(datevBuchungstexte).where(eq(datevBuchungstexte.id, documentId));
  return zeile?.text ?? "";
}

/** Auch nach dem Buchen änderbar: Der Text steht nur in der Datei für die Kanzlei, nicht im Journal */
export async function speichereKanzleiBuchungstext(actor: string, documentId: string, eingabe: string): Promise<void> {
  const text = eingabe.replace(/\s+/g, " ").trim();
  if (text.length > BUCHUNGSTEXT_HOECHSTENS) throw new DatevExportError(`Der Buchungstext hat höchstens ${BUCHUNGSTEXT_HOECHSTENS} Zeichen.`);
  await withActor(actor, async (tx) => {
    const [beleg] = await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, documentId));
    if (!beleg) throw new DatevExportError("Beleg nicht gefunden.");
    if (text === "") {
      await tx.delete(datevBuchungstexte).where(eq(datevBuchungstexte.id, documentId));
      return;
    }
    await tx
      .insert(datevBuchungstexte)
      .values({ id: documentId, buchungstext: text })
      .onConflictDoUpdate({ target: datevBuchungstexte.id, set: { buchungstext: text } });
  });
}

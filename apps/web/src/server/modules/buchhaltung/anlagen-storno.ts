import { wirtschaftsjahr } from "@haben/core";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { anlagenAfaStorno, anlagenAngaben, anlagenStorno } from "../../db/openbuch/anlagen.ts";
import { afaGilt } from "./anlagen-gueltig.ts";
import { type AssetRow, AssetUserError } from "./assets.ts";
import { postReversalOf } from "./gegenbuchung.ts";
import { vatPeriodsOf } from "./gemeldet.ts";
import { iabHerabsetzungen } from "./iab.ts";
import { openBooks } from "./ledger.ts";
import { loadCompany, wirtschaftsjahrDerFirma } from "../stammdaten/index.ts";
import { imBestand, nachtragGilt } from "./openbuch/anlagen-bestand.ts";
import { assertNoTripLogPosting } from "./trip-log-postings.ts";

/*
 * Gebuchte AfA zurücknehmen und Anlagen stornieren (§ 146 Abs. 4 AO, GoBD Rz. 107 ff.: nichts ändern, sondern gegenbuchen).
 * Die versiegelten Zeilen bleiben; jede Buchung bekommt eine Gegenbuchung an ihrem eigenen Tag, damit das Jahr und seine
 * Monate danach so stehen, als wäre sie nie gebucht. Ein abgeschlossenes Jahr lehnt post() ab.
 */

/** Buchungen der Anlage, die gelten: weder Gegenbuchung noch zurückgebucht, die älteste zuerst */
export async function geltendeAnlageBuchungen(tx: Tx, assetId: string, zeitraum?: { von: string; bis: string }) {
  const e = schema.journalEntries;
  return tx
    .select({ id: e.id, date: e.date })
    .from(e)
    .where(
      and(
        eq(e.sourceType, "asset"),
        eq(e.sourceId, assetId),
        isNull(e.reversesId),
        sql`not exists (select 1 from journal_entries g where g.reverses_id = "journal_entries"."id")`,
        zeitraum ? and(gte(e.date, zeitraum.von), lte(e.date, zeitraum.bis)) : undefined,
      ),
    )
    .orderBy(asc(e.date), asc(e.createdAt), asc(e.id));
}

/** Die gesperrte Anlage; storniert oder unbekannt lehnt sie ab */
async function geltendeAnlage(tx: Tx, id: string): Promise<AssetRow> {
  const [asset] = await tx.select().from(schema.assets).where(eq(schema.assets.id, id)).for("update");
  if (!asset) throw new AssetUserError("Anlage nicht gefunden.");
  const [gilt] = await tx
    .select({ id: schema.assets.id })
    .from(schema.assets)
    .where(and(eq(schema.assets.id, id), imBestand));
  if (!gilt) throw new AssetUserError("Die Anlage ist schon storniert.");
  return asset;
}

/** Geltende AfA-Zeilen der Anlage, das jüngste Jahr zuerst */
const gebuchteAfa = (tx: Tx, assetId: string) =>
  tx
    .select({ id: schema.assetDepreciations.id, year: schema.assetDepreciations.year })
    .from(schema.assetDepreciations)
    .where(and(eq(schema.assetDepreciations.assetId, assetId), afaGilt))
    .orderBy(desc(schema.assetDepreciations.year));

/** Was für das Jahr schon abgegeben ist und nach einer Rücknahme nicht mehr stimmt */
export async function abgegebenFuerAfa(q: Db | Tx, assetId: string, year: number): Promise<{ erklaerung: boolean; voranmeldung: boolean }> {
  const s = schema.annualSubmissions;
  const [erklaert] = await q
    .select({ id: s.id })
    .from(s)
    .where(and(eq(s.year, year), inArray(s.kind, ["send", "vermerk"]), eq(s.ok, true)))
    .limit(1);
  const { von, bis } = wirtschaftsjahrDerFirma(await loadCompany(q), year);
  const e = schema.journalEntries;
  const mitSteuer = await q
    .selectDistinct({ date: e.date })
    .from(e)
    .innerJoin(schema.journalLines, eq(schema.journalLines.entryId, e.id))
    .where(and(eq(e.sourceType, "asset"), eq(e.sourceId, assetId), gte(e.date, von), lte(e.date, bis), isNotNull(schema.journalLines.taxCode)));
  const r = schema.vatReturns;
  const gemeldet = mitSteuer.map(({ date }) => vatPeriodsOf(date)).map(({ year: jahr, months }) => and(eq(r.year, jahr), inArray(r.month, months)));
  const [voranmeldung] = gemeldet.length
    ? await q
        .select({ id: r.id })
        .from(r)
        .where(and(or(...gemeldet), eq(r.status, "sent")))
        .limit(1)
    : [];
  return { erklaerung: Boolean(erklaert), voranmeldung: Boolean(voranmeldung) };
}

async function gegenbuchen(tx: Tx, buchungen: readonly { id: string }[]): Promise<void> {
  const books = await openBooks(tx);
  for (const { id } of buchungen) await postReversalOf(tx, books, id);
}

/**
 * Nimmt die AfA des zuletzt gebuchten Jahres samt Abgang, Privatnutzung und Entnahme zurück; das Jahr ist danach wieder offen.
 * `year` ist das Jahr, das die Seite gezeigt hat: Ein zweiter Klick oder ein zweiter Tab nimmt nicht noch das Jahr davor zurück.
 */
export async function afaJahrZuruecknehmen(actor: string, { id, year, reason }: { id: string; year: number; reason: string }): Promise<{ year: number }> {
  return withActor(actor, async (tx) => {
    const asset = await geltendeAnlage(tx, id);
    const [letztes] = await gebuchteAfa(tx, id);
    if (!letztes) throw new AssetUserError("Für die Anlage ist keine AfA gebucht.");
    if (letztes.year !== year) throw new AssetUserError(`Zuletzt gebucht ist die AfA ${letztes.year}, nicht ${year}. Lade die Seite neu.`);
    const { wirtschaftsjahrBeginn: beginnMonat } = await openBooks(tx);
    const buchungen = await geltendeAnlageBuchungen(tx, id, wirtschaftsjahr(letztes.year, { beginnMonat })!);
    // Die Eröffnung einer übernommenen Anlage bleibt: Sie gilt für alle Jahre
    await gegenbuchen(
      tx,
      buchungen.filter((b) => b.id !== asset.openingEntryId),
    );
    await tx.insert(anlagenAfaStorno).values({ depreciationId: letztes.id, reason });
    return { year: letztes.year };
  });
}

/**
 * Storniert eine Anlage mit allem, was für sie gebucht ist. `neu` legt sie mit denselben Angaben noch einmal an, am selben
 * Beleg und noch ohne AfA; dort lassen sich Nutzungsdauer und Methode berichtigen.
 */
export async function anlageStornieren(actor: string, { id, reason, neu }: { id: string; reason: string; neu: boolean }): Promise<{ neueId: string | null }> {
  return withActor(actor, async (tx) => {
    const asset = await geltendeAnlage(tx, id);
    const n = schema.assetAdditions;
    const [nachtrag] = await tx
      .select({ id: n.id })
      .from(n)
      .where(and(eq(n.assetId, id), nachtragGilt))
      .limit(1);
    if (nachtrag) {
      throw new AssetUserError("Die Anlage hat nachträgliche Anschaffungskosten aus einem weiteren Beleg und lässt sich deshalb nicht stornieren.");
    }
    if ((await iabHerabsetzungen([id], tx)).has(id)) throw new AssetUserError("Nimm zuerst die IAB-Zuordnung zurück.");
    await assertNoTripLogPosting(tx, { assetId: id }, "du die Anlage stornierst");
    const jahre = await gebuchteAfa(tx, id);
    const buchungen = await geltendeAnlageBuchungen(tx, id);
    if (jahre.length === 0 && buchungen.length === 0 && !asset.documentId) {
      throw new AssetUserError("Für die Anlage ist nichts gebucht; du kannst sie einfach ändern oder löschen.");
    }
    await gegenbuchen(tx, buchungen);
    for (const { id: depreciationId } of jahre) await tx.insert(anlagenAfaStorno).values({ depreciationId, reason });
    await tx.insert(anlagenStorno).values({ assetId: id, reason });
    const neueId = neu ? await kopieAnlegen(tx, asset) : null;
    // Das Fahrtenbuch zeigt auf die neue Anlage; ohne sie verliert es den Verweis wie beim Löschen
    await tx.update(schema.vehicles).set({ assetId: neueId }).where(eq(schema.vehicles.assetId, id));
    return { neueId };
  });
}

/** Erfasst eine stornierte Anlage mit ihren alten Angaben neu, auch später noch */
export async function anlageNeuErfassen(actor: string, id: string): Promise<string> {
  return withActor(actor, async (tx) => {
    const [asset] = await tx.select().from(schema.assets).where(eq(schema.assets.id, id)).for("update");
    const [storno] = await tx.select({ id: anlagenStorno.id }).from(anlagenStorno).where(eq(anlagenStorno.assetId, id));
    if (!asset || !storno) throw new AssetUserError("Nur eine stornierte Anlage lässt sich neu erfassen.");
    return kopieAnlegen(tx, asset);
  });
}

async function kopieAnlegen(tx: Tx, asset: AssetRow): Promise<string> {
  if (asset.documentId) {
    const d = schema.documents;
    const [beleg] = await tx
      .select({ id: d.id })
      .from(d)
      .where(and(eq(d.id, asset.documentId), documentNotCancelled()));
    if (!beleg) throw new AssetUserError("Der Beleg ist storniert. Erfasse ihn neu, dann entsteht auch die Anlage neu.");
  }
  const angaben = anlagenAngaben;
  const [schon] = await tx.select({ id: angaben.assetId }).from(angaben).where(eq(angaben.ersetztId, asset.id));
  if (schon) throw new AssetUserError("Die Anlage ist schon neu erfasst.");
  const { id, createdAt: _createdAt, updatedAt: _updatedAt, openingEntryId: _eroeffnung, ...werte } = asset;
  const [neu] = await tx.insert(schema.assets).values(werte).returning({ id: schema.assets.id });
  const [alt] = await tx.select().from(angaben).where(eq(angaben.assetId, id));
  // Die Inventarnummer klebt am Gegenstand und zieht mit um
  if (alt?.inventarnummer) await tx.update(angaben).set({ inventarnummer: null }).where(eq(angaben.assetId, id));
  await tx.insert(angaben).values({ ...alt, assetId: neu!.id, ersetztId: id });
  return neu!.id;
}

/** Storno einer Anlage mit Grund und, falls schon neu erfasst, der neuen Anlage; null, solange sie gilt */
export async function stornoDerAnlage(id: string) {
  const [storno] = await db
    .select({ reason: anlagenStorno.reason, createdAt: anlagenStorno.createdAt, neueId: anlagenAngaben.assetId })
    .from(anlagenStorno)
    .leftJoin(anlagenAngaben, eq(anlagenAngaben.ersetztId, anlagenStorno.assetId))
    .where(eq(anlagenStorno.assetId, id));
  return storno ?? null;
}

/** Stornierte Anlagen, die jüngste zuerst; `fehlt`: Der Beleg steht noch auf dem Anlagekonto, im Verzeichnis fehlt sie aber */
export async function stornierteAnlagen(documentId?: string) {
  const a = schema.assets;
  const rows = await db
    .select({
      ...{ id: a.id, name: a.name, reason: anlagenStorno.reason, createdAt: anlagenStorno.createdAt, neueId: anlagenAngaben.assetId },
      belegGilt: sql<boolean>`${a.documentId} is not null and not exists (select 1 from document_cancellations c where c.document_id = ${a.documentId})`,
    })
    .from(anlagenStorno)
    .innerJoin(a, eq(a.id, anlagenStorno.assetId))
    .leftJoin(anlagenAngaben, eq(anlagenAngaben.ersetztId, a.id))
    .where(documentId ? eq(a.documentId, documentId) : undefined)
    .orderBy(desc(anlagenStorno.createdAt), asc(a.id));
  return rows.map(({ belegGilt, ...r }) => ({ ...r, fehlt: belegGilt && r.neueId === null }));
}

import {
  BARGELD_GRENZE_AB,
  BARZAHLUNG_KONTO,
  barausgabeHinweis,
  barzahlungErfasst,
  barzahlungUmbuchung,
  bargeldGrenzeHinweis,
  type Cents,
  type PostingLine,
  resolveOwnAccount,
  type TaxCode,
  ueberBargeldGrenze,
} from "@haben/core";
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withActor } from "../../db/actor.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { barzahlungUmbuchungen } from "../../db/openbuch/barzahlung.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { zeilenfolge } from "../../db/openbuch/zeilenfolge.ts";
import { datumGesperrt, openBooks, post } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { BankError } from "./bank-error.ts";

/*
 * Bar über 10.000 € auf einen Beleg gezahlt (Regel und Quellen: packages/core/src/openbuch/barzahlung.ts): Summe je Beleg, Hinweise und die
 * Umbuchung des bar gezahlten Aufwands auf das Konto für nicht abziehbare Barzahlungen. Je Zahlung eine Buchung an ihrem Tag, damit sie im
 * selben Jahr wirkt wie der Abfluss; im Journal steht sie als Buchung von Hand und lässt sich dort wie hier aufheben.
 *
 * Eine Umbuchung, die gilt, bleibt stehen: Gebucht wird nur, was einer Zahlung fehlt. Sonst stünde nach einem Storno im Folgejahr das alte
 * Jahr doppelt da, und ein abgeschlossenes Jahr sperrte jede weitere Zahlung.
 */

type Books = Awaited<ReturnType<typeof openBooks>>;

interface Barzahlung {
  /** Zeile in openbuch_belegzahlungen; null: mit dem Beleg gebucht, dann gibt es nur diese eine */
  id: string | null;
  datum: string;
  betrag: Cents;
  /** Privat ausgelegt kann auch überwiesen sein; das weiß nur, wer gezahlt hat */
  weg: "kasse" | "privat";
}

const c = schema.cashEntries;
const b = belegzahlungen;
const u = barzahlungUmbuchungen;
const e = schema.journalEntries;
const zahlungGilt = sql`not exists (select 1 from openbuch_belegzahlungen r where r.reverses_id = ${b.id})`;
const umbuchungGilt = sql`not exists (select 1 from journal_entries r where r.reverses_id = ${e.id})`;

async function ladeBeleg(q: Db | Tx, documentId: string) {
  const d = schema.documents;
  const [doc] = await q
    .select({
      id: d.id,
      payment: d.payment,
      gross: d.gross,
      documentDate: d.documentDate,
      paidAt: d.paidAt,
      supplierName: d.supplierName,
      invoiceNumber: d.invoiceNumber,
      filename: d.filename,
      anlage: nurAnlage,
    })
    .from(d)
    .where(and(eq(d.id, documentId), eq(d.status, "gebucht"), documentNotCancelled()));
  return doc && doc.gross > 0 ? doc : null;
}
type Beleg = NonNullable<Awaited<ReturnType<typeof ladeBeleg>>>;

/** Anlagegut oder sofort abgeschriebenes geringwertiges Wirtschaftsgut: steht auf einem Anlagekonto */
const nurAnlage = sql<boolean>`coalesce(${belegKategorieSql(schema.documents.id, schema.documents.category)} in ('anlage', 'hardware'), false)`;

/** Zahlungen des Belegs aus der Kasse oder privat, ohne stornierte, älteste zuerst; nur die, für die die Regel schon gilt */
async function barzahlungen(q: Db | Tx, doc: Beleg): Promise<Barzahlung[]> {
  if (doc.payment === "privat")
    return [{ id: null, datum: doc.paidAt ?? doc.documentDate!, betrag: doc.gross, weg: "privat" as const }].filter((z) => barzahlungErfasst(z.datum));
  if (doc.payment === "kasse") {
    const zeilen = await q
      .select({ datum: c.date, amount: c.amount })
      .from(c)
      .where(and(eq(c.documentId, doc.id), gte(c.date, BARGELD_GRENZE_AB)));
    return zeilen.map(({ datum, amount }) => ({ id: null, datum, betrag: -amount, weg: "kasse" as const }));
  }
  const zeilen = await q
    .select({ id: b.id, datum: b.date, amount: b.amount, weg: b.weg })
    .from(b)
    .where(and(eq(b.documentId, doc.id), isNull(b.reversesId), gte(b.date, BARGELD_GRENZE_AB), zahlungGilt))
    .orderBy(asc(b.date), asc(b.createdAt));
  // Vom Darlehen oder über einen Posten bezahlt ist nicht bar
  return zeilen.flatMap(({ amount, weg, ...z }) => (weg === "kasse" || weg === "privat" ? [{ ...z, weg, betrag: -amount }] : []));
}

async function zeilenVon(q: Db | Tx, entryId: string): Promise<PostingLine[]> {
  const l = schema.journalLines;
  const rows = await q
    .select({ account: l.account, debit: l.debit, credit: l.credit, taxCode: l.taxCode, kost1: l.kost1, kost2: l.kost2 })
    .from(l)
    .where(eq(l.entryId, entryId))
    .orderBy(...zeilenfolge(l));
  return rows.map((z) => ({ ...z, taxCode: z.taxCode as TaxCode | null }));
}

/** Umbuchungen des Belegs, die noch gelten, mit der Zahlung dahinter */
async function gebuchte(q: Db | Tx, documentId: string) {
  const rows = await q
    .select({ id: e.id, date: e.date, description: e.description, sourceId: e.sourceId, kontenrahmen: e.kontenrahmen, zahlungId: u.belegzahlungId })
    .from(u)
    .innerJoin(e, eq(e.id, u.journalEntryId))
    .where(and(eq(u.documentId, documentId), umbuchungGilt))
    .orderBy(asc(e.date), asc(u.createdAt));
  return Promise.all(rows.map(async (r) => ({ ...r, lines: await zeilenVon(q, r.id) })));
}
type Umbuchung = Awaited<ReturnType<typeof gebuchte>>[number];

const umgebuchtIn = (gebucht: readonly Umbuchung[]) => {
  const ids = new Set(gebucht.map((g) => g.zahlungId));
  return (z: Barzahlung) => ids.has(z.id);
};
const summeVon = (zahlungen: readonly Barzahlung[]): Cents => zahlungen.reduce((s, z) => s + z.betrag, 0);

/**
 * Was für `zahlungen` noch umzubuchen ist, je Zahlung ihre Zeilen an ihrem Tag. War die Zahlung schon einmal umgebucht, gilt der Tag der
 * Aufhebung: Bis dahin stand sie richtig, und beides zusammen ergibt in jedem Jahr die eine Umbuchung.
 */
async function umbuchungen(q: Db | Tx, doc: Beleg, zahlungen: readonly Barzahlung[], gebucht: readonly Umbuchung[]) {
  const [beleg] = await q
    .select({ id: e.id, kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(eq(e.sourceType, "document"), eq(e.sourceId, doc.id), isNull(e.reversesId)));
  if (!beleg) return null;
  const zeilen = await zeilenVon(q, beleg.id);
  const eigene = await loadOwnAccountParents(beleg.kontenrahmen, q);
  const storno = alias(e, "storno");
  const aufgehoben = await q
    .select({ zahlungId: u.belegzahlungId, tag: sql<string>`max(${storno.date})::text` })
    .from(u)
    .innerJoin(storno, eq(storno.reversesId, u.journalEntryId))
    .where(eq(u.documentId, doc.id))
    .groupBy(u.belegzahlungId);
  const schon = umgebuchtIn(gebucht);
  const neue = zahlungen.filter((z) => !schon(z));
  const jeZahlung: { zahlungId: string | null; datum: string; lines: PostingLine[] }[] = [];
  for (const [i, { id: zahlungId, datum }] of neue.entries()) {
    const bezahlt = summeVon([...zahlungen.filter(schon), ...neue.slice(0, i + 1)]);
    const vorher = [...gebucht, ...jeZahlung].flatMap((g) => g.lines);
    const lines = barzahlungUmbuchung(beleg.kontenrahmen, zeilen, { brutto: doc.gross, bezahlt }, vorher, (account) =>
      resolveOwnAccount(beleg.kontenrahmen, account, eigene),
    );
    const zuletzt = aufgehoben.find((a) => a.zahlungId === zahlungId)?.tag;
    jeZahlung.push({ zahlungId, datum: zuletzt && zuletzt > datum ? zuletzt : datum, lines });
  }
  return { kontenrahmen: beleg.kontenrahmen, jeZahlung: jeZahlung.filter((z) => z.lines.length > 0) };
}

const nichtAbziehbar = (kontenrahmen: Books["kontenrahmen"], lines: readonly PostingLine[]): Cents =>
  lines.filter((l) => l.account === BARZAHLUNG_KONTO[kontenrahmen]).reduce((s, l) => s + l.debit - l.credit, 0);

export interface BarzahlungAmBeleg {
  hinweis: string;
  /** Noch umzubuchender Aufwand der Zahlungen, die sicher bar sind: aus der Kasse oder privat und schon bestätigt; 0 bei einer Anlage */
  offen: Cents;
  /** Dasselbe mit den übrigen privat gezahlten Teilen, falls es welche gibt: gilt nur, wenn auch sie bar waren */
  mitPrivat: Cents | null;
  umgebucht: Cents;
  /** Warum das Umbuchen bzw. Aufheben nicht am ursprünglichen Tag steht, etwa nach dem Jahresabschluss; null = dort */
  heute: { umbuchen: string | null; mitPrivat: string | null; aufheben: string | null };
}

const HEUTE_TEXT =
  "OpenBuch bucht deshalb mit dem heutigen Datum, und der Betrag zählt in diesem Jahr. Klär mit deiner Steuerberatung, ob du die Erklärung des früheren Jahres berichtigen musst.";

async function heuteText(q: Db | Tx, books: Books, tage: readonly string[], gegenbuchung: boolean): Promise<string | null> {
  const gruende = await Promise.all(tage.map((tag) => datumGesperrt(q, books, tag, gegenbuchung)));
  const grund = gruende.find((g) => g !== null);
  return grund ? `${grund} ${HEUTE_TEXT}` : null;
}

const tage = (plan: { jeZahlung: readonly { datum: string }[] } | null) => plan?.jeZahlung.map((z) => z.datum) ?? [];

/** Für die Karte am Beleg; null bis 10.000 € */
export async function barzahlungAmBeleg(documentId: string, q: Db | Tx = db): Promise<BarzahlungAmBeleg | null> {
  const doc = await ladeBeleg(q, documentId);
  if (!doc) return null;
  const alle = await barzahlungen(q, doc);
  if (!ueberBargeldGrenze(summeVon(alle))) return null;
  const gebucht = await gebuchte(q, documentId);
  const schon = umgebuchtIn(gebucht);
  const bar = alle.filter((z) => z.weg === "kasse" || schon(z));
  const plan = async (zahlungen: readonly Barzahlung[]) => (ueberBargeldGrenze(summeVon(zahlungen)) ? umbuchungen(q, doc, zahlungen, gebucht) : null);
  const summe = (p: Awaited<ReturnType<typeof plan>>) => p?.jeZahlung.reduce((s, z) => s + nichtAbziehbar(p.kontenrahmen, z.lines), 0) ?? 0;
  const sicher = await plan(bar);
  const offen = summe(sicher);
  const mitAllen = await plan(alle);
  const mitPrivat = bar.length < alle.length ? summe(mitAllen) : null;
  const umgebucht = gebucht.reduce((s, r) => s + nichtAbziehbar(r.kontenrahmen, r.lines), 0);
  const letzte = { summe: summeVon(alle), datum: alle.at(-1)!.datum };
  // Weder Anlage noch umzubuchen: etwa nur Geschenke, die ohnehin nicht abziehbar sind
  const nichts = offen === 0 && !mitPrivat && umgebucht === 0 && !doc.anlage;
  const hinweis = nichts ? bargeldGrenzeHinweis(letzte.summe, letzte.datum)! : barausgabeHinweis({ ...letzte, anlage: doc.anlage })!;
  const books = await loadCompany(q);
  return {
    hinweis: ueberBargeldGrenze(summeVon(bar)) ? hinweis : `Nur wenn du privat bar gezahlt hast: ${hinweis}`,
    ...{ offen, mitPrivat, umgebucht },
    heute: {
      umbuchen: await heuteText(q, books, tage(sicher), false),
      mitPrivat: await heuteText(q, books, tage(mitAllen), false),
      aufheben: await heuteText(
        q,
        books,
        gebucht.map((g) => g.date),
        true,
      ),
    },
  };
}

const sperreBeleg = (tx: Tx, documentId: string) =>
  tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");

/** Der gewünschte Tag, oder `heute`, wenn sich dort nichts mehr buchen lässt; die Karte sagt es vorher */
async function buchungstag(tx: Tx, books: Books, tag: string, heute: string, gegenbuchung = false): Promise<string> {
  return heute > tag && (await datumGesperrt(tx, books, tag, gegenbuchung)) ? heute : tag;
}

/**
 * Bucht den bar gezahlten Aufwand des Belegs um, soweit er es noch nicht ist; Beleg und Zahlung bleiben, ein zweiter Aufruf bucht nichts.
 * Privat gezahlte Teile zählen nur mit, wenn `privatBar` das bestätigt oder sie schon umgebucht sind.
 */
export async function bucheBarzahlungUm(actor: string, documentId: string, heute: string, privatBar = false): Promise<void> {
  await withActor(actor, async (tx) => {
    await sperreBeleg(tx, documentId);
    const doc = await ladeBeleg(tx, documentId);
    const gebucht = await gebuchte(tx, documentId);
    const schon = umgebuchtIn(gebucht);
    const zahlungen = (doc ? await barzahlungen(tx, doc) : []).filter((z) => privatBar || z.weg === "kasse" || schon(z));
    if (!doc || !ueberBargeldGrenze(summeVon(zahlungen)))
      throw new BankError("Auf diesen Beleg sind nach dem 9. Juli 2027 nicht mehr als 10.000 € bar gezahlt.");
    const plan = await umbuchungen(tx, doc, zahlungen, gebucht);
    if (!plan || plan.jeZahlung.length === 0) {
      if (gebucht.length > 0) return;
      throw new BankError("Auf dem Beleg steht kein Aufwand, der umzubuchen wäre. Anlagen bleiben Anlagen.");
    }
    const books = await openBooks(tx);
    if (plan.kontenrahmen !== books.kontenrahmen)
      throw new BankError(
        `Der Beleg ist im Kontenrahmen ${plan.kontenrahmen} gebucht, eingestellt ist jetzt ${books.kontenrahmen}. Umbuchen geht nach dem Wechsel nicht mehr.`,
      );
    for (const { zahlungId, datum, lines } of plan.jeZahlung) {
      const journalEntryId = await post(tx, books, {
        date: await buchungstag(tx, books, datum, heute),
        // Die Nummer vorn: DATEV nimmt nur 60 Zeichen
        description: `${doc.invoiceNumber || doc.filename}: bar über 10.000 €, nicht abziehbar · ${doc.supplierName} (§ 4 Abs. 5 Satz 1 Nr. 14 EStG)`,
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        lines,
      });
      await tx.insert(u).values({ journalEntryId, documentId, belegzahlungId: zahlungId, createdBy: actor });
    }
  });
}

async function hebeAuf(tx: Tx, books: Books, buchung: Umbuchung, date: string): Promise<void> {
  if (buchung.kontenrahmen !== books.kontenrahmen)
    throw new BankError(
      `Die Umbuchung der Barzahlung ist im Kontenrahmen ${buchung.kontenrahmen} gebucht und lässt sich nach dem Wechsel nicht mehr aufheben.`,
    );
  await post(tx, books, {
    date: date > buchung.date ? date : buchung.date,
    description: `Storno: ${buchung.description}`,
    sourceType: "manuell",
    sourceId: buchung.sourceId,
    reversesId: buchung.id,
    lines: buchung.lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })),
  });
}

/** Nimmt die Umbuchungen des Belegs zurück, jede an ihrem Tag; ist er gesperrt, etwa in einem abgeschlossenen Jahr, heute */
export const hebeBarzahlungUmbuchungAuf = (actor: string, documentId: string, heute: string): Promise<void> =>
  withActor(actor, async (tx) => {
    await sperreBeleg(tx, documentId);
    const books = await openBooks(tx);
    for (const buchung of await gebuchte(tx, documentId)) await hebeAuf(tx, books, buchung, await buchungstag(tx, books, buchung.date, heute, true));
  });

/** Der Beleg wird storniert: Seine Umbuchungen gehen an dem Tag zurück, an dem der Storno wirkt, nie davor */
export async function barzahlungUmbuchungAufheben(tx: Tx, books: Books, documentId: string, date: string): Promise<void> {
  for (const buchung of await gebuchte(tx, documentId)) await hebeAuf(tx, books, buchung, date);
}

/**
 * Eine Zahlung wird storniert: Nur ihre Umbuchung geht zurück. Bleiben höchstens 10.000 € bar, gilt die Regel für den Beleg nicht mehr und
 * die übrigen gehen am selben Tag mit. Vor dem Eintrag des Stornos aufzurufen.
 */
export async function barzahlungStornieren(tx: Tx, books: Books, zahlung: { id: string; documentId: string }, date: string): Promise<void> {
  const gebucht = await gebuchte(tx, zahlung.documentId);
  if (gebucht.length === 0) return;
  const doc = await ladeBeleg(tx, zahlung.documentId);
  const schon = umgebuchtIn(gebucht);
  const rest = (doc ? await barzahlungen(tx, doc) : []).filter((z) => z.id !== zahlung.id && (z.weg === "kasse" || schon(z)));
  const zurueck = ueberBargeldGrenze(summeVon(rest)) ? gebucht.filter((g) => g.zahlungId === zahlung.id) : gebucht;
  for (const buchung of zurueck) await hebeAuf(tx, books, buchung, date);
}

/** Beleg je Umbuchung und Gegenbuchung, nach der Quelle ihrer Buchung im Journal: für die Belegnummer im DATEV-Export */
export async function belegeZuUmbuchungen(sourceIds: readonly string[], q: Db | Tx = db): Promise<{ id: string; documentId: string }[]> {
  if (sourceIds.length === 0) return [];
  return q
    .select({ id: e.sourceId, documentId: u.documentId })
    .from(u)
    .innerJoin(e, eq(e.id, u.journalEntryId))
    .where(inArray(e.sourceId, [...sourceIds]));
}

type Kassenzeile = Pick<typeof c.$inferSelect, "id" | "kind" | "amount" | "date" | "invoiceId" | "reversesId"> & {
  documentId: string | null;
  reversed: boolean;
};

/**
 * Hinweis zur Obergrenze je Zeile im Kassenbuch. Zahlungen auf denselben Beleg oder dieselbe Rechnung zählen zusammen, vor und nach dem
 * Stichtag getrennt; der Hinweis steht an der Zeile, mit der die Summe über 10.000 € steigt, und an jeder danach. `zeilen` nach Datum.
 */
export async function bargeldHinweise(zeilen: readonly Kassenzeile[], q: Db | Tx = db): Promise<Map<string, string>> {
  const summen = new Map<string, Cents>();
  const treffer = zeilen.flatMap((z) => {
    const ziel = z.kind === "beleg" ? z.documentId : z.kind === "rechnung" ? z.invoiceId : null;
    if (!ziel || z.reversesId || z.reversed) return [];
    const key = `${ziel}|${barzahlungErfasst(z.date)}|${z.amount < 0}`;
    const summe = (summen.get(key) ?? 0) + z.amount;
    summen.set(key, summe);
    return ueberBargeldGrenze(summe) ? [{ ...z, summe }] : [];
  });
  const belege = [...new Set(treffer.flatMap((z) => (z.documentId && z.amount < 0 ? [z.documentId] : [])))];
  const anlagen = await anlagenUnter(q, belege);
  const umgebucht =
    belege.length === 0
      ? []
      : await q
          .select({ documentId: u.documentId, belegzahlungId: u.belegzahlungId, zeile: b.cashEntryId })
          .from(u)
          .innerJoin(e, eq(e.id, u.journalEntryId))
          .leftJoin(b, eq(b.id, u.belegzahlungId))
          .where(and(inArray(u.documentId, belege), umbuchungGilt));
  // Je Zahlung eine Umbuchung: über ihre Zeile im Kassenbuch, bei der mit dem Beleg gebuchten über den Beleg
  const erledigt = new Set(umgebucht.map((r) => (r.belegzahlungId ? r.zeile : r.documentId)));
  return new Map(
    treffer.flatMap((z) => {
      const ausgabe = z.kind === "beleg" && z.amount < 0;
      // Erstattung vom Lieferanten und Bareinnahme: nur die Obergrenze, abzuziehen ist nichts
      const hinweis = !ausgabe
        ? bargeldGrenzeHinweis(z.summe, z.date)
        : erledigt.has(z.id) || erledigt.has(z.documentId)
          ? null
          : barausgabeHinweis({ summe: z.summe, datum: z.date, anlage: anlagen.has(z.documentId!) });
      return hinweis ? [[z.id, hinweis] as const] : [];
    }),
  );
}

export async function anlagenUnter(q: Db | Tx, documentIds: readonly string[]): Promise<Set<string>> {
  if (documentIds.length === 0) return new Set();
  const d = schema.documents;
  const rows = await q
    .select({ id: d.id })
    .from(d)
    .where(and(inArray(d.id, [...documentIds]), nurAnlage));
  return new Set(rows.map((r) => r.id));
}

/** Schon aus der Kasse gezahlt, je offenem Beleg: für den Hinweis, bevor die nächste Zahlung gebucht wird */
export async function barBezahlt(documentIds: readonly string[], q: Db | Tx = db): Promise<Map<string, { datum: string; betrag: Cents }[]>> {
  const result = new Map<string, { datum: string; betrag: Cents }[]>();
  if (documentIds.length === 0) return result;
  const rows = await q
    .select({ id: b.documentId, datum: b.date, amount: b.amount })
    .from(b)
    .where(and(inArray(b.documentId, [...documentIds]), eq(b.weg, "kasse"), isNull(b.reversesId), zahlungGilt));
  for (const { id, datum, amount } of rows) result.set(id, [...(result.get(id) ?? []), { datum, betrag: -amount }]);
  return result;
}

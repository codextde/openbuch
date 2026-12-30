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
import { withActor } from "../../db/actor.ts";
import { belegKategorieSql } from "../../db/beleg-kategorie.ts";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { barzahlungUmbuchungen } from "../../db/openbuch/barzahlung.ts";
import { belegzahlungen } from "../../db/openbuch/belegzahlung.ts";
import { zeilenfolge } from "../../db/openbuch/zeilenfolge.ts";
import { openBooks, post } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { BankError } from "./bank-error.ts";

/*
 * Bar über 10.000 € auf einen Beleg gezahlt (Regel und Quellen: packages/core/src/openbuch/barzahlung.ts): Summe je Beleg, Hinweise und die
 * Umbuchung des bar gezahlten Aufwands auf das Konto für nicht abziehbare Barzahlungen. Je Zahlung eine Buchung an ihrem Tag, damit sie im
 * selben Jahr wirkt wie der Abfluss; im Journal steht sie als Buchung von Hand und lässt sich dort wie hier aufheben.
 */

type Books = Awaited<ReturnType<typeof openBooks>>;

interface Barzahlung {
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
    .where(and(eq(d.id, documentId), eq(d.status, "gebucht"), eq(d.currency, "EUR"), documentNotCancelled()));
  return doc && doc.gross > 0 ? doc : null;
}
type Beleg = NonNullable<Awaited<ReturnType<typeof ladeBeleg>>>;

/** Anlagegut oder sofort abgeschriebenes geringwertiges Wirtschaftsgut: steht auf einem Anlagekonto */
const nurAnlage = sql<boolean>`coalesce(${belegKategorieSql(schema.documents.id, schema.documents.category)} in ('anlage', 'hardware'), false)`;

/** Zahlungen des Belegs aus der Kasse oder privat, ohne stornierte, älteste zuerst; nur die, für die die Regel schon gilt */
async function barzahlungen(q: Db | Tx, doc: Beleg): Promise<Barzahlung[]> {
  if (doc.payment === "privat")
    return [{ datum: doc.paidAt ?? doc.documentDate!, betrag: doc.gross, weg: "privat" as const }].filter((z) => barzahlungErfasst(z.datum));
  if (doc.payment === "kasse") {
    const zeilen = await q
      .select({ datum: c.date, amount: c.amount })
      .from(c)
      .where(and(eq(c.documentId, doc.id), gte(c.date, BARGELD_GRENZE_AB)));
    return zeilen.map(({ datum, amount }) => ({ datum, betrag: -amount, weg: "kasse" as const }));
  }
  const zeilen = await q
    .select({ datum: b.date, amount: b.amount, weg: b.weg })
    .from(b)
    .where(and(eq(b.documentId, doc.id), isNull(b.reversesId), gte(b.date, BARGELD_GRENZE_AB), zahlungGilt))
    .orderBy(asc(b.date), asc(b.createdAt));
  return zeilen.map(({ amount, ...z }) => ({ ...z, betrag: -amount }));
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

/** Was umzubuchen ist, je Zahlung ihre Zeilen */
async function umbuchungen(q: Db | Tx, doc: Beleg, zahlungen: readonly Barzahlung[]) {
  const [beleg] = await q
    .select({ id: e.id, kontenrahmen: e.kontenrahmen })
    .from(e)
    .where(and(eq(e.sourceType, "document"), eq(e.sourceId, doc.id), isNull(e.reversesId)));
  if (!beleg) return null;
  const zeilen = await zeilenVon(q, beleg.id);
  const eigene = await loadOwnAccountParents(beleg.kontenrahmen, q);
  const jeZahlung = zahlungen.map(({ datum, betrag }, i) => {
    const bisher = zahlungen.slice(0, i).reduce((s, z) => s + z.betrag, 0);
    const lines = barzahlungUmbuchung(beleg.kontenrahmen, zeilen, { brutto: doc.gross, betrag, bisher }, (account) =>
      resolveOwnAccount(beleg.kontenrahmen, account, eigene),
    );
    return { datum, lines };
  });
  return { kontenrahmen: beleg.kontenrahmen, jeZahlung: jeZahlung.filter((z) => z.lines.length > 0) };
}

const nichtAbziehbar = (kontenrahmen: Books["kontenrahmen"], lines: readonly PostingLine[]): Cents =>
  lines.filter((l) => l.account === BARZAHLUNG_KONTO[kontenrahmen]).reduce((s, l) => s + l.debit - l.credit, 0);

/** Umbuchungen des Belegs, die noch gelten */
async function gebuchte(q: Db | Tx, documentId: string) {
  const rows = await q
    .select({ id: e.id, date: e.date, description: e.description, sourceId: e.sourceId, kontenrahmen: e.kontenrahmen })
    .from(u)
    .innerJoin(e, eq(e.id, u.journalEntryId))
    .where(and(eq(u.documentId, documentId), umbuchungGilt))
    .orderBy(asc(e.date));
  return Promise.all(rows.map(async (r) => ({ ...r, lines: await zeilenVon(q, r.id) })));
}

export interface BarzahlungAmBeleg {
  hinweis: string;
  /** Aufwand, den die Zahlungen aus der Kasse decken; 0 bei einer Anlage oder wenn sie allein nicht über der Grenze liegen */
  betrag: Cents;
  /** Dasselbe mit den privat gezahlten Teilen, falls es welche gibt: gilt nur, wenn auch sie bar waren */
  mitPrivat: Cents | null;
  /** Schon umgebucht; weicht es von beiden Beträgen ab, kam danach eine Zahlung dazu */
  umgebucht: Cents;
}

const summeVon = (zahlungen: readonly Barzahlung[]): Cents => zahlungen.reduce((s, z) => s + z.betrag, 0);

/** Für die Karte am Beleg; null bis 10.000 € */
export async function barzahlungAmBeleg(documentId: string, q: Db | Tx = db): Promise<BarzahlungAmBeleg | null> {
  const doc = await ladeBeleg(q, documentId);
  if (!doc) return null;
  const alle = await barzahlungen(q, doc);
  if (!ueberBargeldGrenze(summeVon(alle))) return null;
  const kasse = alle.filter((z) => z.weg === "kasse");
  const umzubuchen = async (zahlungen: readonly Barzahlung[]): Promise<Cents> => {
    const plan = ueberBargeldGrenze(summeVon(zahlungen)) ? await umbuchungen(q, doc, zahlungen) : null;
    return plan?.jeZahlung.reduce((s, z) => s + nichtAbziehbar(plan.kontenrahmen, z.lines), 0) ?? 0;
  };
  const betrag = await umzubuchen(kasse);
  const mitPrivat = kasse.length < alle.length ? await umzubuchen(alle) : null;
  const umgebucht = (await gebuchte(q, documentId)).reduce((s, r) => s + nichtAbziehbar(r.kontenrahmen, r.lines), 0);
  const letzte = { summe: summeVon(alle), datum: alle.at(-1)!.datum };
  // Weder Anlage noch umzubuchen: etwa nur Geschenke, die ohnehin nicht abziehbar sind
  const erledigt = betrag === 0 && !mitPrivat && umgebucht === 0 && !doc.anlage;
  const hinweis = erledigt ? bargeldGrenzeHinweis(letzte.summe, letzte.datum)! : barausgabeHinweis({ ...letzte, anlage: doc.anlage })!;
  return { hinweis: ueberBargeldGrenze(summeVon(kasse)) ? hinweis : `Nur wenn du privat bar gezahlt hast: ${hinweis}`, betrag, mitPrivat, umgebucht };
}

/**
 * Bucht den bar gezahlten Aufwand des Belegs um; Beleg und Zahlung bleiben. Eine ältere Umbuchung mit anderem Betrag wird dabei ersetzt.
 * Privat gezahlte Teile zählen nur mit, wenn `privatBar` das bestätigt.
 */
export async function bucheBarzahlungUm(actor: string, documentId: string, privatBar = false): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");
    const doc = await ladeBeleg(tx, documentId);
    const zahlungen = (doc ? await barzahlungen(tx, doc) : []).filter((z) => privatBar || z.weg === "kasse");
    if (!doc || !ueberBargeldGrenze(summeVon(zahlungen)))
      throw new BankError("Auf diesen Beleg sind nach dem 9. Juli 2027 nicht mehr als 10.000 € bar gezahlt.");
    const plan = await umbuchungen(tx, doc, zahlungen);
    if (!plan || plan.jeZahlung.length === 0) throw new BankError("Auf dem Beleg steht kein Aufwand, der umzubuchen wäre. Anlagen bleiben Anlagen.");
    const books = await openBooks(tx);
    if (plan.kontenrahmen !== books.kontenrahmen)
      throw new BankError(
        `Der Beleg ist im Kontenrahmen ${plan.kontenrahmen} gebucht, eingestellt ist jetzt ${books.kontenrahmen}. Umbuchen geht nach dem Wechsel nicht mehr.`,
      );
    await barzahlungUmbuchungAufheben(tx, books, documentId);
    const name = [doc.invoiceNumber || doc.filename, doc.supplierName].filter(Boolean).join(" · ");
    for (const { datum, lines } of plan.jeZahlung) {
      const journalEntryId = await post(tx, books, {
        date: datum,
        description: `Barzahlung über 10.000 €, nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14 EStG): Beleg ${name}`,
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        lines,
      });
      await tx.insert(u).values({ journalEntryId, documentId, createdBy: actor });
    }
  });
}

export const hebeBarzahlungUmbuchungAuf = (actor: string, documentId: string): Promise<void> =>
  withActor(actor, async (tx) => {
    await tx.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");
    await barzahlungUmbuchungAufheben(tx, await openBooks(tx), documentId);
  });

/**
 * Gegenbuchungen zu den Umbuchungen eines Belegs: am selben Tag, oder mit `date` an dem Tag, an dem der Storno des Belegs oder der Zahlung
 * wirkt, nie davor. Ohne Umbuchung passiert nichts.
 */
export async function barzahlungUmbuchungAufheben(tx: Tx, books: Books, documentId: string, date = ""): Promise<void> {
  for (const buchung of await gebuchte(tx, documentId)) {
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
          .select({ id: u.documentId, datum: e.date })
          .from(u)
          .innerJoin(e, eq(e.id, u.journalEntryId))
          .where(and(inArray(u.documentId, belege), umbuchungGilt));
  // Je Zahlung eine Umbuchung an ihrem Tag: Eine spätere Zahlung ist noch offen
  const erledigt = new Set(umgebucht.map((r) => `${r.id}|${r.datum}`));
  return new Map(
    treffer.flatMap((z) => {
      const ausgabe = z.kind === "beleg" && z.amount < 0;
      // Erstattung vom Lieferanten und Bareinnahme: nur die Obergrenze, abzuziehen ist nichts
      const hinweis = !ausgabe
        ? bargeldGrenzeHinweis(z.summe, z.date)
        : erledigt.has(`${z.documentId}|${z.date}`)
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

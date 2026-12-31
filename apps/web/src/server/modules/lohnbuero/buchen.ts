import {
  addMonthsAnchored,
  lohnbueroArt,
  lohnbueroPosting,
  lohnbueroProbleme,
  lohnbueroStorno,
  type LohnbueroZeile,
  monatsgrenzen,
  monatsname,
  type PostingLine,
  type TaxCode,
} from "@haben/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { lohnbuchungDateien, lohnbuchungen, lohnbuchungStornos, lohnbuchungZeilen } from "../../db/openbuch/lohnbuero.ts";
import type { HochgeladeneDatei } from "../../datei-pruefen.ts";
import { datumGesperrt, openBooks, post } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { listCostCenters, ohneSphaere } from "../kostenstellen/index.ts";
import { type Company, kleinunternehmerHistory } from "../stammdaten/index.ts";
import { dateienAblegen, dateienPruefen } from "./dateien.ts";
import { type Lohnbuchung, lohnbuchungSchema, type LohnbuchungEingabe, LohnbueroError, monatsErster, type StornoEingabe, stornoSchema } from "./eingabe.ts";
import { type Hinweis, hinweiseVorDemBuchen, hinweiseVorDemStorno } from "./hinweise.ts";

/*
 * Lohnbuchung aus der Abrechnung eines Lohnbüros (docs/lohnbuero.md): Buchungsdatum ist der letzte Tag des Abrechnungsmonats wie bei
 * der eigenen Lohnabrechnung (modules/lohn/buchung.ts). Die Verbindlichkeiten bezahlt der Bankabgleich. Das Storno steht am
 * selben Tag wie die Buchung, damit Storno und Korrektur im selben Monat liegen.
 */

export type BuchenErgebnis = { ok: true; id: string } | { ok: false; hinweise: Hinweis[] };

/** Zwei Buchungen desselben Monats sehen einander, bevor eine von ihnen bucht */
const sperre = (tx: Tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch.lohnbuchung'))`);

/** Kostenstellen, die es gibt, und mit eingeschalteten Sphären an jeder Zeile mit Aufwand oder Ertrag eine */
async function kostenstellenPruefen(tx: Tx, zeilen: readonly LohnbueroZeile[], firma: Company): Promise<void> {
  const stellen = await listCostCenters(tx);
  const finde = (dimension: "kost1" | "kost2", code: string | null | undefined) =>
    code ? stellen.find((s) => s.dimension === dimension && s.code === code && s.archivedAt === null) : undefined;
  zeilen.forEach((z, i) => {
    for (const dimension of ["kost1", "kost2"] as const) {
      if (z[dimension] && !finde(dimension, z[dimension])) throw new LohnbueroError(`Zeile ${i + 1}: Die Kostenstelle „${z[dimension]}“ gibt es nicht.`);
    }
  });
  const erfolg = zeilen.flatMap((z, i) => {
    const { gruppe, label } = lohnbueroArt(z.art);
    if (gruppe === "auszahlung" || gruppe === "abzug" || z.art === "aagForderung" || z.art === "kugForderung") return [];
    return [{ ort: `Zeile ${i + 1} (${label})`, kost1Id: finde("kost1", z.kost1)?.id ?? null }];
  });
  const ohne = await ohneSphaere(tx, firma, erfolg);
  if (ohne) throw new LohnbueroError(`${ohne}.`);
}

/** Eigene Sachkonten zählen wie ihre Kategorie; trägt eins die Nummer eines Lohnkontos, landete der Lohn dort */
async function eigeneKontenPruefen(tx: Tx, lines: readonly PostingLine[], firma: Company): Promise<void> {
  const eigene = await loadOwnAccountParents(firma.kontenrahmen, tx);
  const konflikt = lines.find((l) => eigene.has(l.account));
  if (konflikt) {
    throw new LohnbueroError(
      `Konto ${konflikt.account} ist bei dir ein eigenes Konto und zählt wie seine Kategorie. Nimm eine andere Zeilenart, etwa „Gehälter“ statt „Löhne“.`,
    );
  }
}

/** Buchungssatz der Eingabe; lehnt ab, was sich nicht buchen lässt */
async function postingVon(tx: Tx, eingabe: Lohnbuchung, firma: Company, datum: string): Promise<PostingLine[]> {
  const kleinunternehmer = (await kleinunternehmerHistory(tx))(datum);
  const probleme = lohnbueroProbleme(eingabe.zeilen, { kontenrahmen: firma.kontenrahmen, rechtsform: firma.rechtsform, kleinunternehmer });
  if (probleme.length > 0) {
    throw new LohnbueroError(probleme.map((p) => (p.zeile === undefined ? p.text : `Zeile ${p.zeile + 1}: ${p.text}`)).join(" "));
  }
  await kostenstellenPruefen(tx, eingabe.zeilen, firma);
  const lines = lohnbueroPosting(eingabe.zeilen, firma.kontenrahmen);
  if (lines.length < 2) throw new LohnbueroError("Die Zeilen heben sich gegenseitig auf; zu buchen ist nichts.");
  await eigeneKontenPruefen(tx, lines, firma);
  return lines;
}

/**
 * Bucht eine Lohnbuchung. Fällt etwas auf, das richtig sein kann (hinweise.ts), kommt es zurück und nichts ist gebucht; mit den
 * Schlüsseln in `gesehen` bucht der nächste Aufruf. Dieselbe id bucht nur einmal.
 */
export async function lohnbuchungBuchen(actor: string, input: LohnbuchungEingabe, dateien: readonly HochgeladeneDatei[] = []): Promise<BuchenErgebnis> {
  const eingabe = lohnbuchungSchema.parse(input);
  const geprueft = dateienPruefen(dateien);
  const [jahr, monatNr] = eingabe.monat.split("-").map(Number) as [number, number];
  const { erster, letzter: datum } = monatsgrenzen(jahr, monatNr);
  if (eingabe.zahltag < erster || eingabe.zahltag >= addMonthsAnchored(erster, 3, 1)) {
    throw new LohnbueroError(`Der Zahltag liegt im ${monatsname(jahr, monatNr)} oder höchstens zwei Monate danach.`);
  }
  return withActor(actor, async (tx): Promise<BuchenErgebnis> => {
    await sperre(tx);
    const [vorhanden] = await tx.select({ id: lohnbuchungen.id }).from(lohnbuchungen).where(eq(lohnbuchungen.id, eingabe.id));
    if (vorhanden) return { ok: true, id: vorhanden.id };
    const firma = await openBooks(tx);
    const gesperrt = await datumGesperrt(tx, firma, datum);
    if (gesperrt) throw new LohnbueroError(eingabe.korrektur ? `${gesperrt} ${NACHBERECHNUNG}` : gesperrt);
    const lines = await postingVon(tx, eingabe, firma, datum);
    const hinweise = await hinweiseVorDemBuchen(
      tx,
      eingabe,
      firma,
      geprueft.map((g) => g.geprueft.sha256),
    );
    const offen = hinweise.filter((h) => !eingabe.gesehen.includes(h.art));
    if (offen.length > 0) return { ok: false, hinweise };
    const abgelegt = await dateienAblegen(tx, geprueft);
    if (eingabe.korrektur) await stornieren(tx, eingabe.korrektur.id, eingabe.korrektur.grund);
    await tx.insert(lohnbuchungen).values({
      id: eingabe.id,
      monat: monatsErster(eingabe.monat),
      zahltag: eingabe.zahltag,
      bezeichnung: eingabe.bezeichnung,
      quelle: eingabe.quelle,
      ersetztId: eingabe.korrektur?.id ?? null,
    });
    await tx.insert(lohnbuchungZeilen).values(eingabe.zeilen.map((z, position) => ({ lohnbuchungId: eingabe.id, position, ...z })));
    if (abgelegt.length > 0) await tx.insert(lohnbuchungDateien).values(abgelegt.map((a) => ({ lohnbuchungId: eingabe.id, ...a })));
    await post(tx, firma, {
      date: datum,
      description: ["Lohn", monatsname(jahr, monatNr), "· Lohnbüro", eingabe.bezeichnung && `· ${eingabe.bezeichnung}`].filter(Boolean).join(" "),
      sourceType: "lohnbuero",
      sourceId: eingabe.id,
      lines,
    });
    return { ok: true, id: eingabe.id };
  });
}

/** Der Weg, wenn das Jahr der Buchung zu ist: Storno und Korrektur stünden in ihm */
const NACHBERECHNUNG =
  "Buche den Unterschied als neue Lohnbuchung in einem offenen Monat, mit einer Bezeichnung wie „Nachberechnung“; was zu viel gebucht war, trägst du mit Minus ein.";

/** Die Buchung einer Lohnbuchung im Journal, nicht ihre Gegenbuchung */
async function journalbuchung(tx: Tx, id: string) {
  const e = schema.journalEntries;
  const [entry] = await tx
    .select()
    .from(e)
    .where(and(eq(e.sourceType, "lohnbuero"), eq(e.sourceId, id), isNull(e.reversesId)));
  return entry;
}

/** Die Buchung im Journal, wenn sie sich stornieren lässt */
async function zuStornieren(tx: Tx, id: string) {
  const entry = await journalbuchung(tx, id);
  if (!entry) throw new LohnbueroError("Die Lohnbuchung gibt es nicht.");
  const [schon] = await tx.select({ am: lohnbuchungStornos.storniertAt }).from(lohnbuchungStornos).where(eq(lohnbuchungStornos.lohnbuchungId, id));
  if (schon) throw new LohnbueroError("Die Lohnbuchung ist schon storniert.");
  const firma = await openBooks(tx);
  const gesperrt = await datumGesperrt(tx, firma, entry.date);
  if (gesperrt) throw new LohnbueroError(`${gesperrt} ${NACHBERECHNUNG}`);
  return { entry, firma };
}

async function stornieren(tx: Tx, id: string, grund: string): Promise<void> {
  const { entry, firma } = await zuStornieren(tx, id);
  await tx.insert(lohnbuchungStornos).values({ lohnbuchungId: id, grund });
  const lines = await tx.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, entry.id));
  await post(tx, firma, {
    date: entry.date,
    description: `Storno: ${entry.description}`,
    sourceType: "lohnbuero",
    sourceId: id,
    reversesId: entry.id,
    lines: lohnbueroStorno(
      lines.map((l) => ({
        account: l.account,
        debit: l.debit,
        credit: l.credit,
        taxCode: l.taxCode as TaxCode | null,
        basis: l.basis,
        kost1: l.kost1,
        kost2: l.kost2,
      })),
    ),
  });
}

/** Nimmt eine Lohnbuchung zurück; fällt etwas auf, kommt es wie beim Buchen zurück und nichts ist storniert */
export async function lohnbuchungStornieren(actor: string, input: StornoEingabe): Promise<{ ok: true } | { ok: false; hinweise: Hinweis[] }> {
  const { id, grund, gesehen } = stornoSchema.parse(input);
  return withActor(actor, async (tx) => {
    await sperre(tx);
    await zuStornieren(tx, id);
    const hinweise = await hinweiseVorDemStorno(tx, id);
    if (hinweise.some((h) => !gesehen.includes(h.art))) return { ok: false, hinweise };
    await stornieren(tx, id, grund);
    return { ok: true };
  });
}

import { type Cents, formatEuro, inCents, kalenderjahrZeitraum, monatsgrenzen, monatsname } from "@haben/core";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { type KorrekturDifferenz, lohnKorrekturen, type Verrechnungsweg } from "../../db/openbuch/lohn-steuer.ts";
import { zahlungErledigt } from "../../db/openbuch/zahlungen.ts";
import { ausgleichWahl, schreibeWahl } from "./ausgleich-monate.ts";
import { type EigeneAngaben, festeAngaben } from "./berechnung.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { lohnangabeSchema, nimmAusMonat, saveLohnangabe } from "./bezuege-speichern.ts";
import { fehlendeAngaben, LohnError } from "./employees.ts";
import { UserError } from "../../errors.ts";
import { andereSteuern, folgenDer, type KorrekturFolge, steuerSperre } from "./korrektur-folgen.ts";
import { verrechnet } from "./korrektur-offen.ts";
import { entwuerfeNeuRechnen, festschreiben, type Payslip, stornieren } from "./payroll.ts";
import { ladeLohnZahlstaende } from "./zahlstand.ts";

/*
 * Korrektur eines festgeschriebenen Monats (docs/lohn-korrektur.md): Storno, neue Abrechnung und Festschreiben in einem Schritt.
 * Die alte Abrechnung bleibt, wie sie ist. Lohnsteuer und Beiträge gehören in den alten Monat; den Unterschied der Auszahlung
 * verrechnet der nächste Lohn, oder er geht getrennt über die Bank. Was der alte Monat dann noch zu zahlen hat, sagt
 * zahlstand.ts. Die Vorschau rechnet dasselbe und nimmt alles zurück.
 */

const bezug = lohnangabeSchema.shape;
/** Was der Monat anders enthalten soll als bisher; ohne Angaben gelten nur die Stammdaten von heute */
export const aenderungenSchema = z.object({
  id: z.uuid(),
  /** Anderes laufendes Entgelt nur für diesen Monat, null für das reguläre; ohne Angabe bleibt es */
  entgelt: inCents(z.number().int().min(1, "Entgelt fehlt").max(10_000_000_00)).nullable().optional(),
  /** Bezüge und Abzüge, die in diesem Monat nicht zählen sollen */
  entfernen: z.array(z.uuid()).max(50).default([]),
  neu: z
    .array(z.object({ lohnart: bezug.lohnart, bezeichnung: bezug.bezeichnung, menge: bezug.menge, satz: bezug.satz, betrag: bezug.betrag }))
    .max(20)
    .default([]),
  /** Lohnsteuer-Jahresausgleich mit dem Dezember; ohne Angabe bleibt die bisherige Entscheidung */
  jahresausgleich: z.boolean().optional(),
});

/** naechster_lohn: eigene Zeile in der nächsten Abrechnung; getrennt: im alten Monat zu überweisen oder zurückzuzahlen */
const WEGE = ["naechster_lohn", "getrennt"] as const satisfies Verrechnungsweg[];

export const korrekturSchema = aenderungenSchema.extend({
  grund: z.string().trim().min(1, "Nenn den Grund der Korrektur.").max(500),
  verrechnung: z.enum(WEGE),
  gegengeprueft: z.boolean().default(false),
  /** Der alte Betrag ist bezahlt, auch wenn OpenBuch die Zahlung nicht kennt; dann vermerkt es ihn als überwiesen */
  altBezahlt: z.boolean().optional(),
  /** Keiner der Gründe gegen den Jahresausgleich, die nicht in den Abrechnungen stehen (ausgleichSchema) */
  ausgleichBestaetigt: z.boolean().default(false),
});

type Aenderungen = z.output<typeof aenderungenSchema>;

const FELDER = ["brutto", "lohnsteuer", "soli", "kirchensteuer", "svArbeitnehmer", "svArbeitgeber", "netto", "auszahlung"] as const;
export const differenz = (alt: Record<(typeof FELDER)[number], Cents>, neu: Record<(typeof FELDER)[number], Cents>): KorrekturDifferenz =>
  Object.fromEntries(FELDER.map((f) => [f, neu[f] - alt[f]])) as unknown as KorrekturDifferenz;

/** Dieselben Beträge, Tage und Steuern je Art: Es gäbe nichts zu korrigieren */
const gleich = (alt: Payslip, neu: Payslip): boolean =>
  FELDER.every((f) => alt[f] === neu[f]) && alt.svTage === neu.svTage && alt.steuertage === neu.steuertage && !andereSteuern(alt, neu);

/** Erster Monat (JJJJ-MM), der nach dem letzten festgeschriebenen der Person noch offen ist */
async function naechsterLohn(q: Db | Tx, employeeId: string): Promise<{ year: number; month: number }> {
  const p = schema.payslips;
  const [letzte] = await q
    .select({ year: p.year, month: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(desc(p.year), desc(p.month))
    .limit(1);
  if (!letzte) throw new LohnError("Die Abrechnung gibt es nicht.");
  return letzte.month === 12 ? { year: letzte.year + 1, month: 1 } : { year: letzte.year, month: letzte.month + 1 };
}

/** Ab wann sich ein Unterschied mit einem Lohn verrechnen lässt; null nach dem Austritt */
async function verrechnenAb(q: Db | Tx, employeeId: string): Promise<string | null> {
  const { year, month } = await naechsterLohn(q, employeeId);
  const [e] = await q.select({ austritt: schema.employees.austritt }).from(schema.employees).where(eq(schema.employees.id, employeeId));
  const { erster } = monatsgrenzen(year, month);
  return e?.austritt && e.austritt < erster ? null : erster;
}

/** Storniert, ändert den Monat und rechnet ihn neu; gibt die alte und die neue Abrechnung als Entwurf zurück */
async function rechneNeu(tx: Tx, a: Aenderungen, grund: string, heute: string): Promise<{ alt: Payslip; neu: Payslip }> {
  const p = schema.payslips;
  const [alt] = await tx.select().from(p).where(eq(p.id, a.id)).for("update");
  if (!alt) throw new LohnError("Die Abrechnung gibt es nicht.");
  const { employeeId } = alt;
  const von = monatText(alt.year, alt.month);
  const vorNeu = async () => {
    for (const id of a.entfernen) await nimmAusMonat(tx, employeeId, id, von);
    for (const b of a.neu) await saveLohnangabe(tx, { ...b, employeeId, von, intervall: "einmal" });
    if (a.jahresausgleich !== undefined && alt.month === 12) {
      await schreibeWahl(tx, employeeId, alt.year, { durchfuehren: a.jahresausgleich, grund: a.jahresausgleich ? "" : grund.slice(0, 300) });
    }
  };
  const eigene: typeof festeAngaben = (...angaben): EigeneAngaben => ({
    ...festeAngaben(...angaben),
    ...(a.entgelt === undefined ? {} : { entgelt: a.entgelt ?? undefined }),
  });
  const { entwurf, meldung } = await stornieren(tx, { id: a.id, grund }, heute, { vorNeu, eigene });
  if (entwurf === null) throw new LohnError(meldung ?? "Der Monat lässt sich nicht neu rechnen.");
  const [neu] = await tx.select().from(p).where(eq(p.id, entwurf));
  return { alt, neu: neu! };
}

export interface KorrekturVorschau {
  alt: Payslip;
  /** Null mit `fehler`, wenn der Monat sich so nicht rechnen lässt */
  neu: Payslip | null;
  fehler: string | null;
  differenz: KorrekturDifferenz | null;
  folgen: KorrekturFolge[];
  /** Erster Monat, dessen Lohn den Unterschied verrechnen kann */
  verrechnenAb: string | null;
  gegenpruefen: boolean;
  /** Was von der alten Abrechnung nach allem, was OpenBuch weiß, noch nicht bezahlt ist */
  altOffen: Cents;
  /** Es kommt etwas anderes heraus als bisher */
  geaendert: boolean;
  /** Ob der Dezember den Jahresausgleich enthalten soll; null in den übrigen Monaten */
  ausgleich: boolean | null;
}

/** Nimmt die Transaktion zurück und trägt das Ergebnis hinaus */
class Zurueck extends Error {
  constructor(readonly ergebnis: Pick<KorrekturVorschau, "neu" | "differenz" | "folgen" | "fehler" | "gegenpruefen" | "geaendert">) {
    super();
  }
}

/** Alt, neu und Unterschied, ohne etwas zu speichern */
export async function korrekturVorschau(actor: string, input: z.input<typeof aenderungenSchema>, heute: string): Promise<KorrekturVorschau> {
  const a = aenderungenSchema.parse(input);
  const alt = await festgeschriebene(db, a.id);
  const basis = {
    alt,
    verrechnenAb: await verrechnenAb(db, alt.employeeId),
    altOffen: (await ladeLohnZahlstaende(db)).get(alt.id)?.offen ?? 0,
    ausgleich: alt.month === 12 ? (a.jahresausgleich ?? (await ausgleichWahl(db, alt.employeeId, alt.year))) : null,
  };
  try {
    return await withActor(actor, async (tx) => {
      const { neu } = await rechneNeu(tx, a, "Vorschau", heute);
      const d = differenz(alt, neu);
      const fehlend = fehlendeAngaben(neu.mitarbeiter, neu);
      const fehler = fehlend.length > 0 ? `Für die Entgeltbescheinigung fehlt: ${fehlend.join(", ")}.` : await steuerSperre(tx, alt, neu, heute);
      const folgen = await folgenDer(tx, alt, neu, d, heute);
      throw new Zurueck({ neu, differenz: d, folgen, fehler, gegenpruefen: neu.gegenpruefen, geaendert: !gleich(alt, neu) });
    });
  } catch (error) {
    if (error instanceof Zurueck) return { ...basis, ...error.ergebnis };
    // Auch ein abgeschlossenes Jahr der Buchhaltung ist ein Grund, der auf die Seite gehört
    if (error instanceof UserError) return { ...basis, neu: null, differenz: null, folgen: [], fehler: error.message, gegenpruefen: false, geaendert: false };
    throw error;
  }
}

async function festgeschriebene(q: Db | Tx, id: string): Promise<Payslip> {
  const p = schema.payslips;
  const [zeile] = await q
    .select({ p, storno: schema.payslipCancellations.id })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(eq(p.id, id));
  if (!zeile) throw new LohnError("Die Abrechnung gibt es nicht.");
  if (!zeile.p.lockedAt) throw new LohnError("Ein Entwurf braucht keine Korrektur. Rechne ihn neu.");
  if (zeile.storno) throw new LohnError("Die Abrechnung ist schon storniert.");
  return zeile.p;
}

/** Bezahlt, ohne dass OpenBuch die Zahlung kennt: derselbe Vermerk wie unter „Überweisungen“, dort lässt er sich zurücknehmen */
async function alsBezahltVermerken(tx: Tx, actor: string, alt: Payslip, betrag: Cents, schonVermerkt: Cents): Promise<void> {
  const { vorname, nachname } = alt.mitarbeiter;
  await tx.insert(zahlungErledigt).values({
    schluessel: `lohn:${alt.id}`,
    erledigt: true,
    titel: `${vorname} ${nachname}`,
    untertitel: `Lohn ${monatsname(alt.year, alt.month)}`,
    betrag: betrag + schonVermerkt,
    createdBy: actor,
  });
}

/** Korrigiert den Monat: alte Abrechnung storniert, neue festgeschrieben und gebucht, Unterschied festgehalten */
export async function korrigieren(actor: string, input: z.input<typeof korrekturSchema>, heute: string): Promise<{ id: string }> {
  const { grund, verrechnung, gegengeprueft, ausgleichBestaetigt, altBezahlt, ...a } = korrekturSchema.parse(input);
  if (a.jahresausgleich && !ausgleichBestaetigt) throw new LohnError("Bestätige, dass keiner der genannten Gründe gegen den Jahresausgleich spricht.");
  return withActor(actor, async (tx) => {
    const vorher = await festgeschriebene(tx, a.id);
    const ab = await verrechnenAb(tx, vorher.employeeId);
    const stand = (await ladeLohnZahlstaende(tx)).get(a.id);
    const { alt, neu } = await rechneNeu(tx, a, grund, heute);
    const d = differenz(alt, neu);
    if (gleich(alt, neu)) throw new LohnError("Es kommt dasselbe heraus wie bisher. Ändere zuerst die Stammdaten oder die Bezüge.");
    const sperre = await steuerSperre(tx, alt, neu, heute);
    if (sperre) throw new LohnError(sperre);
    if (verrechnung === "naechster_lohn" && ab === null)
      throw new LohnError("Nach dem Austritt gibt es keinen nächsten Lohn. Gleich den Unterschied getrennt aus.");
    if (stand && stand.offen > 0 && d.auszahlung !== 0) {
      if (altBezahlt) await alsBezahltVermerken(tx, actor, alt, stand.offen, stand.gezahlt.vermerk);
      else if (altBezahlt === undefined && verrechnung === "getrennt")
        throw new LohnError(
          `Für ${monatsname(alt.year, alt.month)} kennt OpenBuch keine Zahlung über ${formatEuro(stand.offen)}. Sag dazu, ob der alte Betrag schon bezahlt ist.`,
        );
    }
    await festschreiben(tx, { id: neu.id, gegengeprueft }, heute);
    const [zeile] = await tx
      .insert(lohnKorrekturen)
      .values({
        employeeId: alt.employeeId,
        jahr: alt.year,
        monat: alt.month,
        altPayslipId: alt.id,
        neuPayslipId: neu.id,
        grund,
        verrechnung,
        verrechnenAb: verrechnung === "naechster_lohn" ? ab : null,
        differenz: d,
        datum: heute,
      })
      .returning({ id: lohnKorrekturen.id });
    // Spätere Entwürfe verrechnen den Unterschied und rechnen mit dem neuen Stand des Jahres
    await entwuerfeNeuRechnen(tx, alt.employeeId, ab ?? monatsgrenzen(alt.year, alt.month).erster);
    return { id: zeile!.id };
  });
}

export const mehrereSchema = korrekturSchema
  .pick({ grund: true, verrechnung: true, gegengeprueft: true, altBezahlt: true })
  .extend({ ids: z.array(z.uuid()).min(1, "Wähl mindestens einen Monat aus.").max(200) });

/** Korrigiert mehrere Monate, ältere zuerst; was nicht geht, steht mit dem Grund in `fehler` und hält die übrigen nicht auf */
export async function mehrereKorrigieren(actor: string, input: z.input<typeof mehrereSchema>, heute: string) {
  const { ids, ...rest } = mehrereSchema.parse(input);
  const p = schema.payslips;
  const zeilen = await db
    .select({ id: p.id, year: p.year, month: p.month, mitarbeiter: p.mitarbeiter })
    .from(p)
    .where(sql`${p.id} in ${ids}`)
    .orderBy(p.year, p.month);
  const fehler: { name: string; meldung: string }[] = [];
  for (const z of zeilen) {
    try {
      await korrigieren(actor, { ...rest, id: z.id }, heute);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      fehler.push({ name: `${z.mitarbeiter.vorname} ${z.mitarbeiter.nachname}, ${monatsname(z.year, z.month)}`, meldung: error.message });
    }
  }
  return { korrigiert: zeilen.length - fehler.length, fehler };
}

export const wegSchema = z.object({ id: z.uuid(), verrechnung: z.enum(WEGE) });

/** Ändert den Ausgleich, solange noch nichts davon in einer Abrechnung steht, etwa weil die Person inzwischen ausgeschieden ist */
export async function wegAendern(actor: string, input: z.input<typeof wegSchema>): Promise<void> {
  const { id, verrechnung } = wegSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [k] = await tx.select().from(lohnKorrekturen).where(eq(lohnKorrekturen.id, id)).for("update");
    if (!k?.neuPayslipId) throw new LohnError("Diese Korrektur gibt es nicht.");
    if ((await verrechnet(tx, k.employeeId)).has(id)) throw new LohnError("Ein Teil ist schon mit einem Lohn verrechnet. Der Rest folgt mit dem nächsten.");
    const ab = verrechnung === "naechster_lohn" ? await verrechnenAb(tx, k.employeeId) : null;
    if (verrechnung === "naechster_lohn" && ab === null) throw new LohnError("Nach dem Austritt gibt es keinen nächsten Lohn.");
    await tx.update(lohnKorrekturen).set({ verrechnung, verrechnenAb: ab }).where(eq(lohnKorrekturen.id, id));
    await entwuerfeNeuRechnen(tx, k.employeeId, k.verrechnenAb ?? ab ?? kalenderjahrZeitraum(k.jahr).von);
  });
}

/** Bezüge und Abzüge, die im Monat einer Abrechnung zählen, zur Auswahl in der Korrektur */
export async function bezuegeDesMonats(p: Pick<Payslip, "employeeId" | "year" | "month">) {
  return (await angabenVon(db, [p.employeeId])).filter((a) => gilt(a, monatText(p.year, p.month)));
}

import { isDeepStrictEqual } from "node:util";
import { addDays, type Cents, formatEuro, inCents, kalenderjahrZeitraum, type LohnZahlstand, monatsgrenzen, monatsname } from "@haben/core";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { type KorrekturDifferenz, lohnKorrekturen, type Verrechnungsweg } from "../../db/openbuch/lohn-steuer.ts";
import { zahlungErledigt } from "../../db/openbuch/zahlungen.ts";
import { ausgleichWahl, schreibeWahl } from "./ausgleich-monate.ts";
import { type EigeneAngaben, festeAngaben, unklaresEntgelt } from "./berechnung.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { lohnangabeSchema, nimmAusMonat, saveLohnangabe } from "./bezuege-speichern.ts";
import { fehlendeAngaben, LohnError } from "./employees.ts";
import { UserError } from "../../errors.ts";
import { andereSteuern, folgenDer, type KorrekturFolge, steuerSperre } from "./korrektur-folgen.ts";
import { KORREKTUR_ZAEHLT, verrechnet } from "./korrektur-offen.ts";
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
    .array(
      z.object({
        lohnart: bezug.lohnart,
        bezeichnung: bezug.bezeichnung,
        menge: bezug.menge,
        satz: bezug.satz,
        betrag: bezug.betrag,
        unpfaendbar: bezug.unpfaendbar,
      }),
    )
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

/** Je Lohnart und Gläubiger, was nach dem Netto dazukommt oder abgeht */
const nachNetto = (p: Payslip): Record<string, Cents> => {
  const posten = p.bestandteile.filter((b) => b.wirkung === "netto").map((b) => [`${b.lohnart ?? ""} ${b.dritte?.id ?? ""}`, b.betrag] as const);
  return Object.fromEntries([...new Set(posten.map(([art]) => art))].map((art) => [art, posten.reduce((s, [a, betrag]) => s + (a === art ? betrag : 0), 0)]));
};

/**
 * Dieselben Beträge, Tage und Steuern je Art: Es gäbe nichts zu korrigieren. Auch bei gleicher Auszahlung kann sich etwas
 * ändern: Nachgetragene Auslagen tilgen dann einen Vorschuss, und der nächste Lohn zieht weniger ab.
 */
const gleich = (alt: Payslip, neu: Payslip): boolean =>
  FELDER.every((f) => alt[f] === neu[f]) &&
  alt.svTage === neu.svTage &&
  alt.steuertage === neu.steuertage &&
  !andereSteuern(alt, neu) &&
  isDeepStrictEqual(nachNetto(alt), nachNetto(neu));

/** Letzter Monat der Person, dessen Abrechnung festgeschrieben ist und gilt */
async function letzterLohn(q: Db | Tx, employeeId: string): Promise<{ year: number; month: number } | undefined> {
  const p = schema.payslips;
  const [letzter] = await q
    .select({ year: p.year, month: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(desc(p.year), desc(p.month))
    .limit(1);
  return letzter;
}

/** Erster Tag des Monats, ab dem sich ein Unterschied mit einem Lohn verrechnen lässt; null nach dem Austritt */
export async function verrechnenAb(q: Db | Tx, employeeId: string): Promise<string | null> {
  const letzter = await letzterLohn(q, employeeId);
  const [e] = await q
    .select({ eintritt: schema.employees.eintritt, austritt: schema.employees.austritt })
    .from(schema.employees)
    .where(eq(schema.employees.id, employeeId));
  const erster = letzter ? addDays(monatsgrenzen(letzter.year, letzter.month).letzter, 1) : `${e!.eintritt.slice(0, 7)}-01`;
  return e?.austritt && e.austritt < erster ? null : erster;
}

/** Zu einem Monat mit Fehlzeit, bei dem niemand festhielt, ob das Entgelt eingetragen war (unklaresEntgelt) */
export const entgeltFrage = (entgelt: Cents): string =>
  `Öffne den Monat und sag dazu, ob das Entgelt von ${formatEuro(entgelt)} von Hand eingetragen war. OpenBuch hat das damals nicht festgehalten.`;

interface NeuGerechnet {
  alt: Payslip;
  /** Entwurf der neuen Abrechnung und das Entgelt, mit dem er gerechnet ist */
  neu: Payslip;
  eigene: EigeneAngaben;
  /** Entgelt, von dem nur die Person weiß, ob es von Hand eingetragen war */
  entgeltUnklar: Cents | null;
}

/** Storniert, ändert den Monat und rechnet ihn neu */
async function rechneNeu(tx: Tx, a: Aenderungen, grund: string, heute: string): Promise<NeuGerechnet> {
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
  const gerechnet: Pick<NeuGerechnet, "eigene" | "entgeltUnklar"> = { eigene: {}, entgeltUnklar: null };
  const eigene: typeof festeAngaben = (...angaben) => {
    gerechnet.entgeltUnklar = unklaresEntgelt(...angaben);
    gerechnet.eigene = { ...festeAngaben(...angaben), ...(a.entgelt === undefined ? {} : { entgelt: a.entgelt ?? undefined }) };
    return gerechnet.eigene;
  };
  const { entwurf, meldung } = await stornieren(tx, { id: a.id, grund }, heute, { vorNeu, eigene });
  if (entwurf === null) throw new LohnError(meldung ?? "Der Monat lässt sich nicht neu rechnen.");
  const [neu] = await tx.select().from(p).where(eq(p.id, entwurf));
  return { alt, neu: neu!, ...gerechnet };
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
  /** Entgelt des Monats, von dem nur die Person weiß, ob es von Hand eingetragen war; sonst null */
  entgeltUnklar: Cents | null;
}

/** Nimmt die Transaktion zurück und trägt das Ergebnis hinaus */
class Zurueck extends Error {
  constructor(readonly ergebnis: Pick<KorrekturVorschau, "neu" | "differenz" | "folgen" | "fehler" | "gegenpruefen" | "geaendert" | "entgeltUnklar">) {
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
    altOffen: (await ladeLohnZahlstaende(db)).staende.get(alt.id)?.offen ?? 0,
    ausgleich: alt.month === 12 ? (a.jahresausgleich ?? (await ausgleichWahl(db, alt.employeeId, alt.year))) : null,
  };
  try {
    return await withActor(actor, async (tx) => {
      const { neu, entgeltUnklar } = await rechneNeu(tx, a, "Vorschau", heute);
      const d = differenz(alt, neu);
      const fehlend = fehlendeAngaben(neu.mitarbeiter, neu);
      const fehler =
        entgeltUnklar !== null && a.entgelt === undefined
          ? `Sag oben dazu, ob das Entgelt von ${formatEuro(entgeltUnklar)} von Hand eingetragen war.`
          : fehlend.length > 0
            ? `Für die Entgeltbescheinigung fehlt: ${fehlend.join(", ")}.`
            : await steuerSperre(tx, alt, neu, heute);
      const folgen = await folgenDer(tx, alt, neu, d, heute);
      throw new Zurueck({ neu, differenz: d, folgen, fehler, gegenpruefen: neu.gegenpruefen, geaendert: !gleich(alt, neu), entgeltUnklar });
    });
  } catch (error) {
    if (error instanceof Zurueck) return { ...basis, ...error.ergebnis };
    // Auch ein abgeschlossenes Jahr der Buchhaltung ist ein Grund, der auf die Seite gehört
    if (error instanceof UserError)
      return { ...basis, neu: null, differenz: null, folgen: [], fehler: error.message, gegenpruefen: false, geaendert: false, entgeltUnklar: null };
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
async function alsBezahltVermerken(tx: Tx, actor: string, alt: Payslip, betrag: Cents): Promise<void> {
  const { vorname, nachname } = alt.mitarbeiter;
  const schluessel = `lohn:${alt.id}`;
  const e = zahlungErledigt;
  // Je Abrechnung gilt der letzte Vermerk; was zu einer früheren des Monats vermerkt ist, zählt für sich
  const [bisher] = await tx.select({ erledigt: e.erledigt, betrag: e.betrag }).from(e).where(eq(e.schluessel, schluessel)).orderBy(desc(e.createdAt)).limit(1);
  await tx.insert(e).values({
    schluessel,
    erledigt: true,
    titel: `${vorname} ${nachname}`,
    untertitel: `Lohn ${monatsname(alt.year, alt.month)}`,
    betrag: betrag + (bisher?.erledigt ? bisher.betrag : 0),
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
    const stand = (await ladeLohnZahlstaende(tx)).staende.get(a.id);
    const { alt, neu, eigene, entgeltUnklar } = await rechneNeu(tx, a, grund, heute);
    if (entgeltUnklar !== null && a.entgelt === undefined) throw new LohnError(entgeltFrage(entgeltUnklar));
    const d = differenz(alt, neu);
    if (gleich(alt, neu)) throw new LohnError("Es kommt dasselbe heraus wie bisher. Ändere zuerst die Stammdaten oder die Bezüge.");
    const sperre = await steuerSperre(tx, alt, neu, heute);
    if (sperre) throw new LohnError(sperre);
    if (verrechnung === "naechster_lohn" && ab === null)
      throw new LohnError("Nach dem Austritt gibt es keinen nächsten Lohn. Gleich den Unterschied getrennt aus.");
    if (stand && stand.offen > 0 && d.auszahlung !== 0) {
      if (altBezahlt) await alsBezahltVermerken(tx, actor, alt, stand.offen);
      else if (altBezahlt === undefined && verrechnung === "getrennt")
        throw new LohnError(
          `Für ${monatsname(alt.year, alt.month)} kennt OpenBuch keine Zahlung über ${formatEuro(stand.offen)}. Sag dazu, ob der alte Betrag schon bezahlt ist.`,
        );
    }
    await festschreiben(tx, { id: neu.id, gegengeprueft }, heute, eigene);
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

type Korrektur = typeof lohnKorrekturen.$inferSelect;

/** Was für den Ausgleich einer Korrektur zählt: ob sie nach einem Storno noch gilt, was verrechnet ist, der nächste Lohn und der Zahlstand des Monats */
export interface Ausgleichsstand {
  gilt: boolean;
  verrechnet: Cents;
  /** Erster Monat, dessen Lohn verrechnen kann; null nach dem Austritt */
  ab: string | null;
  monat: LohnZahlstand | undefined;
}

/**
 * Womit sich der Unterschied statt wie bisher ausgleichen lässt; null, wenn schon etwas davon bezahlt oder zurückgezahlt ist:
 * Der nächste Lohn zahlte es sonst noch einmal. Ist schon ein Teil verrechnet, geht der Rest nur getrennt, wenn kein Lohn mehr kommt.
 */
export function andererWeg(k: Pick<Korrektur, "neuPayslipId" | "verrechnung" | "differenz">, s: Ausgleichsstand): (typeof WEGE)[number] | null {
  const rest = k.differenz.auszahlung - s.verrechnet;
  if (!k.neuPayslipId || !s.gilt || rest === 0) return null;
  if (k.verrechnung === "naechster_lohn") return s.verrechnet === 0 || s.ab === null ? "getrennt" : null;
  if (k.verrechnung !== "getrennt" || s.ab === null || !s.monat) return null;
  return (rest > 0 ? s.monat.offen >= rest : s.monat.ueberzahlt >= -rest) ? "naechster_lohn" : null;
}

/** Zahlstand der gültigen Abrechnung des Monats, den die Korrektur betrifft */
async function monatsstand(tx: Tx, { employeeId, jahr, monat }: Korrektur): Promise<LohnZahlstand | undefined> {
  const p = schema.payslips;
  const [gueltige] = await tx
    .select({ id: p.id })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, jahr), eq(p.month, monat), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  return gueltige && (await ladeLohnZahlstaende(tx)).staende.get(gueltige.id);
}

/** Ändert den Ausgleich, solange nichts davon bezahlt ist, etwa weil die Person inzwischen ausgeschieden ist */
export async function wegAendern(actor: string, input: z.input<typeof wegSchema>): Promise<void> {
  const { id, verrechnung } = wegSchema.parse(input);
  await withActor(actor, async (tx) => {
    // Dieselbe Sperre wie beim Erzeugen einer Überweisung (zahlungen/posten.ts): Sonst ginge der Unterschied gerade hinaus
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch_ueberweisungen'))`);
    const [zeile] = await tx.select({ k: lohnKorrekturen, gilt: KORREKTUR_ZAEHLT }).from(lohnKorrekturen).where(eq(lohnKorrekturen.id, id)).for("update");
    if (!zeile?.k.neuPayslipId) throw new LohnError("Diese Korrektur gibt es nicht.");
    const { k, gilt } = zeile;
    if (k.verrechnung === verrechnung) return;
    const ab = await verrechnenAb(tx, k.employeeId);
    if (verrechnung === "naechster_lohn" && ab === null) throw new LohnError("Nach dem Austritt gibt es keinen nächsten Lohn.");
    const schon = (await verrechnet(tx, k.employeeId)).get(id)?.betrag ?? 0;
    if (andererWeg(k, { gilt, verrechnet: schon, ab, monat: await monatsstand(tx, k) }) !== verrechnung)
      throw new LohnError(
        schon !== 0 && verrechnung === "getrennt"
          ? "Ein Teil ist schon mit einem Lohn verrechnet. Der Rest folgt mit dem nächsten."
          : "Der Unterschied ist schon ganz oder zum Teil ausgeglichen oder gilt nicht mehr. Der nächste Lohn zahlte ihn sonst noch einmal.",
      );
    await tx
      .update(lohnKorrekturen)
      .set({ verrechnung, verrechnenAb: verrechnung === "naechster_lohn" ? ab : null })
      .where(eq(lohnKorrekturen.id, id));
    await entwuerfeNeuRechnen(tx, k.employeeId, k.verrechnenAb ?? ab ?? kalenderjahrZeitraum(k.jahr).von);
  });
}

/** Bezüge und Abzüge, die im Monat einer Abrechnung zählen, zur Auswahl in der Korrektur */
export async function bezuegeDesMonats(p: Pick<Payslip, "employeeId" | "year" | "month">) {
  return (await angabenVon(db, [p.employeeId])).filter((a) => gilt(a, monatText(p.year, p.month)));
}

import {
  type Abwesenheit,
  type Ausfalltag,
  ausfallInKrankheit,
  ausfalltage,
  type Bestandteil,
  type Cents,
  formatEuro,
  formatHundredths,
  istStundenlohn,
  istZuschlag,
  type KurzarbeitMonat,
  LOHNARTEN,
  monatsgrenzen,
  monatsname,
  ZUSCHLAG_FORTZAHLUNG,
  zuschlagArt,
  zuschlagBetrag,
  zuschlagBezugVor,
  type ZuschlagDurchschnitt,
  zuschlagDurchschnitt,
  type ZuschlagFortzahlung,
  type ZuschlagMonat,
  zuschlagMonate,
} from "@haben/core";
import { and, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import type { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { ausfallSchema } from "./ausfall.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { ersetzeImMonat } from "./bezuege-speichern.ts";
import { angabenVon, gilt, grundlohnsatzVon, type Lohnangabe, monatText, postenVon } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { kurzarbeitVon } from "./kurzarbeit-daten.ts";
import { type Employee, type EmployeeRow, imMonat, ladeLohndaten, type Lohndaten } from "./lohndaten.ts";
import { ladeFeiertage } from "./lohnbetrieb.ts";
import { beschaeftigteImMonat, payslipsImMonat } from "./payroll.ts";

/*
 * Zuschläge für Nacht, Sonntag und Feiertag in Zeiten ohne Arbeit (docs/lohn-bezuege.md): OpenBuch rechnet den Durchschnitt der drei
 * Monate davor, zeigt die Rechnung und trägt den Betrag auf Klick ein.
 */

export interface ZuschlagOffen {
  lohnart: ZuschlagFortzahlung;
  /** null, solange der Geburtstermin fehlt oder das Verbot nur für einen Teil der Stunden gilt */
  betrag: Cents | null;
  eingetragen: Cents;
  /** Wie der Betrag entsteht, je Zeit ein Satz */
  rechnung: string[];
}

type Stand = Pick<Employee, "arbeitszeit" | "arbeitetFeiertags" | "stundenlohn" | "monatsgehalt">;

interface Quellen {
  abwesenheiten: Map<string, readonly Abwesenheit[]>;
  feiertage: (jahr: number) => ReadonlyMap<string, string>;
}

const ausfallVon = (g: Quellen, e: EmployeeRow, s: Stand, jahr: number, monat: number) => {
  const abwesenheiten = g.abwesenheiten.get(e.id) ?? [];
  return ausfalltage({
    ...{ jahr, monat, eintritt: e.eintritt, austritt: e.austritt, arbeitszeit: s.arbeitszeit, abwesenheiten },
    feiertage: s.arbeitetFeiertags ? new Map() : g.feiertage(jahr),
    fortzahlung: fortzahlungVon(abwesenheiten, e),
  });
};

type Kurzarbeit = Pick<KurzarbeitMonat, "ausfall" | "krank" | "sollStunden">;

/** Wegen Kurzarbeit ausgefallene Stunden außerhalb von Krankheit; die an kranken Tagen stecken schon in den Fehlzeiten */
function kurzarbeitStunden(k: Kurzarbeit | undefined, { tage }: ReturnType<typeof ausfalltage>): number {
  if (!k) return 0;
  const stunden = (gilt: (t: Ausfalltag) => boolean) => Math.round(tage.filter(gilt).reduce((s, t) => s + t.stunden, 0));
  const krank = stunden((t) => t.art === "krankenlohn");
  return k.ausfall + k.krank - ausfallInKrankheit(k, { krank, voll: stunden((t) => t.art !== null) - krank });
}

/** Geleistete Stunden: beim Stundenlohn die eingetragenen, sonst die vereinbarten ohne Fehlzeiten, Feiertage und Kurzarbeit */
function geleistet(
  bestandteile: readonly Pick<Bestandteil, "lohnart" | "menge">[],
  ausfall: ReturnType<typeof ausfalltage>,
  k: Kurzarbeit | undefined,
): number {
  if (bestandteile.some((b) => istStundenlohn(b.lohnart))) return bestandteile.filter((b) => b.lohnart === "stunden").reduce((s, b) => s + (b.menge ?? 0), 0);
  return Math.max(Math.round(ausfall.tage.reduce((s, t) => s - t.stunden, ausfall.vereinbart)) - kurzarbeitStunden(k, ausfall), 0);
}

const summeZuschlaege = (posten: readonly { lohnart?: string; betrag: Cents }[]): Cents =>
  posten.reduce((s, b) => (istZuschlag(b.lohnart) ? s + b.betrag : s), 0);

type Monat = ZuschlagMonat & { n: number };
const nameVon = (n: number) => monatsname(Math.floor(n / 12), (n % 12) + 1);
const zeitraum = (monate: readonly Monat[]): string => {
  const [von, bis] = [Math.min(...monate.map((m) => m.n)), Math.max(...monate.map((m) => m.n))];
  return von === bis ? nameVon(von) : `${nameVon(von)} bis ${nameVon(bis)}`;
};

/** Je Zeit ohne Arbeit eine Gruppe von Tagen: Feiertage zusammen, sonst je Abwesenheit */
function gruppen(tage: readonly Ausfalltag[]) {
  const alle = new Map<string, { art: ZuschlagFortzahlung; abwesenheit: Abwesenheit | null; stunden: number }>();
  for (const t of tage) {
    const art = zuschlagArt(t);
    if (!art) continue;
    const abwesenheit = art === "zuschlag_feiertag" ? null : t.abwesenheit;
    const key = `${art}:${abwesenheit?.id ?? ""}`;
    alle.set(key, { art, abwesenheit, stunden: (alle.get(key)?.stunden ?? 0) + t.stunden });
  }
  return [...alle.values()].map((g) => ({ ...g, stunden: Math.round(g.stunden) }));
}

/** Festgeschriebene, nicht stornierte Abrechnungen; das Beschäftigungsverbot greift bis zu 13 Monate zurück */
async function abrechnungenVon(q: Db | Tx, ids: readonly string[], jahr: number) {
  const p = schema.payslips;
  return q
    .select({ employeeId: p.employeeId, jahr: p.year, monat: p.month, bestandteile: p.bestandteile, sv: p.sv })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(inArray(p.employeeId, [...ids]), gte(p.year, jahr - 2), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
}

type Gruppe = ReturnType<typeof gruppen>[number];

/** Warum es keinen Vorschlag gibt, obwohl Zuschläge weiterzuzahlen sind; null, wenn sich der Betrag rechnen lässt */
function ohneVorschlag(g: Gruppe, vor: string | null, d: ZuschlagDurchschnitt | null, kurzarbeit: boolean): string | null {
  // Für ausgefallene Stunden gibt es an kranken Tagen keinen Lohn und an Feiertagen höchstens so viel wie das Kurzarbeitergeld
  if (kurzarbeit && (g.art === "zuschlag_krank" || g.art === "zuschlag_feiertag"))
    return "In diesem Monat ist Kurzarbeit: Für kranke Tage und Feiertage stehen Zuschläge nur für die Stunden zu, die nicht ausgefallen wären (§ 2 Abs. 2, § 4 Abs. 3 EFZG). Trag sie selbst ein.";
  if (g.abwesenheit?.angaben?.teilweise) return "Das Verbot gilt nur für einen Teil der Stunden: Trag die fehlenden Zuschläge selbst ein.";
  if (vor === null) return "Für den Durchschnitt fehlt der voraussichtliche Geburtstermin an der Abwesenheit.";
  if (g.art === "zuschlag_verbot" && !d) return "Aus den drei Monaten vor der Schwangerschaft gibt es keine Abrechnung: Trag die Zuschläge selbst ein.";
  return null;
}

const jeStundeText = (cent: number) => (cent / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function rechnungText(g: Gruppe, d: ZuschlagDurchschnitt, monate: readonly Monat[]): string {
  const woher = `${formatEuro(d.zuschlaege)} Zuschlägen in ${formatHundredths(d.stunden)} Stunden, ${zeitraum(monate)}${d.angepasst ? ", mit dem Lohn von heute" : ""}`;
  return `${ZUSCHLAG_FORTZAHLUNG[g.art]}: ${formatHundredths(g.stunden)} Stunden × ${jeStundeText(d.jeStunde)} € aus ${woher}.`;
}

/** Je Person, wo eingetragene und gerechnete Zuschläge auseinandergehen */
export async function zuschlaegeOffen(q: Db | Tx, personen: readonly Employee[], jahr: number, monat: number): Promise<Map<string, ZuschlagOffen[]>> {
  const ids = personen.filter((e) => e.art !== "ggf" && e.arbeitszeit.some((h) => h > 0)).map((e) => e.id);
  if (ids.length === 0) return new Map();
  const [abrechnungen, alleAngaben] = [await abrechnungenVon(q, ids, jahr), await angabenVon(q, ids)];
  const mitZuschlag = new Set([
    ...abrechnungen.filter((a) => summeZuschlaege(a.bestandteile) > 0).map((a) => a.employeeId),
    ...alleAngaben.filter((a) => istZuschlag(a.lohnart)).map((a) => a.employeeId),
  ]);
  const betroffen = personen.filter((e) => ids.includes(e.id) && mitZuschlag.has(e.id));
  if (betroffen.length === 0) return new Map();
  const betroffeneIds = betroffen.map((e) => e.id);
  const daten = await ladeLohndaten(q, betroffeneIds);
  const quellen: Quellen = { abwesenheiten: await ladeAbwesenheiten(q, betroffeneIds), feiertage: await ladeFeiertage(q) };
  const ergebnis = new Map<string, ZuschlagOffen[]>();
  for (const e of betroffen) {
    const angaben = alleAngaben.filter((a) => a.employeeId === e.id && gilt(a, monatText(jahr, monat)));
    const offen = await offeneVon(q, e, angaben, { jahr, monat, quellen, daten, abrechnungen: abrechnungen.filter((a) => a.employeeId === e.id) });
    if (offen.length > 0) ergebnis.set(e.id, offen);
  }
  return ergebnis;
}

interface Kontext {
  jahr: number;
  monat: number;
  quellen: Quellen;
  daten: Lohndaten;
  abrechnungen: Awaited<ReturnType<typeof abrechnungenVon>>;
}

async function offeneVon(q: Db | Tx, e: Employee, angaben: readonly Lohnangabe[], k: Kontext): Promise<ZuschlagOffen[]> {
  const jetzt = ausfallVon(k.quellen, e, e, k.jahr, k.monat);
  const satz = grundlohnsatzVon(e);
  const { kurzarbeit } = await kurzarbeitVon(q, e, k.jahr, k.monat);
  const festgeschrieben = (n: number): Monat[] => {
    const a = k.abrechnungen.find((x) => x.jahr * 12 + x.monat - 1 === n);
    if (!a) return [];
    const stand = k.daten.imMonat(e, a.jahr, a.monat);
    const stunden = geleistet(a.bestandteile, ausfallVon(k.quellen, e, stand, a.jahr, a.monat), a.sv.kurzarbeit);
    return [{ n, zuschlaege: summeZuschlaege(a.bestandteile), stunden, grundlohn: grundlohnsatzVon(stand) }];
  };
  /** Ohne Abrechnung davor, etwa im ersten Monat, zählt der Monat selbst */
  const laufend = async (): Promise<Monat[]> => {
    const posten = await Promise.all(angaben.filter((a) => istZuschlag(a.lohnart)).map((a) => postenVon(q, e, a)));
    const eingetragen = angaben.map(({ lohnart, menge }) => ({ lohnart, menge: menge ?? 0 }));
    return [{ n: k.jahr * 12 + k.monat - 1, zuschlaege: summeZuschlaege(posten), stunden: geleistet(eingetragen, jetzt, kurzarbeit), grundlohn: satz }];
  };
  const zeilen = new Map<ZuschlagFortzahlung, ZuschlagOffen>();
  for (const g of gruppen(jetzt.tage)) {
    const vor = zuschlagBezugVor(g.art, monatsgrenzen(k.jahr, k.monat).erster, g.abwesenheit);
    const davor = vor === null ? [] : zuschlagMonate(vor).flatMap(festgeschrieben);
    const monate = davor.length > 0 || g.art === "zuschlag_verbot" ? davor : await laufend();
    const d = zuschlagDurchschnitt(g.art, monate, satz);
    const grund = ohneVorschlag(g, vor, d, kurzarbeit !== undefined);
    if (grund === null && (d === null || d.jeStunde === 0)) continue;
    const betrag = grund === null && d ? zuschlagBetrag(g.stunden, d) : null;
    const bisher = zeilen.get(g.art) ?? {
      ...{ lohnart: g.art, betrag: 0, rechnung: [] },
      eingetragen: angaben.filter((a) => a.lohnart === g.art).reduce((s, a) => s + (a.betrag ?? 0), 0),
    };
    zeilen.set(g.art, {
      ...bisher,
      betrag: betrag === null || bisher.betrag === null ? null : bisher.betrag + betrag,
      rechnung: [...bisher.rechnung, grund ?? rechnungText(g, d!, monate)],
    });
  }
  return [...zeilen.values()].filter((z) => (z.betrag === null ? z.eingetragen === 0 : z.betrag !== z.eingetragen));
}

/** Für die Seite Lohn: alle, deren Monat noch nicht festgeschrieben ist */
export async function zuschlaegeDesMonats(jahr: number, monat: number): Promise<{ employeeId: string; offen: ZuschlagOffen[] }[]> {
  const fest = (await payslipsImMonat(jahr, monat, db)).filter((p) => p.lockedAt && !p.storno).map((p) => p.employeeId);
  const personen = (await beschaeftigteImMonat(jahr, monat, db)).filter((e) => !fest.includes(e.id) && !vermerkImMonat(e, jahr, monat));
  return [...(await zuschlaegeOffen(db, personen, jahr, monat))].map(([employeeId, offen]) => ({ employeeId, offen }));
}

export const zuschlaegeText = (offen: readonly ZuschlagOffen[]): string =>
  `Zuschläge ohne Arbeit weiterzahlen: ${offen
    .map(({ lohnart, betrag, eingetragen, rechnung }) =>
      betrag === null ? rechnung.join(" ") : `${LOHNARTEN[lohnart].name} ${formatEuro(betrag)} (eingetragen ${formatEuro(eingetragen)}).`,
    )
    .join(" ")}`;

/** Trägt die gerechneten Zuschläge ein, an Stelle der bisherigen für diesen Monat */
export async function zuschlaegeUebernehmen(actor: string, input: z.input<typeof ausfallSchema>): Promise<void> {
  const { employeeId, jahr, monat } = ausfallSchema.parse(input);
  await withActor(actor, async (tx) => {
    const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    const [e] = await imMonat(tx, rows, jahr, monat);
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const offen = (await zuschlaegeOffen(tx, [e], jahr, monat)).get(employeeId) ?? [];
    const neu = offen.flatMap((z) => (z.betrag === null ? [] : [{ lohnart: z.lohnart, feld: "betrag" as const, wert: z.betrag }]));
    if (neu.length > 0) await ersetzeImMonat(tx, employeeId, monatText(jahr, monat), neu);
  });
}

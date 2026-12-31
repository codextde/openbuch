import {
  abrechnungszeitraum,
  type Bestandteil,
  type Bundesland,
  type Cents,
  istStundenlohn,
  kalenderjahr,
  lohnabrechnung,
  type LohnStammdaten,
  monatsgrenzen,
  monatsname,
  nettoJeTag,
  type Nettomonat,
  schutzfrist,
  tageImMonat,
  tageVon,
  zuschussJeTag,
} from "@haben/core";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type AbwesenheitZeile, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { ersetzeImMonat } from "./bezuege-speichern.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { LohnError, payslipMitarbeiter } from "./employees.ts";
import { grundlohnVon } from "./jahresstand.ts";
import { type Employee, type EmployeeRow, ladeLohndaten, type Lohndaten } from "./lohndaten.ts";
import { beschaeftigteImMonat, type Payslip, payslipsImMonat } from "./payroll.ts";

/*
 * Zuschuss zum Mutterschaftsgeld (§ 20 MuSchG): OpenBuch rechnet ihn aus den letzten drei Monaten vor der Schutzfrist und schlägt ihn
 * in jedem Monat vor, der hineinfällt; eintragen tut es ihn erst auf Klick.
 */

const LOHNART = "mutterschaftszuschuss";

export interface ZuschussMonat extends Nettomonat {
  name: string;
  /** Aus der Abrechnung oder, wo sie fehlt, aus den Stammdaten gerechnet */
  geschaetzt: boolean;
}

export interface Zuschuss {
  /** Letzter Monat zuerst; leer, wenn das Netto von Hand eingetragen ist */
  monate: ZuschussMonat[];
  /** Stunden in der Woche beim Stundenlohn, sonst null */
  wochenstunden: number | null;
  /** null, wenn es sich nicht rechnen lässt */
  nettoJeTag: Cents | null;
  weitere: Cents;
  jeTag: Cents | null;
}

/** Festgeschriebene, nicht stornierte Abrechnungen der Person */
async function abrechnungen(q: Db | Tx, employeeId: string): Promise<Payslip[]> {
  const p = schema.payslips;
  const zeilen = await q
    .select({ p })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  return zeilen.map((z) => z.p);
}

type Stand = Pick<Employee, "monatsgehalt" | "stundenlohn">;

/** Was der Lohn seit dem Monat dauerhaft mehr oder weniger ist (§ 21 Abs. 4 MuSchG) */
const aenderung = (heute: Stand, damals: Stand, stunden: number): Cents =>
  damals.stundenlohn === null
    ? heute.monatsgehalt - damals.monatsgehalt
    : Math.round((((heute.stundenlohn ?? damals.stundenlohn) - damals.stundenlohn) * stunden) / 100);

/** Netto ohne Einmaliges, mit dem ganzen Monat gerechnet */
function nettoVon(jahr: number, monat: number, stammdaten: LohnStammdaten, geburtsdatum: string, land: Bundesland, entgelt: Cents): Cents | null {
  const { stundenlohn: _, ...s } = stammdaten;
  const { erster } = monatsgrenzen(jahr, monat);
  const r = lohnabrechnung({ jahr, monat, stammdaten: { ...s, eintritt: [s.eintritt, erster].sort()[0]! }, bundesland: land, geburtsdatum, entgelt });
  return r.ok ? r.netto : null;
}

interface Bezugsmonat {
  jahr: number;
  monat: number;
  /** Festgeschriebene Abrechnung, wenn es eine gibt */
  abrechnung: Payslip | undefined;
  lohn: LohnStammdaten;
  /** Kalendertage mit Lohn */
  tage: number;
  ganz: boolean;
}

/**
 * Die drei letzten Monate mit Lohn vor der Schutzfrist; höchstens ein Jahr zurück (§ 21 Abs. 1 MuSchG). Arbeitet sie in die Frist
 * hinein, bleiben es die Monate vor deren gesetzlichem Beginn (§ 20 Abs. 1 MuSchG, Gemeinsames Rundschreiben 9.2.3.1).
 */
function bezugsmonate(e: EmployeeRow, a: AbwesenheitZeile, daten: Lohndaten, vorhanden: readonly Payslip[]): Bezugsmonat[] {
  const frist = [a.von, schutzfrist(a.angaben)?.von ?? a.von].sort()[0]!;
  const beginn = kalenderjahr(frist) * 12 + Number(frist.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, i) => beginn - 1 - i)
    .flatMap((n): Bezugsmonat[] => {
      const [jahr, monat] = [Math.floor(n / 12), (n % 12) + 1];
      const stand = daten.imMonat(e, jahr, monat);
      const { lohnzeiten = [] } = abrechnungszeitraum(jahr, monat, e.eintritt, e.austritt, stand.fehlzeiten) ?? {};
      if (lohnzeiten.length === 0) return [];
      const abrechnung = vorhanden.find((x) => x.year === jahr && x.month === monat);
      const tage = lohnzeiten.reduce((s, z) => s + tageVon(z.von, z.bis).length, 0);
      const ganz = tage === Number(monatsgrenzen(jahr, monat).letzter.slice(8));
      return [{ jahr, monat, abrechnung, lohn: abrechnung?.mitarbeiter.lohn ?? payslipMitarbeiter(stand).lohn, tage, ganz }];
    })
    .slice(0, 3);
}

/** Lohn, der wegen Kurzarbeit fehlt; er zählt mit (§ 21 Abs. 2 Nr. 2 MuSchG) */
const gekuerzt = (m: Bezugsmonat): Cents => m.abrechnung?.sv.kurzarbeit?.fehlt ?? 0;

/** Kein festes Monatsgehalt: In einem ganzen Monat war der Grundlohn ein anderer als vereinbart */
const schwankt = (m: Bezugsmonat): boolean => m.ganz && m.abrechnung !== undefined && grundlohnVon(m.abrechnung) + gekuerzt(m) !== m.lohn.monatsgehalt;

/**
 * Laufendes beitragspflichtiges Entgelt des Monats und das Netto daraus; null, wenn es sich nicht rechnen lässt. Beim festen
 * Monatslohn zählt mit Tagen ohne Lohn und bei Kurzarbeit das ganze Gehalt, sonst kommt der Ausfall dazu (§ 21 Abs. 2 Nr. 2 MuSchG).
 */
function nettomonat(m: Bezugsmonat, e: EmployeeRow, ziel: Stand, land: Bundesland, schwankend: boolean): ZuschussMonat | null {
  const { abrechnung, lohn } = m;
  const nachStunden = lohn.stundenlohn !== undefined;
  // Ohne Abrechnung sind Stunden und schwankender Lohn unbekannt, und zwei Arten der Entlohnung lassen sich nicht zusammenrechnen
  if (nachStunden !== (ziel.stundenlohn !== null) || (!abrechnung && (nachStunden || schwankend))) return null;
  const eigene = (abrechnung?.bestandteile ?? []).filter((b) => b.laufend && b.gesamtbrutto && (b.svPflichtig || b.pauschalBesteuert));
  const menge = (zaehlt: (b: Bestandteil) => boolean) => eigene.filter(zaehlt).reduce((s, b) => s + (b.menge ?? 0), 0);
  const ueberstunden = menge((b) => b.lohnart === "ueberstunden");
  const kurzarbeit = abrechnung?.sv.kurzarbeit;
  const stunden = nachStunden ? menge((b) => istStundenlohn(b.lohnart)) + ueberstunden + (kurzarbeit ? kurzarbeit.ausfall + kurzarbeit.krank : 0) : 0;
  const summe = eigene.reduce((s, b) => s + b.betrag, 0) + (nachStunden || schwankend ? gekuerzt(m) : 0);
  const entgelt = nachStunden || schwankend ? summe : summe - grundlohnVon({ bestandteile: eigene }) + lohn.monatsgehalt;
  const brutto = entgelt + aenderung(ziel, { monatsgehalt: lohn.monatsgehalt, stundenlohn: lohn.stundenlohn ?? null }, stunden);
  const netto = nettoVon(m.jahr, m.monat, lohn, e.geburtsdatum, land, brutto);
  if (netto === null) return null;
  return {
    ...{ name: monatsname(m.jahr, m.monat), brutto, netto, geschaetzt: !abrechnung },
    ...(nachStunden ? { stunden, ueberstunden } : schwankend ? { tage: m.tage } : {}),
  };
}

/** Zuschuss je Tag, wie er im Monat gilt */
export async function zuschussVon(q: Db | Tx, e: EmployeeRow, a: AbwesenheitZeile, jahr: number, monat: number): Promise<Zuschuss> {
  const weitere = a.angaben?.weiteresNettoJeTag ?? 0;
  const fest = a.angaben?.nettoJeTag;
  if (fest !== undefined) return { monate: [], wochenstunden: null, nettoJeTag: fest, weitere, jeTag: zuschussJeTag(fest, weitere) };
  const { bundesland } = await loadCompany(q);
  // Den fehlenden Eintrag meldet die Seite Lohn schon selbst
  if (!bundesland) return { monate: [], wochenstunden: null, nettoJeTag: null, weitere, jeTag: null };
  const daten = await ladeLohndaten(q, [e.id]);
  const ziel = daten.imMonat(e, jahr, monat);
  const bezug = bezugsmonate(e, a, daten, await abrechnungen(q, e.id));
  const schwankend = ziel.stundenlohn === null && bezug.some(schwankt);
  const monate = bezug.map((m) => nettomonat(m, e, ziel, bundesland, schwankend));
  const wochenstunden = ziel.stundenlohn === null ? null : ziel.arbeitszeit.reduce((s, n) => s + n, 0);
  const alle = monate.filter((m) => m !== null);
  const netto = alle.length === monate.length && wochenstunden !== 0 ? nettoJeTag(alle, wochenstunden) : null;
  return { monate: alle, wochenstunden, nettoJeTag: netto, weitere, jeTag: netto === null ? null : zuschussJeTag(netto, weitere) };
}

export interface ZuschussOffen {
  employeeId: string;
  abwesenheitId: string;
  tage: number;
  jeTag: Cents | null;
  betrag: Cents | null;
  eingetragen: Cents;
}

async function offenVon(q: Db | Tx, e: EmployeeRow, zeilen: readonly AbwesenheitZeile[], jahr: number, monat: number): Promise<ZuschussOffen | null> {
  const grenzen = monatsgrenzen(jahr, monat);
  const a = zeilen.find((z) => z.art === "mutterschutz" && z.von <= grenzen.letzter && (z.bis === null || z.bis >= grenzen.erster));
  if (!a || e.art === "ggf") return null;
  const tage = tageImMonat(a, grenzen, e.austritt);
  const { jeTag } = await zuschussVon(q, e, a, jahr, monat);
  const angaben = (await angabenVon(q, [e.id])).filter((x) => x.lohnart === LOHNART && gilt(x, monatText(jahr, monat)));
  const eingetragen = angaben.reduce((s, x) => s + (x.betrag ?? 0), 0);
  const betrag = jeTag === null ? null : jeTag * tage;
  return betrag === eingetragen ? null : { employeeId: e.id, abwesenheitId: a.id, tage, jeTag, betrag, eingetragen };
}

/** Für die Seite Lohn: Zuschüsse, die noch nicht oder anders eingetragen sind, ohne festgeschriebene Monate */
export async function zuschuesseDesMonats(jahr: number, monat: number): Promise<ZuschussOffen[]> {
  const fest = (await payslipsImMonat(jahr, monat, db)).filter((p) => p.lockedAt && !p.storno).map((p) => p.employeeId);
  const personen = (await beschaeftigteImMonat(jahr, monat, db)).filter((e) => !fest.includes(e.id) && vermerkImMonat(e, jahr, monat)?.grund !== "extern");
  const alle = await ladeAbwesenheiten(
    db,
    personen.map((e) => e.id),
  );
  const offen: ZuschussOffen[] = [];
  for (const e of personen) {
    const zeile = await offenVon(db, e, alle.get(e.id) ?? [], jahr, monat);
    if (zeile) offen.push(zeile);
  }
  return offen;
}

/** Für die Seite der Person: der Zuschuss je Schutzfrist, wie er in ihrem ersten Monat gilt */
export async function zuschuesseDerPerson(e: EmployeeRow, zeilen: readonly AbwesenheitZeile[]): Promise<(Zuschuss & { abwesenheitId: string })[]> {
  if (e.art === "ggf") return [];
  const eigene = zeilen.filter((z) => z.art === "mutterschutz");
  return Promise.all(eigene.map(async (a) => ({ abwesenheitId: a.id, ...(await zuschussVon(db, e, a, kalenderjahr(a.von), Number(a.von.slice(5, 7)))) })));
}

export const zuschussSchema = z.object({ employeeId: z.uuid(), jahr: z.number().int().min(2000).max(2100), monat: z.number().int().min(1).max(12) });

/** Trägt den gerechneten Zuschuss ein, an Stelle des bisherigen für diesen Monat */
export async function zuschussUebernehmen(actor: string, input: z.input<typeof zuschussSchema>): Promise<void> {
  const { employeeId, jahr, monat } = zuschussSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const offen = await offenVon(tx, e, (await ladeAbwesenheiten(tx, [employeeId])).get(employeeId) ?? [], jahr, monat);
    if (!offen) return;
    if (offen.betrag === null) throw new LohnError("Das Netto der letzten drei Monate fehlt. Trag es an der Abwesenheit ein.");
    await ersetzeImMonat(tx, employeeId, monatText(jahr, monat), [{ lohnart: LOHNART, feld: "betrag", wert: offen.betrag }]);
  });
}

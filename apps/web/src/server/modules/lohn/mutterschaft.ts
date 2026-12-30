import {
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
  tageImMonat,
  zuschussJeTag,
} from "@haben/core";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { lohnangaben } from "../../db/openbuch/lohnbezuege.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type AbwesenheitZeile, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { vermerkImMonat } from "./berechnung.ts";
import { saveLohnangabe } from "./bezuege-speichern.ts";
import { angabenVon, gilt, monatText } from "./bezuege.ts";
import { LohnError, payslipMitarbeiter } from "./employees.ts";
import { grundlohnVon } from "./jahresstand.ts";
import { type Employee, type EmployeeRow, ladeLohndaten, type Lohndaten } from "./lohndaten.ts";
import { beschaeftigteImMonat, entwuerfeNeuRechnen, type Payslip, payslipsImMonat } from "./payroll.ts";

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

/** Laufendes beitragspflichtiges Entgelt; fehlten Tage ohne Lohn, zählt das ganze Gehalt (§ 21 Abs. 2 Nr. 2 MuSchG) */
function laufend(bestandteile: readonly Bestandteil[], voll: boolean, gehalt: Cents): { entgelt: Cents; stunden: number } {
  const eigene = bestandteile.filter((b) => b.laufend && b.gesamtbrutto && (b.svPflichtig || b.pauschalBesteuert));
  const summe = eigene.reduce((s, b) => s + b.betrag, 0);
  const stunden = eigene.filter((b) => istStundenlohn(b.lohnart) || b.lohnart === "ueberstunden").reduce((s, b) => s + (b.menge ?? 0), 0);
  return { entgelt: voll || stunden > 0 ? summe : summe - grundlohnVon({ bestandteile: [...eigene] }) + gehalt, stunden };
}

/** Netto ohne Einmaliges, mit dem ganzen Monat gerechnet */
function nettoVon(jahr: number, monat: number, stammdaten: LohnStammdaten, geburtsdatum: string, land: Bundesland, entgelt: Cents): Cents | null {
  const { stundenlohn: _, ...s } = stammdaten;
  const { erster } = monatsgrenzen(jahr, monat);
  const r = lohnabrechnung({ jahr, monat, stammdaten: { ...s, eintritt: [s.eintritt, erster].sort()[0]! }, bundesland: land, geburtsdatum, entgelt });
  return r.ok ? r.netto : null;
}

/** Die drei letzten Monate mit Lohn vor der Schutzfrist; höchstens ein Jahr zurück (§ 21 Abs. 1 MuSchG) */
function bezugsmonate(
  e: EmployeeRow,
  a: AbwesenheitZeile,
  daten: Lohndaten,
  vorhanden: readonly Payslip[],
  ziel: Stand,
  land: Bundesland,
): (ZuschussMonat | null)[] {
  const beginn = kalenderjahr(a.von) * 12 + Number(a.von.slice(5, 7)) - 1;
  return Array.from({ length: 12 }, (_, i) => beginn - 1 - i)
    .map((n) => ({ jahr: Math.floor(n / 12), monat: (n % 12) + 1 }))
    .filter(({ jahr, monat }) => monatsgrenzen(jahr, monat).letzter >= e.eintritt)
    .flatMap(({ jahr, monat }): (ZuschussMonat | null)[] => {
      const stand = daten.imMonat(e, jahr, monat);
      const p = vorhanden.find((x) => x.year === jahr && x.month === monat);
      const { erster, letzter } = monatsgrenzen(jahr, monat);
      const fehlt = (stand.fehlzeiten ?? []).filter((f) => f.von <= letzter && (f.bis === null || f.bis >= erster));
      if (fehlt.some((f) => f.von <= erster && (f.bis === null || f.bis >= letzter))) return [];
      const name = monatsname(jahr, monat);
      const lohn = p?.mitarbeiter.lohn ?? payslipMitarbeiter(stand).lohn;
      if (!p && stand.stundenlohn !== null) return [null];
      const basis = p ? laufend(p.bestandteile, fehlt.length === 0 && e.eintritt <= erster, lohn.monatsgehalt) : { entgelt: stand.monatsgehalt, stunden: 0 };
      const brutto = basis.entgelt + aenderung(ziel, { monatsgehalt: lohn.monatsgehalt, stundenlohn: lohn.stundenlohn ?? null }, basis.stunden);
      const netto = nettoVon(jahr, monat, lohn, e.geburtsdatum, land, brutto);
      if (netto === null) return [null];
      return [{ name, brutto, netto, geschaetzt: !p, ...(basis.stunden > 0 ? { stunden: basis.stunden } : {}) }];
    })
    .slice(0, 3);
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
  const monate = bezugsmonate(e, a, daten, await abrechnungen(q, e.id), ziel, bundesland);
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
  const { erster } = monatsgrenzen(jahr, monat);
  await withActor(actor, async (tx) => {
    const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, employeeId)).for("update");
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    const offen = await offenVon(tx, e, (await ladeAbwesenheiten(tx, [employeeId])).get(employeeId) ?? [], jahr, monat);
    if (!offen) return;
    if (offen.betrag === null) throw new LohnError("Das Netto der letzten drei Monate fehlt. Trag es an der Abwesenheit ein.");
    const l = lohnangaben;
    await tx.delete(l).where(and(eq(l.employeeId, employeeId), eq(l.von, erster), eq(l.intervall, "einmal"), inArray(l.lohnart, [LOHNART])));
    if (offen.betrag > 0) await saveLohnangabe(tx, { employeeId, lohnart: LOHNART, von: monatText(jahr, monat), betrag: offen.betrag });
    else await entwuerfeNeuRechnen(tx, employeeId, erster);
  });
}

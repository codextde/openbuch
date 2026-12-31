import {
  grundlohnJeStunde,
  grundlohnMitZusaetzen,
  grundlohnZusaetze,
  istLohnartKey,
  istZuschlagFortzahlung,
  istStundenlohn,
  LOHNARTEN,
  type Lohnart,
  type LohnartBasis,
  type LohnartGruppe,
  type LohnartKey,
  lohnposten,
  type Lohnposten,
  stundensatz,
  unpfaendbarMoeglich,
  zaehltIm,
} from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { lohnangaben, lohnarten } from "../../db/openbuch/lohnbezuege.ts";
import { LohnError } from "./employees.ts";
import type { Employee } from "./lohndaten.ts";
import { sonderfallStammdaten } from "./sonderfaelle.ts";

/* Bezüge und Abzüge eines Monats: Lohnarten, eigene dazu, und die Eingaben je Person (docs/lohn-bezuege.md) */

export type Lohnangabe = typeof lohnangaben.$inferSelect;

export interface LohnartEintrag extends Lohnart {
  key: string;
  eigen: boolean;
  archiviert: boolean;
  grundlage: string;
}

const GRUPPE: Record<LohnartBasis, LohnartGruppe> = {
  laufend: "laufend",
  frei: "laufend",
  einmalig: "einmalig",
  sachbezug: "sachbezug",
  pauschal15: "zuschuss",
  pauschal25: "sachbezug",
  pauschal30: "sachbezug",
  zahlung: "netto",
  abzug: "netto",
};

const eigeneLohnart = (z: typeof lohnarten.$inferSelect): LohnartEintrag => ({
  key: z.id,
  name: z.name,
  gruppe: GRUPPE[z.basis],
  basis: z.basis,
  ...(z.stundenProzent ? { stunden: { prozent: z.stundenProzent } } : {}),
  ...(z.basis === "abzug" ? { abzug: true } : {}),
  eigen: true,
  archiviert: z.archiviert,
  grundlage: z.grundlage,
});

/** Feste Lohnarten und eigene, auch archivierte */
export async function ladeLohnarten(q: Db | Tx = db): Promise<LohnartEintrag[]> {
  const feste = (Object.entries(LOHNARTEN) as [LohnartKey, Lohnart][]).map(([key, art]) => ({ ...art, key, eigen: false, archiviert: false, grundlage: "" }));
  return [...feste, ...(await q.select().from(lohnarten).orderBy(asc(lohnarten.name))).map(eigeneLohnart)];
}

const istUuid = (key: string) => /^[0-9a-f-]{36}$/.test(key);

/** Eine Lohnart nach Schlüssel oder id */
export async function findeLohnart(q: Db | Tx, key: string): Promise<Lohnart | null> {
  if (istLohnartKey(key)) return LOHNARTEN[key];
  if (!istUuid(key)) return null;
  const [zeile] = await q.select().from(lohnarten).where(eq(lohnarten.id, key));
  return zeile ? eigeneLohnart(zeile) : null;
}

export const monatText = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}`;

/** Ob die Eingabe im Monat (JJJJ-MM) zählt */
export const gilt = (a: Pick<Lohnangabe, "von" | "bis" | "intervall">, monat: string) =>
  zaehltIm({ von: a.von.slice(0, 7), bis: a.bis?.slice(0, 7) ?? null, intervall: a.intervall }, monat);

export const angabenVon = (q: Db | Tx, employeeIds: readonly string[]): Promise<Lohnangabe[]> =>
  employeeIds.length === 0
    ? Promise.resolve([])
    : q
        .select()
        .from(lohnangaben)
        .where(inArray(lohnangaben.employeeId, [...employeeIds]))
        .orderBy(asc(lohnangaben.von), asc(lohnangaben.createdAt));

type Stundenbasis = Pick<Employee, "stundenlohn" | "monatsgehalt" | "arbeitszeit">;
const wochenstunden = (e: Stundenbasis) => e.arbeitszeit.reduce((s, h) => s + h, 0);

/** Satz je Stunde: der vereinbarte oder das Gehalt durch die Arbeitszeit; null ohne Arbeitszeit */
export const stundensatzVon = (e: Stundenbasis) => e.stundenlohn ?? stundensatz(e.monatsgehalt, wochenstunden(e));

/** Lohn je Stunde, aus dem ein Zuschlag nach § 3b EStG ohne eigenen Satz gerechnet wird */
export const grundlohnsatzVon = (e: Stundenbasis) => e.stundenlohn ?? grundlohnJeStunde(e.monatsgehalt, wochenstunden(e));

/** Grundlohn je Stunde für die Grenzen nach § 3b EStG, mit festen monatlichen Zulagen, Sachbezügen und Beiträgen der Firma */
export function grundlohnImMonat(e: Employee, angaben: readonly Lohnangabe[], arten: ReadonlyMap<string, Lohnart>, jahr: number, monat: number) {
  const zulagen = angaben
    .filter(
      (a) => a.intervall === "monatlich" && arten.get(a.lohnart)?.basis === "laufend" && !arten.get(a.lohnart)!.stunden && !istZuschlagFortzahlung(a.lohnart),
    )
    .reduce((s, a) => s + (a.betrag ?? 0), 0);
  return grundlohnMitZusaetzen(grundlohnsatzVon(e), grundlohnZusaetze(sonderfallStammdaten(e), zulagen, jahr, monat), wochenstunden(e));
}

export async function postenVon(
  q: Db | Tx,
  e: Employee,
  a: Pick<Lohnangabe, "lohnart" | "bezeichnung" | "betrag" | "menge" | "satz" | "unpfaendbar">,
  grundlohn = grundlohnsatzVon(e),
): Promise<Lohnposten> {
  const art = await findeLohnart(q, a.lohnart);
  if (!art) throw new LohnError("Diese Lohnart gibt es nicht mehr.");
  if (istStundenlohn(a.lohnart) && e.stundenlohn === null) {
    throw new LohnError(`Die Lohnart „${art.name}“ gibt es nur bei Beschäftigten, für die in den Stammdaten ein Stundenlohn steht.`);
  }
  if (!istLohnartKey(a.lohnart) && art.basis === "frei" && art.stunden) {
    throw new LohnError(`${art.name}: Zuschläge nach § 3b EStG sind nur bis zu Grenzen frei. Nimm dafür die feste Lohnart, etwa „Nachtzuschlag“.`);
  }
  const r = lohnposten(a.lohnart, art, a, art.zuschlag ? grundlohnsatzVon(e) : stundensatzVon(e), grundlohn);
  if (!r.ok) throw new LohnError(r.meldung);
  if (!a.unpfaendbar) return r.posten;
  if (!unpfaendbarMoeglich(a.lohnart, art)) throw new LohnError(`${art.name} lässt sich nicht als unpfändbar kennzeichnen.`);
  return { ...r.posten, unpfaendbar: true };
}

/** Posten des Monats aus den Eingaben */
export async function postenImMonat(q: Db | Tx, e: Employee, jahr: number, monat: number): Promise<Lohnposten[]> {
  const angaben = (await angabenVon(q, [e.id])).filter((a) => gilt(a, monatText(jahr, monat)));
  const posten: Lohnposten[] = [];
  const arten = new Map((await ladeLohnarten(q)).map((art) => [art.key, art]));
  const grundlohn = angaben.some((a) => arten.get(a.lohnart)?.zuschlag) ? grundlohnImMonat(e, angaben, arten, jahr, monat) : undefined;
  for (const a of angaben) posten.push(await postenVon(q, e, a, grundlohn));
  return posten;
}

/** Offener Vorschuss aus den festgeschriebenen Abrechnungen vor dem Monat */
export async function offenerVorschuss(q: Db | Tx, employeeId: string, jahr: number, monat: number): Promise<number> {
  const p = schema.payslips;
  const [zeile] = await q
    .select({ offen: sql<number>`coalesce(sum((b ->> 'betrag')::bigint), 0)`.mapWith(Number) })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .innerJoin(sql`lateral jsonb_array_elements(${p.bestandteile}) b`, sql`b ->> 'lohnart' in ('vorschuss', 'rueckzahlung', 'verrechnung', 'ueberzahlung')`)
    .where(
      and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id), sql`${p.year} * 12 + ${p.month} < ${jahr * 12 + monat}`),
    );
  return Math.max(zeile?.offen ?? 0, 0);
}

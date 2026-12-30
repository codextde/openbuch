import {
  type AbwesenheitAngaben,
  addDays,
  ausfallstunden,
  type Bestandteil,
  type Cents,
  einzugsstelle,
  ERSTATTUNG_ARTEN,
  type ErstattungArt,
  type ErstattungBasis,
  erstattungRechnen,
  type ErstattungVorgabe,
  type Fortzahlung,
  fortzahlungBis,
  istStundenlohn,
  kassensatzAm,
  kalenderjahr,
  laufenderArbeitgeberanteil,
  lohnDerZeit,
  MINIJOB_ZENTRALE,
  monatsgrenzen,
  monatsname,
  svBeschaeftigtJahr,
  type SvPerson,
  U1_HOECHSTSATZ,
} from "@haben/core";
import { and, asc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { erstattungsantraege } from "../../db/openbuch/abwesenheiten.ts";
import { type AbwesenheitZeile, fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { monatText } from "./bezuege.ts";
import { listKassen } from "./krankenkassen.ts";
import { loadLohnbetrieb } from "./lohnbetrieb.ts";
import { type EmployeeRow, ladeLohndaten } from "./lohndaten.ts";
import { zuschussVon } from "./mutterschaft.ts";
import type { Payslip } from "./payroll.ts";

/*
 * Erstattung der Krankenkasse (docs/lohn-erstattung.md): je Abwesenheit und abgerechnetem Monat, was die Kasse nach U1 oder U2
 * zahlt, und die Werte für den Antrag im SV-Meldeportal. Gerechnet wird aus der festgeschriebenen Abrechnung.
 */

/** Der Anspruch verjährt vier Jahre nach dem Jahr, in dem er entstanden ist (§ 6 Abs. 1 AAG) */
const VERJAEHRUNG = 4;

export type Antrag = typeof erstattungsantraege.$inferSelect;

export interface ErstattungStand {
  abwesenheitId: string;
  employeeId: string;
  name: string;
  art: ErstattungArt;
  monat: string;
  monatName: string;
  von: string;
  bis: string;
  kasse: { name: string; betriebsnummer: string; umlagekasse: string };
  /** Grundlagen der Rechnung; `fortgezahlt` null, wenn es sich nicht ableiten lässt */
  fortgezahlt: Cents | null;
  monatslohn: Cents;
  grenze: Cents;
  arbeitgeberanteilMonat: Cents;
  vorgabe: ErstattungVorgabe;
  /** Mit der Vorgabe gerechnet */
  betrag: Cents | null;
  antrag: Antrag | null;
}

const lohnZeilen = (p: Pick<Payslip, "bestandteile">): Bestandteil[] =>
  p.bestandteile.filter((b) => b.laufend && b.gesamtbrutto && (b.svPflichtig || b.pauschalBesteuert));
const summe = (zeilen: readonly Bestandteil[]) => zeilen.reduce((s, b) => s + b.betrag, 0);

/** Teil der Abwesenheit im Monat, für den die Firma gezahlt hat; null, wenn keiner */
function bezahlteZeit(a: AbwesenheitZeile, f: Fortzahlung | undefined, monat: { erster: string; letzter: string }, austritt: string | null) {
  const wartezeit = f?.ohneLohn.find((z) => z.grund === "wartezeit")?.bis;
  const von = [a.von, monat.erster, ...(wartezeit ? [addDays(wartezeit, 1)] : [])].sort().at(-1)!;
  const enden = [monat.letzter, a.bis, austritt, ...(a.art === "krank" ? [f?.lohnBis ?? "0001-01-01"] : [])];
  const bis = enden.filter((t) => t !== null).sort()[0]!;
  return von <= bis ? { von, bis } : null;
}

/** Fortgezahlter Lohn der Zeit: beim Stundenlohn die ausgefallenen Stunden, sonst der Teil des Gehalts mit festen Zulagen */
function fortgezahlterLohn(
  p: Payslip,
  a: AbwesenheitZeile,
  zeit: { von: string; bis: string },
  betrieb: Awaited<ReturnType<typeof loadLohnbetrieb>>,
  arbeitszeit: number[],
) {
  if (a.angaben?.teilweise) return null;
  const { lohn } = p.mitarbeiter;
  const zeilen = lohnZeilen(p);
  if (lohn.stundenlohn !== undefined) {
    const art = a.art === "krank" ? "krankenlohn" : "freistellung";
    const satz = zeilen.find((b) => b.lohnart === art)?.satz ?? lohn.stundenlohn;
    // Ein Feiertag in der Krankheit wird mit erstattet (§ 4 Abs. 2 EFZG)
    const stunden = ausfallstunden({
      jahr: p.year,
      monat: p.month,
      eintritt: zeit.von,
      austritt: zeit.bis,
      arbeitszeit,
      feiertage: new Map(),
      abwesenheiten: [a],
      fortzahlung: [],
    })[art];
    return stunden ? { lohn: Math.round((stunden * satz) / 100), ausfall: { menge: stunden, einheit: "Arbeitsstunden" as const } } : null;
  }
  // Überstunden, Zuschläge und Provisionen gibt es für die Arbeit selbst
  const fest = zeilen.filter((b) => b.lohnart !== undefined && b.menge === undefined && b.lohnart !== "provision" && !istStundenlohn(b.lohnart));
  const lohnTeil = lohnDerZeit(lohn.monatsgehalt + summe(fest), zeit, { methode: betrieb.teilmonat, arbeitszeit });
  return lohnTeil === null ? null : { lohn: lohnTeil, ausfall: null };
}

/** Kalender- oder Arbeitstage des Zeitraums in Hundertsteln */
function ausfallTage(zeit: { von: string; bis: string }, methode: string, arbeitszeit: readonly number[]): ErstattungBasis["ausfall"] {
  const tage = Math.round((Date.parse(zeit.bis) - Date.parse(zeit.von)) / 86_400_000) + 1;
  if (methode !== "arbeitstage") return { menge: tage * 100, einheit: "Kalendertage" };
  const arbeit = Array.from({ length: tage }, (_, i) => (new Date(`${addDays(zeit.von, i)}T00:00:00Z`).getUTCDay() + 6) % 7).filter(
    (t) => (arbeitszeit[t] ?? 0) > 0,
  );
  return { menge: arbeit.length * 100, einheit: "Arbeitstage" };
}

async function laden(q: Db | Tx, heute: string) {
  const p = schema.payslips;
  const zeilen = await q
    .select({ p, e: schema.employees })
    .from(p)
    .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id), gte(p.year, kalenderjahr(heute) - VERJAEHRUNG)))
    .orderBy(asc(p.year), asc(p.month), asc(schema.employees.personalnummer));
  const ids = [...new Set(zeilen.map((z) => z.e.id))];
  const abwesenheiten = await ladeAbwesenheiten(q, ids);
  const antraege =
    ids.length === 0
      ? []
      : await q.select().from(erstattungsantraege).where(inArray(erstattungsantraege.employeeId, ids)).orderBy(asc(erstattungsantraege.createdAt));
  const [daten, kassen, betrieb] = [await ladeLohndaten(q, ids), await listKassen(q), await loadLohnbetrieb(q)];
  return { zeilen, abwesenheiten, antraege, daten, kassen, betrieb };
}
type Geladen = Awaited<ReturnType<typeof laden>>;

const istErstattungArt = (art: string): art is ErstattungArt => Object.hasOwn(ERSTATTUNG_ARTEN, art);

/** Womit zuletzt bei dieser Kasse gerechnet wurde, sonst der Satz der Kasse */
function vorgabe(g: Geladen, umlage: "u1" | "u2", betriebsnummer: string, tag: string): ErstattungVorgabe {
  const zuletzt = g.antraege.findLast((a) => a.umlage === umlage && a.kasseBetriebsnummer === betriebsnummer && a.zurueckgenommenAm === null)?.rechnung;
  if (umlage === "u2") return { regel: zuletzt?.regel ?? "tatsaechlich", pauschalsatz: zuletzt?.pauschalsatz ?? 0, satz: 100_00 };
  const kasse = g.kassen.find((k) => k.betriebsnummer === betriebsnummer);
  const satz = kassensatzAm(kasse?.saetze ?? [], tag)?.u1Erstattung ?? zuletzt?.satz ?? U1_HOECHSTSATZ;
  return { regel: zuletzt?.regel ?? "ohne", pauschalsatz: zuletzt?.pauschalsatz ?? 0, satz };
}

function standVon(g: Geladen, p: Payslip, e: EmployeeRow, a: AbwesenheitZeile): (ErstattungStand & { ausfall: ErstattungBasis["ausfall"] }) | null {
  if (!istErstattungArt(a.art) || e.art === "ggf") return null;
  const { umlage } = ERSTATTUNG_ARTEN[a.art];
  if (umlage === "u1" && p.sv.umlagen.u1 === 0) return null;
  const alle = g.abwesenheiten.get(e.id)!;
  const fortzahlung = fortzahlungVon(alle, e)
    .map((f) => fortzahlungBis(f, e.austritt))
    .find((f) => f.id === a.id);
  const grenzen = monatsgrenzen(p.year, p.month);
  const zeit = bezahlteZeit(a, fortzahlung, grenzen, e.austritt);
  if (!zeit) return null;
  const { arbeitszeit } = g.daten.imMonat(e, p.year, p.month);
  const zuschuss = summe(p.bestandteile.filter((b) => b.lohnart === "mutterschaftszuschuss"));
  if (a.art === "mutterschutz" && zuschuss === 0) return null;
  const lohn = a.art === "mutterschutz" ? { lohn: zuschuss, ausfall: null } : fortgezahlterLohn(p, a, zeit, g.betrieb, arbeitszeit);
  const stelle = einzugsstelle(p.mitarbeiter as SvPerson) ?? MINIJOB_ZENTRALE;
  const monat = monatText(p.year, p.month);
  const stand = {
    abwesenheitId: a.id,
    employeeId: e.id,
    name: `${e.vorname} ${e.nachname}`,
    art: a.art,
    monat,
    monatName: monatsname(p.year, p.month),
    ...zeit,
    kasse: {
      name: stelle.name,
      betriebsnummer: stelle.betriebsnummer,
      umlagekasse: g.kassen.find((k) => k.betriebsnummer === stelle.betriebsnummer)?.umlagekasse ?? "",
    },
    fortgezahlt: lohn?.lohn ?? null,
    monatslohn: summe(lohnZeilen(p)),
    grenze: Math.round(((svBeschaeftigtJahr(p.year)?.werte.bbgRvAv ?? 0) * p.svTage) / 30),
    arbeitgeberanteilMonat: laufenderArbeitgeberanteil(p.sv),
    vorgabe: vorgabe(g, umlage, stelle.betriebsnummer, grenzen.erster),
    antrag: g.antraege.find((x) => x.abwesenheitId === a.id && x.monat === grenzen.erster && x.zurueckgenommenAm === null) ?? null,
  };
  return { ...stand, betrag: betragVon(stand), ausfall: lohn?.ausfall ?? ausfallTage(zeit, g.betrieb.teilmonat, arbeitszeit) };
}

const betragVon = (s: Omit<ErstattungStand, "betrag">) => (s.fortgezahlt === null ? null : erstattungRechnen(s, s.fortgezahlt, s.vorgabe).betrag);

/** Alle Erstattungen, die sich aus den Abrechnungen ergeben, neueste zuerst */
export async function erstattungen(q: Db | Tx, heute: string): Promise<ErstattungStand[]> {
  const g = await laden(q, heute);
  return g.zeilen
    .flatMap(({ p, e }) => g.abwesenheiten.get(e.id)!.flatMap((a) => standVon(g, p, e, a) ?? []))
    .map(({ ausfall: _, ...s }) => s)
    .toReversed();
}

/** Eine Erstattung mit den Werten für den Antrag; null, wenn es sie nicht gibt */
export async function erstattungVon(q: Db | Tx, abwesenheitId: string, monat: string, heute: string) {
  const g = await laden(q, heute);
  const zeile = g.zeilen.find(({ p, e }) => monatText(p.year, p.month) === monat && g.abwesenheiten.get(e.id)!.some((a) => a.id === abwesenheitId));
  if (!zeile) return null;
  const { p, e } = zeile;
  const a = g.abwesenheiten.get(e.id)!.find((x) => x.id === abwesenheitId)!;
  const stand = standVon(g, p, e, a);
  if (!stand) return null;
  const { ausfall, ...s } = stand;
  const zuschuss = a.art === "mutterschutz" ? await zuschussVon(q, e, a, p.year, p.month) : null;
  const [{ arbeitszeit }, [firma]] = [g.daten.imMonat(e, p.year, p.month), await q.select({ iban: schema.company.iban }).from(schema.company)];
  const wochenstunden = arbeitszeit.reduce((n, h) => n + h, 0);
  const tage = arbeitszeit.filter((h) => h > 0).length;
  const durchschnitt = (f: "brutto" | "netto") =>
    zuschuss && zuschuss.monate.length > 0 ? Math.round(zuschuss.monate.reduce((n, m) => n + m[f], 0) / zuschuss.monate.length) : 0;
  const angaben: AbwesenheitAngaben = a.angaben ?? {};
  const basis: ErstattungBasis = {
    art: s.art,
    von: s.von,
    bis: s.bis,
    angaben,
    beginn: a.von,
    ende: a.bis,
    letzterArbeitstag: vorherigerArbeitstag(a.von, arbeitszeit),
    monatslohn: s.monatslohn,
    stundenlohn: p.mitarbeiter.lohn.stundenlohn ?? null,
    ausfall,
    wochenstunden,
    tagesstunden: tage > 0 ? Math.round(wochenstunden / tage) : 0,
    zuschuss: zuschuss?.nettoJeTag
      ? {
          brutto: durchschnitt("brutto"),
          netto: durchschnitt("netto") || zuschuss.nettoJeTag * 30,
          nettoJeTag: zuschuss.nettoJeTag,
          weitere: zuschuss.weitere,
        }
      : null,
    iban: firma?.iban ?? "",
  };
  return { ...s, person: p.mitarbeiter as SvPerson, basis, zuschuss };
}

function vorherigerArbeitstag(tag: string, arbeitszeit: readonly number[]): string | null {
  const davor = Array.from({ length: 14 }, (_, i) => addDays(tag, -1 - i));
  return davor.find((t) => (arbeitszeit[(new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0) > 0) ?? null;
}

import {
  type AbwesenheitAngaben,
  addDays,
  ausfallInKrankheit,
  ausfallstunden,
  ausfalltage,
  type Bestandteil,
  type Cents,
  einzugsstelle,
  ERSTATTUNG_ARTEN,
  type ErstattungArt,
  type ErstattungBasis,
  erstattungRechnen,
  laufenderLohn,
  type ErstattungVorgabe,
  type Fortzahlung,
  fortzahlungBis,
  istStundenlohn,
  istZuschlagFortzahlung,
  kassensatzAm,
  kalenderjahr,
  laufenderArbeitgeberanteil,
  lohnDerZeit,
  MINIJOB_ZENTRALE,
  monatsgrenzen,
  monatsname,
  rvGrenze,
  type SvPerson,
  U1_HOECHSTSATZ,
  zuschlaegeDerAbwesenheit,
} from "@haben/core";
import { and, asc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { erstattungsantraege } from "../../db/openbuch/abwesenheiten.ts";
import { type AbwesenheitZeile, fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { monatText } from "./bezuege.ts";
import { listKassen } from "./krankenkassen.ts";
import { ladeFeiertage, loadLohnbetrieb } from "./lohnbetrieb.ts";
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
  grenze: Cents | null;
  arbeitgeberanteilMonat: Cents;
  vorgabe: ErstattungVorgabe;
  /** Mit der Vorgabe gerechnet */
  betrag: Cents | null;
  antrag: Antrag | null;
}

const lohnZeilen = (p: Pick<Payslip, "bestandteile" | "mitarbeiter">): Bestandteil[] => laufenderLohn(p.bestandteile, p.mitarbeiter.lohn);
const summe = (zeilen: readonly Bestandteil[]) => zeilen.reduce((s, b) => s + b.betrag, 0);

/** Teil der Abwesenheit im Monat, für den die Firma gezahlt hat; null, wenn keiner */
function bezahlteZeit(a: AbwesenheitZeile, f: Fortzahlung | undefined, monat: { erster: string; letzter: string }, austritt: string | null) {
  const wartezeit = f?.ohneLohn.find((z) => z.grund === "wartezeit")?.bis;
  const von = [a.von, monat.erster, ...(wartezeit ? [addDays(wartezeit, 1)] : [])].sort().at(-1)!;
  const enden = [monat.letzter, a.bis, austritt, ...(a.art === "krank" ? [f?.lohnBis ?? "0001-01-01"] : [])];
  const bis = enden.filter((t) => t !== null).sort()[0]!;
  return von <= bis ? { von, bis } : null;
}

/** Stunden der Person im Monat laut Arbeitszeit, je Lohnart; mit `zeit` und `nur` die einer Abwesenheit */
function stundenLaut(g: Geladen, { p, e }: Zeile, zeit?: { von: string; bis: string }, nur?: AbwesenheitZeile) {
  const { arbeitszeit, arbeitetFeiertags } = g.daten.imMonat(e, p.year, p.month);
  const alle = g.abwesenheiten.get(e.id)!;
  return ausfallstunden({
    jahr: p.year,
    monat: p.month,
    eintritt: zeit?.von ?? e.eintritt,
    austritt: zeit?.bis ?? e.austritt,
    arbeitszeit,
    feiertage: arbeitetFeiertags ? new Map() : g.feiertage(p.year),
    abwesenheiten: nur ? [nur] : alle,
    fortzahlung: nur ? [] : fortzahlungVon(alle, e),
  });
}

/** Gehalt, das auf kranke Tage entfällt: Mit Kurzarbeit nur für die Stunden, die nicht ausfallen (§ 4 Abs. 3 EFZG) */
function gehaltBeiKrankheit(g: Geladen, z: Zeile): Cents {
  const { monatsgehalt } = z.p.mitarbeiter.lohn;
  const k = z.p.sv.kurzarbeit;
  if (!k) return monatsgehalt;
  const { krankenlohn: krank = 0, feiertagslohn = 0, urlaubslohn = 0, freistellung = 0 } = stundenLaut(g, z);
  const s = krank > 0 ? { krank, voll: feiertagslohn + urlaubslohn + freistellung } : { krank: k.sollStunden, voll: 0 };
  return Math.round((monatsgehalt * (s.krank - ausfallInKrankheit(k, s))) / s.krank);
}

/**
 * Fortgezahlter Lohn der Zeit: beim Stundenlohn die ausgefallenen Stunden, sonst der Teil des Gehalts mit festen Zulagen. Erstattet wird
 * nur, was gezahlt ist (§ 1 Abs. 1 AAG).
 */
function fortgezahlterLohn(g: Geladen, z: Zeile, a: AbwesenheitZeile, zeit: { von: string; bis: string }, zuschlaege: Cents) {
  if (a.angaben?.teilweise) return null;
  const { p, e } = z;
  const { lohn } = p.mitarbeiter;
  const zeilen = lohnZeilen(p);
  if (lohn.stundenlohn !== undefined) {
    const art = a.art === "krank" ? "krankenlohn" : "freistellung";
    const bezahlt = zeilen.filter((b) => b.lohnart === art);
    // Ein Feiertag in der Krankheit wird mit erstattet (§ 4 Abs. 2 EFZG)
    const { [art]: laut = 0, feiertagslohn = 0 } = stundenLaut(g, z, zeit, a);
    const imMonat = stundenLaut(g, z)[art] ?? laut;
    const menge = bezahlt.reduce((s, b) => s + (b.menge ?? 0), 0);
    if (laut > 0 && menge === 0) return null;
    const stunden = Math.min(laut, laut === 0 ? 0 : Math.round((menge * laut) / imMonat)) + feiertagslohn;
    const satz = bezahlt[0]?.satz ?? lohn.stundenlohn;
    return stunden > 0 ? { lohn: Math.round((stunden * satz) / 100) + zuschlaege, ausfall: { menge: stunden, einheit: "Arbeitsstunden" as const } } : null;
  }
  // Überstunden, Zuschläge und Provisionen gibt es für die Arbeit selbst
  const ohneZuschlaege = zeilen.filter((b) => !istZuschlagFortzahlung(b.lohnart));
  const fest = ohneZuschlaege.filter((b) => b.lohnart !== undefined && b.menge === undefined && b.lohnart !== "provision" && !istStundenlohn(b.lohnart));
  const { arbeitszeit } = g.daten.imMonat(e, p.year, p.month);
  const gehalt = a.art === "krank" ? gehaltBeiKrankheit(g, z) : lohn.monatsgehalt;
  const lohnTeil = lohnDerZeit(gehalt + summe(fest), zeit, { methode: g.betrieb.teilmonat, arbeitszeit });
  return lohnTeil === null ? null : { lohn: Math.min(lohnTeil, summe(ohneZuschlaege)) + zuschlaege, ausfall: null };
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
  const alle = await q
    .select({ p, e: schema.employees, storno: schema.payslipCancellations.id })
    .from(p)
    .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(isNotNull(p.lockedAt), gte(p.year, kalenderjahr(heute) - VERJAEHRUNG)))
    .orderBy(asc(p.year), asc(p.month), asc(schema.employees.personalnummer), asc(p.createdAt));
  const ids = [...new Set(alle.map((z) => z.e.id))];
  const abwesenheiten = await ladeAbwesenheiten(q, ids);
  const antraege =
    ids.length === 0
      ? []
      : await q.select().from(erstattungsantraege).where(inArray(erstattungsantraege.employeeId, ids)).orderBy(asc(erstattungsantraege.createdAt));
  const [daten, kassen, betrieb, feiertage] = [await ladeLohndaten(q, ids), await listKassen(q), await loadLohnbetrieb(q), await ladeFeiertage(q)];
  // Eine stornierte Abrechnung trägt noch einen gebuchten Antrag, bis eine neue da ist: Sonst ließe er sich nicht zurücknehmen
  const beantragt = (z: Zeile) => antraege.some((a) => a.zurueckgenommenAm === null && a.employeeId === z.e.id && a.monat === ersterTag(z.p));
  const letzte = (z: Zeile) => alle.findLast((x) => x.e.id === z.e.id && ersterTag(x.p) === ersterTag(z.p)) === z;
  const zeilen = alle.filter((z) => z.storno === null || (beantragt(z) && letzte(z)));
  return { zeilen, abwesenheiten, antraege, daten, kassen, betrieb, feiertage };
}
type Geladen = Awaited<ReturnType<typeof laden>>;
interface Zeile {
  p: Payslip;
  e: EmployeeRow;
  storno: string | null;
}
const ersterTag = (p: Payslip) => `${monatText(p.year, p.month)}-01`;

const istErstattungArt = (art: string): art is ErstattungArt => Object.hasOwn(ERSTATTUNG_ARTEN, art);

/** Womit zuletzt bei dieser Kasse gerechnet wurde, sonst der Satz der Kasse */
function vorgabe(g: Geladen, umlage: "u1" | "u2", betriebsnummer: string, tag: string): ErstattungVorgabe {
  const zuletzt = g.antraege.findLast((a) => a.umlage === umlage && a.kasseBetriebsnummer === betriebsnummer && a.zurueckgenommenAm === null)?.rechnung;
  if (umlage === "u2") return { regel: zuletzt?.regel ?? "tatsaechlich", pauschalsatz: zuletzt?.pauschalsatz ?? 0, satz: 100_00, begrenzt: false };
  const kasse = g.kassen.find((k) => k.betriebsnummer === betriebsnummer);
  const satz = kassensatzAm(kasse?.saetze ?? [], tag)?.u1Erstattung ?? zuletzt?.satz ?? U1_HOECHSTSATZ;
  return { regel: zuletzt?.regel ?? "ohne", pauschalsatz: zuletzt?.pauschalsatz ?? 0, satz, begrenzt: zuletzt?.begrenzt ?? false };
}

function standVon(g: Geladen, z: Zeile, a: AbwesenheitZeile): (ErstattungStand & { ausfall: ErstattungBasis["ausfall"] }) | null {
  const { p, e, storno } = z;
  if (!istErstattungArt(a.art) || e.art === "ggf" || p.mitarbeiter.lohn.versicherung?.umlagen === "ohneU1U2") return null;
  const { umlage } = ERSTATTUNG_ARTEN[a.art];
  const antrag = g.antraege.find((x) => x.abwesenheitId === a.id && x.monat === ersterTag(p) && x.zurueckgenommenAm === null) ?? null;
  if (!antrag && (storno !== null || (umlage === "u1" && p.sv.umlagen.u1 === 0))) return null;
  const alle = g.abwesenheiten.get(e.id)!;
  const fortzahlung = fortzahlungVon(alle, e)
    .map((f) => fortzahlungBis(f, e.austritt))
    .find((f) => f.id === a.id);
  const grenzen = monatsgrenzen(p.year, p.month);
  // Ein gestellter Antrag bleibt sichtbar, auch wenn sich seine Zeit heute nicht mehr ergibt
  const zeit = bezahlteZeit(a, fortzahlung, grenzen, e.austritt) ?? (antrag && { von: antrag.von, bis: antrag.bis });
  if (!zeit) return null;
  const { arbeitszeit, arbeitetFeiertags } = g.daten.imMonat(e, p.year, p.month);
  // Was von den fortgezahlten Zuschlägen des Monats zu dieser Abwesenheit gehört
  const { tage } = ausfalltage({
    ...{ jahr: p.year, monat: p.month, eintritt: e.eintritt, austritt: e.austritt, arbeitszeit, abwesenheiten: alle },
    ...{ feiertage: arbeitetFeiertags ? new Map() : g.feiertage(p.year), fortzahlung: fortzahlungVon(alle, e) },
  });
  const zuschlaege = zuschlaegeDerAbwesenheit(p.bestandteile, tage, a.id);
  const zuschuss = summe(p.bestandteile.filter((b) => b.lohnart === "mutterschaftszuschuss"));
  if (a.art === "mutterschutz" && zuschuss === 0 && !antrag) return null;
  const lohn = a.art === "mutterschutz" ? { lohn: zuschuss, ausfall: null } : fortgezahlterLohn(g, z, a, zeit, zuschlaege);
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
    grenze: rvGrenze(p.year, p.svTage),
    arbeitgeberanteilMonat: laufenderArbeitgeberanteil(p.sv),
    vorgabe: vorgabe(g, umlage, stelle.betriebsnummer, grenzen.erster),
    antrag,
  };
  return { ...stand, betrag: betragVon(stand), ausfall: lohn?.ausfall ?? ausfallTage(zeit, g.betrieb.teilmonat, arbeitszeit) };
}

const betragVon = (s: Omit<ErstattungStand, "betrag">) => (s.fortgezahlt === null ? null : erstattungRechnen(s, s.fortgezahlt, s.vorgabe).betrag);

/** Alle Erstattungen, die sich aus den Abrechnungen ergeben, neueste zuerst */
export async function erstattungen(q: Db | Tx, heute: string): Promise<ErstattungStand[]> {
  const g = await laden(q, heute);
  return g.zeilen
    .flatMap((z) => g.abwesenheiten.get(z.e.id)!.flatMap((a) => standVon(g, z, a) ?? []))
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
  const stand = standVon(g, zeile, a);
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

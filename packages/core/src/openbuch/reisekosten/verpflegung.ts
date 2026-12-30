import { auslandsSaetze } from "../../auslandspauschalen.ts";
import { addDays } from "../../holidays.ts";
import type { Cents } from "../../money.ts";
import { type Reisetag, verpflegungBetrag, type VerpflegungSaetze, verpflegungSaetze } from "../../pauschalen.ts";
import { addMonthsAnchored } from "../../recurring.ts";
import { type Reise, type ReisetagAngabe, wieArbeitnehmer } from "./reise.ts";
import { DREIMONATSFRIST_MONATE, DREIMONATSFRIST_PAUSE_TAGE, MAHLZEIT_KUERZUNG, MAHLZEITEN, MINDESTABWESENHEIT_MINUTEN, VOLLER_TAG_MINUTEN } from "./saetze.ts";

/*
 * Verpflegungspauschalen einer Reise, Tag für Tag (§ 9 Abs. 4a EStG, für Betriebsausgaben über § 4 Abs. 5 Satz 1 Nr. 5 EStG).
 * Die Randnummern meinen das BMF-Schreiben vom 22. Dezember 2026 (saetze.ts).
 */

/** Die Zeile eines Tages in der Abrechnung */
export interface Verpflegungstag {
  datum: string;
  ort: string;
  /** null: keine Pauschale an diesem Tag, `grund` sagt warum */
  art: Reisetag | null;
  satz: Cents;
  kuerzung: Cents;
  betrag: Cents;
  grund: string | null;
  /** So viel haben andere Reisen für den Tag mehr erstattet, als mit den Mahlzeiten dieser Reise zusammen steuerfrei ist */
  zuViel?: Cents;
}

/** Was andere Reisen derselben Person für den Tag schon abgerechnet haben */
export type SchonAbgerechnet = ReadonlyMap<string, Pick<Verpflegungstag, "satz" | "kuerzung" | "betrag">>;

const minuten = (zeit: string): number => Number(zeit.slice(0, 2)) * 60 + Number(zeit.slice(3, 5));

/** Kalendertage von `von` bis `bis`, beide eingeschlossen */
export function kalendertage(von: string, bis: string): string[] {
  const anzahl = Math.round((Date.parse(bis) - Date.parse(von)) / 86_400_000) + 1;
  return Array.from({ length: Math.max(0, anzahl) }, (_, i) => addDays(von, i));
}

type Zeitraum = Pick<Reise, "beginn" | "beginnZeit" | "ende" | "endeZeit" | "uebernachtung" | "unterbrechung">;

/** Minuten auswärts je Kalendertag, ohne die Unterbrechung */
function abwesenheit(r: Zeitraum): number[] {
  const tage = kalendertage(r.beginn, r.ende);
  return tage.map((_, i) => {
    const von = i === 0 ? minuten(r.beginnZeit) : 0;
    const bis = i === tage.length - 1 ? minuten(r.endeZeit) : VOLLER_TAG_MINUTEN;
    return Math.max(0, bis - von);
  });
}

/** Dauer der Reise in Minuten; ohne Übernachtung abzüglich der Zeit in Wohnung oder Betrieb */
export const reisedauer = (r: Zeitraum): number => Math.max(0, abwesenheit(r).reduce((s, m) => s + m, 0) - (r.uebernachtung ? 0 : r.unterbrechung));

/**
 * Art je Kalendertag. Mit Übernachtung zählen An- und Abreisetag ohne Mindestdauer (Rn. 50). Ohne Übernachtung zählt ein Tag ab mehr als 8 Stunden;
 * über Nacht dürfen die Stunden beider Tage zusammengerechnet werden und zählen dann an dem Tag mit dem größeren Teil, ab
 * 24 Stunden mit der vollen Pauschale (Rn. 48 mit Beispiel 3). Von beiden Rechenwegen gilt der günstigere, bei gleichem Betrag der je Tag.
 */
export function tagesarten(r: Zeitraum): (Reisetag | null)[] {
  const jeTag = abwesenheit(r);
  if (r.uebernachtung && jeTag.length > 1) return jeTag.map((_, i) => (i === 0 ? "anreise" : i === jeTag.length - 1 ? "abreise" : "ganztag"));
  const haupttag = jeTag.indexOf(Math.max(...jeTag));
  const einzeln = jeTag.map((m) => artOhneNacht(m - r.unterbrechung));
  const zusammen = jeTag.map((_, i) => (i === haupttag ? artOhneNacht(reisedauer(r)) : null));
  return pauschalen(zusammen) > pauschalen(einzeln) ? zusammen : einzeln;
}

const artOhneNacht = (m: number): Reisetag | null => (m >= VOLLER_TAG_MINUTEN ? "ganztag" : m > MINDESTABWESENHEIT_MINUTEN ? "eintaegig" : null);

/** Der volle Satz zählt doppelt: Der kleine ist im Inland die Hälfte, im Ausland nie weniger */
const pauschalen = (arten: readonly (Reisetag | null)[]): number => arten.reduce((s, a) => s + (a === "ganztag" ? 2 : a ? 1 : 0), 0);

/** Erster Tag ohne Pauschale, wenn die Tätigkeit am Einsatzort an `seit` begonnen hat (§ 188 Abs. 2 und 3 BGB): seit 1. April ab 1. Juli */
export function dreimonatsfristAb(seit: string): string {
  const tag = Number(seit.slice(8, 10));
  const entsprechend = addMonthsAnchored(seit, DREIMONATSFRIST_MONATE, tag);
  return Number(entsprechend.slice(8, 10)) === tag ? entsprechend : addDays(entsprechend, 1);
}

/**
 * Beginn einer Reihe früherer Reisen an dasselbe Ziel, neueste zuerst: Eine Pause von vier Wochen lässt die Dreimonatsfrist neu beginnen (§ 9
 * Abs. 4a Satz 7 EStG). null ohne frühere Reise in dieser Reihe
 */
export function einsatzortReihe(fruehere: readonly { beginn: string; ende: string }[], beginn: string): string | null {
  return fruehere.reduce<string | null>((seit, reise) => {
    const danach = seit ?? beginn;
    const inDerReihe = addDays(reise.ende, DREIMONATSFRIST_PAUSE_TAGE) >= danach;
    return inDerReihe && reise.beginn < danach ? reise.beginn : seit;
  }, null);
}

/** Sätze des Tages: Deutschland oder das Land der Auslandspauschalen; null, wenn OpenBuch Jahr oder Ort nicht kennt */
export function reisetagSaetze(datum: string, ort: string): VerpflegungSaetze | null {
  const jahr = Number(datum.slice(0, 4));
  return ort === "" ? verpflegungSaetze(jahr) : auslandsSaetze(jahr, ort);
}

/** Kürzung für gestellte Mahlzeiten vom Satz für 24 Stunden, je Mahlzeit um die eigene Zuzahlung gemindert (§ 9 Abs. 4a Satz 8 und 10 EStG, Rn. 79) */
function mahlzeitenKuerzung(tage: readonly ReisetagAngabe[], gross: Cents): Cents {
  return tage
    .flatMap((t) => MAHLZEITEN.flatMap((m) => (t.mahlzeiten[m] === undefined ? [] : [Math.max(0, (gross * MAHLZEIT_KUERZUNG[m]) / 100 - t.mahlzeiten[m])])))
    .reduce((s, k) => s + k, 0);
}

const ohne = (t: ReisetagAngabe, grund: string): Verpflegungstag => ({ datum: t.datum, ort: t.ort, art: null, satz: 0, kuerzung: 0, betrag: 0, grund });

/**
 * Rechnet ein Tag schon in einer anderen Reise ab, zählt nur die höhere Pauschale, gekürzt um die Mahlzeiten beider Reisen
 * (BMF-Schreiben zu Auslandsreisen vom 22. Dezember 2026, Beispiel Straßburg und Kopenhagen); hier steht der Unterschied.
 */
function mitAndererReise(tag: Verpflegungstag, schon: SchonAbgerechnet): Verpflegungstag {
  const andere = schon.get(tag.datum);
  if (!andere) return tag;
  const zusammen = Math.max(0, Math.max(tag.satz, andere.satz) - tag.kuerzung - andere.kuerzung);
  const zuViel = Math.max(0, andere.betrag - zusammen);
  const grund = "Der Tag steht schon in einer anderen Reise; es zählt nur die höhere Pauschale.";
  return { ...tag, betrag: Math.max(0, zusammen - andere.betrag), grund, ...(zuViel > 0 && { zuViel }) };
}

export function verpflegungstage(r: Reise, schon: SchonAbgerechnet = new Map()): Verpflegungstag[] {
  const arten = tagesarten(r);
  const fristAb = r.einsatzortSeit === null ? null : dreimonatsfristAb(r.einsatzortSeit);
  // Zählen beide Tage über Nacht als einer, kürzt auch die Mahlzeit des anderen Tages (Rn. 77 Beispiel 2)
  const zusammen = !r.uebernachtung && arten.filter(Boolean).length === 1;
  return r.tage.map((t, i): Verpflegungstag => {
    const art = arten[i] ?? null;
    if (t.privat) return ohne(t, "Privater Tag");
    if (art === null) return ohne(t, zusammen ? "Die Stunden zählen am anderen Tag" : "Nicht mehr als 8 Stunden unterwegs");
    if (fristAb !== null && t.datum >= fristAb) return ohne(t, "Mehr als drei Monate am selben Einsatzort");
    const saetze = reisetagSaetze(t.datum, t.ort);
    if (!saetze) return ohne(t, "Für dieses Land und Jahr fehlt der Satz");
    const satz = verpflegungBetrag(saetze, art);
    const kuerzung = wieArbeitnehmer(r.reisender) ? Math.min(satz, mahlzeitenKuerzung(zusammen ? r.tage : [t], saetze.gross)) : 0;
    return mitAndererReise({ datum: t.datum, ort: t.ort, art, satz, kuerzung, betrag: satz - kuerzung, grund: null }, schon);
  });
}

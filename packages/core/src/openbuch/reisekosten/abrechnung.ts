import { addDays } from "../../holidays.ts";
import { lineAmount } from "../../invoice.ts";
import { type KilometergeldAnbieter, kilometergeldDE } from "../../kilometergeld.ts";
import { type Cents, formatEuro } from "../../money.ts";
import { kalenderjahr } from "../../wirtschaftsjahr.ts";
import { NAECHTE_ARTEN, type Reise, type Reiseausgabe, type Reisefahrt, wieArbeitnehmer } from "./reise.ts";
import { fahrzeugPauschale } from "./saetze.ts";
import { uebernachtungPauschale } from "./uebernachtung.ts";
import { kalendertage, reisetagSaetze, type SchonAbgerechnet, tagesarten, type Verpflegungstag, verpflegungstage } from "./verpflegung.ts";

/* Aus den Angaben zu einer Reise wird die Abrechnung: Verpflegung, Kilometergeld, Übernachtungen und Auslagen */

/** Wofür ein Betrag der Abrechnung steht; danach richtet sich das Konto (buchung.ts) */
export const REISEPOSTEN = {
  verpflegung: "Verpflegungspauschalen",
  kilometer: "Kilometergeld",
  fahrkarte: "Fahrkarten, Flüge, Taxi",
  unterkunft: "Übernachtung",
  nebenkosten: "Nebenkosten",
} as const;

export type Reiseposten = keyof typeof REISEPOSTEN;

export const REISEPOSTEN_KEYS = Object.keys(REISEPOSTEN) as [Reiseposten, ...Reiseposten[]];

export interface Reisebetrag {
  datum: string;
  posten: Reiseposten;
  text: string;
  betrag: Cents;
}

export interface Reiseabrechnung {
  tage: Verpflegungstag[];
  fahrten: (Reisefahrt & { satz: Cents; betrag: Cents })[];
  /** Pauschbeträge für Übernachtungen und für Nächte im Fahrzeug */
  naechte: Reisebetrag[];
  ausgaben: Reiseausgabe[];
  summen: Record<Reiseposten, Cents>;
  gesamt: Cents;
}

/** Die Nacht nach einem privaten Tag ist selbst privat: Dafür gibt es keinen Pauschbetrag */
function naechte(r: Reise): Reisebetrag[] {
  const pauschal = r.tage.flatMap((t): Reisebetrag[] => {
    const betrag = t.nacht === "pauschale" && !t.privat ? uebernachtungPauschale(kalenderjahr(t.datum), t.ort) : null;
    return betrag === null ? [] : [{ datum: t.datum, posten: "unterkunft", text: `Übernachtung pauschal, ${t.ort || "Deutschland"}`, betrag }];
  });
  // Je Kalendertag, an dem eine Pauschale für An- oder Abreise oder 24 Stunden möglich wäre, vor und nach einer Nacht im Fahrzeug
  const imFahrzeug = r.tage.flatMap((t, i): Reisebetrag[] => {
    const davor = r.tage[i - 1];
    const nacht = t.nacht === "fahrzeug" || (davor?.nacht === "fahrzeug" && !davor.privat);
    if (!nacht || t.privat || !r.uebernachtung) return [];
    return [{ datum: t.datum, posten: "unterkunft", text: "Übernachtung im Fahrzeug, Pauschale", betrag: fahrzeugPauschale(kalenderjahr(t.datum)) }];
  });
  return [...pauschal, ...imFahrzeug].filter((n) => n.betrag > 0);
}

export function reiseAbrechnen(r: Reise, schon: SchonAbgerechnet = new Map(), anbieter: KilometergeldAnbieter = kilometergeldDE): Reiseabrechnung {
  const abrechnung = {
    tage: verpflegungstage(r, schon),
    fahrten: r.fahrten.map((f) => {
      const satz = anbieter.satz(f.datum, f.fahrzeug)?.satz ?? 0;
      return { ...f, satz, betrag: lineAmount(f.km, satz) };
    }),
    naechte: naechte(r),
    ausgaben: [...r.ausgaben],
  };
  const betraege = reisebetraege(abrechnung);
  const summe = (posten: Reiseposten) => betraege.filter((b) => b.posten === posten).reduce((s, b) => s + b.betrag, 0);
  const summen = Object.fromEntries(REISEPOSTEN_KEYS.map((p) => [p, summe(p)])) as Record<Reiseposten, Cents>;
  return { ...abrechnung, summen, gesamt: betraege.reduce((s, b) => s + b.betrag, 0) };
}

/** Alle Beträge der Abrechnung einzeln, mit ihrem Tag */
export function reisebetraege(a: Pick<Reiseabrechnung, "tage" | "fahrten" | "naechte" | "ausgaben">): Reisebetrag[] {
  return [
    ...a.tage.map((t) => ({ datum: t.datum, posten: "verpflegung" as const, text: "Verpflegung", betrag: t.betrag })),
    ...a.fahrten.map((f) => ({ datum: f.datum, posten: "kilometer" as const, text: f.strecke, betrag: f.betrag })),
    ...a.naechte,
    ...a.ausgaben.map((x) => ({ datum: x.datum, posten: x.art, text: x.text, betrag: x.betrag })),
  ].filter((b) => b.betrag !== 0);
}

/** Längere Reisen in Teilen abrechnen, etwa je Monat */
export const REISE_HOECHSTDAUER_TAGE = 100;

/** Fahrkarten und Hotels bucht man lange vorher; was noch früher liegt, ist ein Tippfehler im Jahr */
const AUSGABE_VORHER_TAGE = 365;

const ZEIT = /^([01]\d|2[0-3]):[0-5]\d$/;

function zeitraumProbleme(r: Reise): string[] {
  if (!r.beginn || !r.ende) return ["Trage Beginn und Ende der Reise ein."];
  if (!ZEIT.test(r.beginnZeit) || !ZEIT.test(r.endeZeit)) return ["Trage die Uhrzeiten von Beginn und Ende ein."];
  if (`${r.ende}T${r.endeZeit}` <= `${r.beginn}T${r.beginnZeit}`) return ["Das Ende liegt nicht nach dem Beginn."];
  const tage = kalendertage(r.beginn, r.ende);
  if (tage.length > REISE_HOECHSTDAUER_TAGE) return [`Eine Abrechnung umfasst höchstens ${REISE_HOECHSTDAUER_TAGE} Tage. Teile die Reise auf, etwa je Monat.`];
  if (!r.uebernachtung && tage.length > 2) return ["Ohne Übernachtung geht eine Reise höchstens bis zum nächsten Tag."];
  if (r.uebernachtung && tage.length < 2) return ["Mit Übernachtung endet die Reise frühestens am nächsten Tag."];
  if (r.tage.length !== tage.length || r.tage.some((t, i) => t.datum !== tage[i])) return ["Die Reisetage passen nicht zu Beginn und Ende."];
  if (r.einsatzortSeit !== null && r.einsatzortSeit > r.beginn) return ["Der erste Tag am Einsatzort liegt nach dem Beginn der Reise."];
  return [];
}

/** Warum sich die Reise so nicht abrechnen lässt; leer = geht */
export function reiseProbleme(r: Reise, anbieter: KilometergeldAnbieter = kilometergeldDE): string[] {
  const zeitraum = zeitraumProbleme(r);
  if (zeitraum.length > 0) return zeitraum;
  const ausland = [...new Set(r.tage.filter((t) => reisetagSaetze(t.datum, t.ort) === null).map((t) => `${t.ort} (${t.datum.slice(0, 4)})`))];
  const nachtOhneSatz = r.tage.some((t) => t.nacht === "pauschale" && reisetagSaetze(t.datum, t.ort) !== null && naechtlich(t.datum, t.ort) === null);
  return [
    ...ausland.map((ort) => `Für ${ort} kennt OpenBuch keine Pauschale. Wähle ein anderes Land; fehlt deins in der Liste, gilt Luxemburg.`),
    ...(nachtOhneSatz ? ["Für dieses Jahr kennt OpenBuch keine Pauschbeträge für Übernachtungen im Ausland. Trage die Kosten einzeln ein."] : []),
    ...(!wieArbeitnehmer(r.reisender) && r.tage.some((t) => t.nacht === "pauschale")
      ? ["Den Pauschbetrag für Übernachtungen gibt es nur als Erstattung an Beschäftigte. Für dich zählen die tatsächlichen Kosten."]
      : []),
    ...r.fahrten.filter((f) => f.datum < r.beginn || f.datum > r.ende).map((f) => `Die Fahrt „${f.strecke}“ liegt außerhalb der Reise.`),
    ...(r.fahrten.some((f) => f.km <= 0) ? ["Jede Fahrt braucht ihre Kilometer."] : []),
    ...(r.fahrten.some((f) => anbieter.satz(f.datum, f.fahrzeug) === null) ? ["Für dieses Fahrzeug gibt es keinen Kilometersatz."] : []),
    ...(r.ausgaben.some((x) => x.betrag <= 0) ? ["Jede Ausgabe braucht einen Betrag."] : []),
    ...(r.ausgaben.some((x) => x.datum < addDays(r.beginn, -AUSGABE_VORHER_TAGE)) ? ["Eine Ausgabe liegt mehr als ein Jahr vor der Reise."] : []),
    ...(r.ausgaben.some((x) => x.datum > addDays(r.ende, 60)) ? ["Eine Ausgabe liegt mehr als 60 Tage nach der Reise."] : []),
  ];
}

const naechtlich = (datum: string, ort: string) => uebernachtungPauschale(kalenderjahr(datum), ort);

const zuVielText = ({ datum, zuViel }: Verpflegungstag): string[] =>
  zuViel
    ? [
        `Für den ${datum.split("-").reverse().join(".")} hat die andere Reise ${formatEuro(zuViel)} mehr Verpflegung erstattet, als für beide zusammen steuerfrei ist. Korrigiere sie und trage die gestellte Mahlzeit dort ein.`,
      ]
    : [];

/** Was die Person noch wissen sollte; nichts davon hält die Abrechnung auf. `hotelbeleg`: An der Reise hängt eine Rechnung über eine Übernachtung */
export function reiseHinweise(r: Reise, a: Reiseabrechnung, hotelbeleg = false): string[] {
  if (zeitraumProbleme(r).length > 0) return [];
  const arbeitnehmer = wieArbeitnehmer(r.reisender);
  const mahlzeit = r.tage.some((t) => Object.keys(t.mahlzeiten).length > 0);
  const doppelt = r.tage.some((t) => t.nacht === "pauschale") && (hotelbeleg || r.ausgaben.some((x) => x.art === "unterkunft"));
  const privateNacht = r.tage.some((t) => t.privat && (t.nacht === "pauschale" || t.nacht === "fahrzeug"));
  return [
    ...a.tage.flatMap(zuVielText),
    ...(a.tage.some((t) => t.grund?.startsWith("Mehr als drei Monate"))
      ? ["Nach drei Monaten am selben Einsatzort gibt es keine Verpflegungspauschale mehr."]
      : []),
    ...(arbeitnehmer && mahlzeit
      ? ["Mahlzeiten auf Kosten des Betriebs: Im Lohnkonto und in der Lohnsteuerbescheinigung steht dafür der Großbuchstabe „M“."]
      : []),
    ...(doppelt ? [`Für eine Nacht gilt entweder die Rechnung oder „${NAECHTE_ARTEN.pauschale}“, nicht beides.`] : []),
    ...(privateNacht ? ["Die Nacht nach einem privaten Tag ist privat; dafür gibt es keine Pauschale."] : []),
    ...(r.tage.some((t) => t.nacht === "fahrzeug") ? ["Die Pauschale für Nächte im Fahrzeug gilt einheitlich für das ganze Kalenderjahr."] : []),
    ...(tagesarten(r).every((t) => t === null)
      ? ["Verpflegung gibt es erst ab mehr als 8 Stunden Abwesenheit. Zwei Termine an einem Tag zählen zusammen: Trag sie als eine Reise mit Pause ein."]
      : []),
  ];
}

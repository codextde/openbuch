import type { Lohnposten } from "../lohnarten.ts";
import type { Bestandteil, LohnDienstwagen } from "../lohnabrechnung/typen.ts";
import { type Cents, formatEuro, roundHalfAwayFromZero, taxIncluded, taxOf } from "../money.ts";
import { entfernungspauschale } from "../pauschalen.ts";
import { type PrivateUseRate, privateUseMonth, roundedListPrice, suggestedPrivateUseRate } from "../private-use.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { kalenderjahr } from "../wirtschaftsjahr.ts";
import { dienstwagenvorteil } from "./dienstwagen.ts";

/*
 * Dienstwagen in der Lohnabrechnung über 1 % und 0,03 % hinaus: Elektro- und Plug-in-Hybridautos, einzelne Fahrten zu 0,002 %, Fahrtenbuch,
 * Nutzungsentgelt, 15 % Pauschalsteuer für die Wege. Den Vorteil nach dem Listenpreis rechnet `dienstwagenvorteil`.
 *
 * - Listenpreis zur Hälfte oder zu einem Viertel: § 8 Abs. 2 Satz 2 mit § 6 Abs. 1 Nr. 4 Satz 2 Nr. 2 bis 5 EStG; erst teilen, dann auf volle
 *   100 € abrunden (BMF v. 5.11.2021, BStBl I S. 2205, Rn. 12), auch für die Wege (Rn. 12 Satz 2). Für den Lohn zählt neben Kauf und Leasing
 *   der Tag, an dem der Betrieb den Wagen zum ersten Mal überlassen hat (Rn. 21 und 22).
 * - Einzelbewertung: die Tage mit Datum, im Jahr höchstens 180 Fahrten (BMF v. 3.3.2022, BStBl I S. 232, Rn. 13).
 * - Fahrtenbuch: Kilometer mal Kosten je Kilometer, mit 12,5 % AfA im Jahr (Rn. 26 bis 36). Bis die Jahreskosten feststehen, vorläufig 0,001 %
 *   des Listenpreises je Kilometer (Rn. 31); danach ist jeder Monat zu berichtigen.
 * - Nutzungsentgelt mindert erst den Wert der Privatfahrten, dann den der Wege, höchstens bis null (Rn. 52 und 56).
 * - 15 %: die Wege bis zur Entfernungspauschale (§ 40 Abs. 2 Satz 2 Nr. 1 Buchst. a EStG), dann beitragsfrei (§ 1 Abs. 1 Satz 1 Nr. 3 SvEV).
 *   Bei 0,03 % gelten 15 Arbeitstage im Monat, bei weniger als fünf Tagen in der Woche anteilig; bei einzelnen Fahrten die erklärten Tage
 *   (BMF v. 18.11.2021, BStBl I S. 2315, Rz. 36, 40 und 41).
 * - Umsatzsteuer: die lohnsteuerlichen Werte als Bruttowerte, aber immer aus dem vollen Listenpreis; beim Fahrtenbuch die Nettokosten, zu
 *   denen die Steuer hinzukommt (UStAE 15.23 Abs. 11 Satz 2). Das Nutzungsentgelt mindert sie nicht, es ist selbst Entgelt.
 */

export type DienstwagenWege = "monat" | "fahrten";

/** Was es über Listenpreis, Antrieb und Entfernung hinaus gibt; fehlt beim Verbrenner nach 1 % und 0,03 % */
export interface DienstwagenZusatz {
  /** Kauf, Beginn des Leasings oder erste Überlassung an Beschäftigte, JJJJ-MM-TT; bestimmt bei Elektro und Hybrid den Satz */
  anschaffung: string | null;
  /** 100: ganzer Listenpreis, 50: die Hälfte, 25: ein Viertel */
  satz: PrivateUseRate;
  /** false: Privatfahrten sind nachweislich untersagt, es zählen nur die Wege (Rn. 11 und 19) */
  privat: boolean;
  /** Wege mit 0,03 % im Monat oder einzeln mit 0,002 % je Fahrt; gilt für das ganze Kalenderjahr */
  wege: DienstwagenWege;
  /** Fahrtenbuch statt Listenpreis: Kosten je Kilometer in Hundertstel Cent mit Umsatzsteuer und netto; beide null bis zur Jahresabrechnung */
  fahrtenbuch: { kosten: number | null; netto: number | null } | null;
  /** Wege bis zur Entfernungspauschale mit 15 % vom Betrieb versteuert */
  pauschal15: boolean;
  /** Arbeitstage in der Woche an der ersten Tätigkeitsstätte, für die 15 Tage im Monat */
  wochentage: number;
  /** Was die Person im Monat für die private Nutzung zahlt */
  nutzungsentgelt: Cents;
  /** Die Person zahlt es selbst, etwa die Leasingrate: Es mindert den Vorteil, nicht die Auszahlung */
  direkt: boolean;
}

export const OHNE_WAGENZUSATZ: DienstwagenZusatz = {
  anschaffung: null,
  satz: 100,
  privat: true,
  wege: "monat",
  fahrtenbuch: null,
  pauschal15: false,
  wochentage: 5,
  nutzungsentgelt: 0,
  direkt: false,
};

/** Fahrten eines Monats: Tage im Monat mit einem Weg zur Arbeit, Kilometer nach dem Fahrtenbuch */
export interface DienstwagenFahrten {
  tage: readonly number[];
  /** Tage mit einem Weg in den Monaten davor im selben Jahr */
  vorher: number;
  kmPrivat: number;
  kmWege: number;
}

/** Bemessung und Steuer eines Umsatzes an die Person, wenn sie nicht 19/119 des Sachbezugs sind */
export interface SachbezugUmsatz {
  basis: Cents;
  steuer: Cents;
}

/** Posten nach dem Netto, mit dem der Betrieb das Nutzungsentgelt einbehält */
export const NUTZUNGSENTGELT = "nutzungsentgelt";

const ausBrutto = (brutto: Cents): SachbezugUmsatz => {
  const steuer = taxIncluded(brutto, 1900);
  return { basis: brutto - steuer, steuer };
};
const ausNetto = (basis: Cents): SachbezugUmsatz => ({ basis, steuer: taxOf(basis, 1900) });
export const umsatzBrutto = (u: SachbezugUmsatz): Cents => u.basis + u.steuer;

/** Wert eines Fahrrads und eines Wagens: was die Person zahlt, ist mindestens Entgelt */
export const sachbezugUmsatz = (wert: { brutto: Cents } | { netto: Cents }, gezahlt: Cents): SachbezugUmsatz => {
  const u = "brutto" in wert ? ausBrutto(wert.brutto) : ausNetto(wert.netto);
  return umsatzBrutto(u) < gezahlt ? ausBrutto(gezahlt) : u;
};

const braucht = (z: DienstwagenZusatz): "fahrtenbuch" | "fahrten" | null => (z.fahrtenbuch ? "fahrtenbuch" : z.wege === "fahrten" ? "fahrten" : null);

/** Ob für jeden Monat Fahrten einzutragen sind: Tage bei der Einzelbewertung, Kilometer beim Fahrtenbuch */
export const wagenBrauchtFahrten = (d: LohnDienstwagen | null | undefined) => (d?.zusatz ? braucht(d.zusatz) : null);

/** Was an den Zusatzangaben nicht stimmt; null = in Ordnung */
export function wagenZusatzFehler(d: LohnDienstwagen): string | null {
  const z = d.zusatz;
  if (d.antrieb !== "verbrenner" && !z?.anschaffung)
    return "Für den Dienstwagen fehlt der Tag, an dem er gekauft, geleast oder zum ersten Mal überlassen wurde";
  if (!z) return null;
  const hoechstens = z.anschaffung ? suggestedPrivateUseRate(d.antrieb, d.listenpreis, z.anschaffung) : 100;
  const pruefungen: [boolean, string][] = [
    [d.antrieb !== "verbrenner" || z.satz === 100, "Den halben oder geviertelten Listenpreis gibt es nur für Elektro- und Plug-in-Hybridautos"],
    [
      z.satz >= hoechstens,
      "Mit diesem Listenpreis und diesem Tag der Anschaffung gilt für den Dienstwagen ein höherer Anteil des Listenpreises (§ 6 Abs. 1 Nr. 4 Satz 2 EStG)",
    ],
    [d.antrieb !== "elektro" || z.satz === hoechstens, "Der Anteil des Listenpreises passt nicht zu Listenpreis und Anschaffung des Elektroautos"],
    [z.privat || !z.fahrtenbuch, "Ein Fahrtenbuch bewertet Privatfahrten und Wege zusammen (BMF-Schreiben vom 3. März 2022, Rn. 27)"],
    [
      !z.fahrtenbuch || (z.fahrtenbuch.kosten === null) === (z.fahrtenbuch.netto === null),
      "Zum Fahrtenbuch gehören die Kosten je Kilometer mit und ohne Umsatzsteuer; bis zur Jahresabrechnung bleiben beide leer",
    ],
    [z.wochentage >= 1 && z.wochentage <= 5, "Für die Wege mit 15 % zählen ein bis fünf Arbeitstage in der Woche"],
    [z.privat || d.entfernungKm > 0, "Ohne Privatfahrten und ohne Wege zur Arbeit gibt es keinen Sachbezug; nimm den Dienstwagen heraus"],
  ];
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? null;
}

export interface WagenMonat {
  /** Vorteil nach dem Nutzungsentgelt */
  privat: Cents;
  wege: Cents;
  /** Teil der Wege mit 15 % Pauschalsteuer */
  pauschal: Cents;
  /** Nutzungsentgelt, soweit es den Vorteil mindert */
  angerechnet: Cents;
  /** Einzeln bewertete Fahrten; null bei 0,03 % und Fahrtenbuch */
  fahrten: number | null;
  umsatz: SachbezugUmsatz;
}

type Ergebnis = { ok: true; monat: WagenMonat } | { ok: false; meldung: string };

const einProzent = (d: LohnDienstwagen, satz: PrivateUseRate): Cents =>
  privateUseMonth({ drive: d.antrieb, listPrice: d.listenpreis, rate: satz, vat: false }).withdrawal;

/** Kilometer mal Kosten: nach der Jahresabrechnung die eigenen, sonst 0,001 % des Listenpreises */
function nachFahrtenbuch(d: LohnDienstwagen, z: DienstwagenZusatz, f: DienstwagenFahrten) {
  const { kosten, netto } = z.fahrtenbuch!;
  const km = f.kmPrivat + f.kmWege;
  if (kosten === null || netto === null) {
    const wert = (n: number) => roundHalfAwayFromZero((roundedListPrice(d.listenpreis) * n) / 100_000);
    return { privat: wert(f.kmPrivat), wege: wert(f.kmWege), wert: { brutto: wert(f.kmPrivat) + wert(f.kmWege) } };
  }
  const wert = (n: number, satz: number) => roundHalfAwayFromZero((n * satz) / 100);
  return { privat: wert(f.kmPrivat, kosten), wege: wert(f.kmWege, kosten), wert: { netto: wert(km, netto) } };
}

/** Tage, für die es die Entfernungspauschale gibt */
const wegetage = (z: DienstwagenZusatz, f: DienstwagenFahrten | null): number => (braucht(z) ? (f?.tage.length ?? 0) : 3 * z.wochentage);

/** Werte eines Monats; `fahrten` fehlt, solange für den Monat nichts eingetragen ist */
export function wagenImMonat(d: LohnDienstwagen, jahr: number, fahrten: DienstwagenFahrten | null): Ergebnis {
  const z = d.zusatz ?? OHNE_WAGENZUSATZ;
  const fehler = wagenZusatzFehler(d);
  if (fehler) return { ok: false, meldung: `${fehler}.` };
  const noetig = braucht(z);
  if (noetig && !fahrten) {
    return {
      ok: false,
      meldung:
        noetig === "fahrten"
          ? "Für den Dienstwagen fehlen die Tage mit einem Weg zur Arbeit. Trag sie unter „Fahrten mit dem Dienstwagen“ ein, auch wenn es keine gab."
          : "Für den Dienstwagen fehlen die Kilometer aus dem Fahrtenbuch. Trag sie unter „Fahrten mit dem Dienstwagen“ ein, auch wenn es keine gab.",
    };
  }
  if (z.fahrtenbuch) {
    const { privat, wege, wert } = nachFahrtenbuch(d, z, fahrten!);
    return { ok: true, monat: { ...abgezogen(d, z, jahr, fahrten, privat, wege), fahrten: null, umsatz: sachbezugUmsatz(wert, z.nutzungsentgelt) } };
  }
  const einzeln = noetig ? { imMonat: fahrten!.tage.length, vorher: fahrten!.vorher } : null;
  const vorteil = (satz: PrivateUseRate) =>
    dienstwagenvorteil({ einProzent: einProzent(d, satz), privat: z.privat, km: d.entfernungKm, fahrten: einzeln, nutzungsentgelt: 0 });
  const { privat, wege, fahrten: gezaehlt } = vorteil(z.satz);
  return {
    ok: true,
    monat: { ...abgezogen(d, z, jahr, fahrten, privat, wege), fahrten: gezaehlt, umsatz: sachbezugUmsatz({ brutto: vorteil(100).gesamt }, z.nutzungsentgelt) },
  };
}

function abgezogen(d: LohnDienstwagen, z: DienstwagenZusatz, jahr: number, f: DienstwagenFahrten | null, privat: Cents, wege: Cents) {
  const angerechnet = Math.min(z.nutzungsentgelt, privat + wege);
  const restWege = wege - Math.max(0, angerechnet - privat);
  const pauschal = z.pauschal15 ? Math.min(restWege, entfernungspauschale(jahr, wegetage(z, f), d.entfernungKm)) : 0;
  return { privat: Math.max(0, privat - angerechnet), wege: restWege, pauschal, angerechnet };
}

const ANTEIL: Readonly<Record<number, string>> = { 100: "", 50: " des halben Listenpreises", 25: " von einem Viertel des Listenpreises" };

/** Der Wagen als Bezüge der Abrechnung; die erste Zeile trägt den Umsatz, auch wenn vom Vorteil nichts übrig ist */
export function wagenPosten(d: LohnDienstwagen, lohnart: string, m: WagenMonat): Lohnposten[] {
  const z = d.zusatz ?? OHNE_WAGENZUSATZ;
  const buch = z.fahrtenbuch !== null;
  const abzug = m.angerechnet > 0 ? ` nach Nutzungsentgelt von ${formatEuro(m.angerechnet)}` : "";
  const wege = buch
    ? "Dienstwagen, Wege zur ersten Tätigkeitsstätte (Fahrtenbuch)"
    : m.fahrten === null
      ? `Dienstwagen, Fahrten zur ersten Tätigkeitsstätte (0,03 %${ANTEIL[z.satz]} je km, ${d.entfernungKm} km)`
      : `Dienstwagen, ${m.fahrten} ${m.fahrten === 1 ? "Fahrt" : "Fahrten"} zur ersten Tätigkeitsstätte (0,002 %${ANTEIL[z.satz]} je km, ${d.entfernungKm} km)`;
  const zeile = (bezeichnung: string, betrag: Cents, pauschal = false): Lohnposten => ({
    lohnart,
    bezeichnung,
    betrag,
    steuer: pauschal ? "pauschal15" : "laufend",
    sv: pauschal ? "frei" : "laufend",
    wirkung: "sachbezug",
  });
  const zeilen = [
    zeile(`Dienstwagen, private Nutzung (${buch ? "Fahrtenbuch" : `1 %${ANTEIL[z.satz]}`})${abzug}`, m.privat),
    zeile(wege, m.wege - m.pauschal),
    zeile(`${wege}, mit 15 % pauschal versteuert`, m.pauschal, true),
  ].filter((p) => p.betrag > 0);
  const [erste = zeile(`Dienstwagen${abzug}`, 0), ...weitere] = zeilen;
  return [
    { ...erste, umsatz: m.umsatz },
    ...weitere,
    ...(z.nutzungsentgelt > 0 && !z.direkt ? [nutzungsentgeltPosten("Nutzungsentgelt Dienstwagen", z.nutzungsentgelt)] : []),
  ];
}

export const nutzungsentgeltPosten = (bezeichnung: string, betrag: Cents): Lohnposten => ({
  lohnart: NUTZUNGSENTGELT,
  bezeichnung,
  betrag: -betrag,
  steuer: "frei",
  sv: "frei",
  wirkung: "netto",
});

/** Regelmäßiger Sachbezug, soweit er Entgelt der Sozialversicherung ist; ohne eingetragene Fahrten mit 15 Tagen im Monat geschätzt */
export function wagenRegelmaessig(d: LohnDienstwagen, jahr: number, fahrten: DienstwagenFahrten | null): Cents {
  const tage = Array.from({ length: 3 * (d.zusatz?.wochentage ?? 5) }, (_, i) => i + 1);
  const r = wagenImMonat(d, jahr, fahrten ?? { tage, vorher: 0, kmPrivat: 0, kmWege: 0 });
  return r.ok ? r.monat.privat + r.monat.wege - r.monat.pauschal : 0;
}

/** Umsätze an die Person aus den Bezügen einer Abrechnung; null, wenn keiner eine eigene Bemessung hat */
export function umsatzDerSachbezuege(bestandteile: readonly Pick<Bestandteil, "betrag" | "sachbezug" | "umsatz">[]): SachbezugUmsatz | null {
  const eigene = bestandteile.flatMap((b) => (b.umsatz ? [b.umsatz] : []));
  if (eigene.length === 0) return null;
  const wagen = bestandteile.filter((b) => b.sachbezug === "kfz");
  // Ein Verbrenner nach 1 % und 0,03 % trägt keine eigene Bemessung; sein Sachbezug ist der Bruttowert
  const ohne = wagen.some((b) => b.umsatz) ? [] : [ausBrutto(wagen.reduce((s, b) => s + b.betrag, 0))];
  return [...eigene, ...ohne].reduce((s, u) => ({ basis: s.basis + u.basis, steuer: s.steuer + u.steuer }));
}

/** Was für Fahrzeuge an die Person als Umsatz zählt, mit Umsatzsteuer; ohne eigene Bemessung der Sachbezug */
export function sachbezugBrutto(bestandteile: readonly Pick<Bestandteil, "betrag" | "sachbezug" | "umsatz">[]): Cents {
  const umsatz = umsatzDerSachbezuege(bestandteile);
  return umsatz ? umsatzBrutto(umsatz) : bestandteile.reduce((s, b) => (b.sachbezug === "kfz" ? s + b.betrag : s), 0);
}

/**
 * Kalenderjahr, in dem die Methode wechselt, obwohl der Wagen bleibt; null, wenn nicht: 0,03 % oder einzelne Fahrten gelten einheitlich für das
 * Jahr und alle Wagen (Rn. 13 Buchst. f), Listenpreis oder Fahrtenbuch für das Jahr und denselben Wagen (Rn. 41)
 */
export function methodenwechsel(fassungen: readonly { gueltigAb: string; dienstwagen: LohnDienstwagen | null | undefined }[]): number | null {
  const abschnitte = fassungen.flatMap(({ gueltigAb, dienstwagen: d }, i) => {
    if (!d) return [];
    const von = [d.ab, gueltigAb].sort()[1]!;
    // Das Ende zählt nicht mehr dazu; der letzte Tag des Wagens schon, deshalb mit einem Zeichen dahinter
    const ende = [d.bis === null ? "9999" : `${d.bis}+`, fassungen[i + 1]?.gueltigAb ?? "9999"].sort()[0]!;
    return von < ende ? [{ d, z: d.zusatz ?? OHNE_WAGENZUSATZ, von, ende }] : [];
  });
  for (const [i, a] of abschnitte.entries()) {
    for (const b of abschnitte.slice(i + 1)) {
      const jahr = kalenderjahr(b.von);
      if (a.ende <= monatsgrenzen(jahr, 1).erster) continue;
      const einzeln = (x: typeof a) => x.z.wege === "fahrten";
      const nurListenpreis = !a.z.fahrtenbuch && !b.z.fahrtenbuch && a.d.entfernungKm > 0 && b.d.entfernungKm > 0;
      const derselbe = a.d.listenpreis === b.d.listenpreis && a.d.antrieb === b.d.antrieb;
      if (nurListenpreis && einzeln(a) !== einzeln(b)) return jahr;
      if (derselbe && (a.z.fahrtenbuch === null) !== (b.z.fahrtenbuch === null)) return jahr;
    }
  }
  return null;
}

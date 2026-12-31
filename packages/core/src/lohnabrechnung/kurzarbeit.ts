import { type Cents, formatEuro, formatHundredths } from "../money.ts";
import { feiertagslohn, fiktivesEntgelt, KUG_TABELLE_GEPRUEFT, kurzarbeitergeld, type KurzarbeitMonat } from "../kurzarbeit/betrag.ts";
import { istStundenlohn, LOHNART_BASEN, type Lohnposten } from "../lohnarten.ts";
import type { KurzarbeitErgebnis } from "../kurzarbeit/typen.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/index.ts";
import { nettoposten } from "./posten.ts";
import { type Bestandteil, type LohnabrechnungEingabe, type LohnStammdaten, regelmaessigesEntgelt } from "./typen.ts";
import { type Abrechnungszeitraum, gehaltImZeitraum } from "./zeitraum.ts";

/** Vom Rechenkern gebildet; die ersten beiden zahlt der Betrieb für die Agentur für Arbeit und die Krankenkasse aus, `feiertag` ist Lohn */
export const KURZARBEIT_LOHNART = { kug: "kurzarbeitergeld", krankengeld: "krankengeld_kug", feiertag: "feiertagslohn_kug" } as const;
export const istKurzarbeit = (lohnart: string | undefined): boolean => lohnart === KURZARBEIT_LOHNART.kug || lohnart === KURZARBEIT_LOHNART.krankengeld;

/** Gehalt nach den Stunden, die nicht ausfallen */
export const kurzlohn = (gehalt: Cents, k: Pick<KurzarbeitMonat, "sollStunden" | "ausfall" | "krank" | "feiertag">): Cents =>
  k.sollStunden > 0 ? Math.round((gehalt * Math.max(k.sollStunden - ausgefallen(k), 0)) / k.sollStunden) : gehalt;

/** Stunden, für die es keinen vollen Lohn gibt */
const ausgefallen = (k: Pick<KurzarbeitMonat, "ausfall" | "krank" | "feiertag">): number => k.ausfall + k.krank + (k.feiertag ?? 0);

const MEHRARBEIT: readonly string[] = ["ueberstunden", "ueberstundenzuschlag"];

const mehrarbeitIn = (posten: readonly Lohnposten[]): Cents =>
  posten.filter((p) => p.sv === "laufend" && MEHRARBEIT.includes(p.lohnart)).reduce((n, p) => n + p.betrag, 0);

/** Gearbeitete und ohne Arbeit bezahlte Stunden beim Stundenlohn, ohne Überstunden */
const bezahlteStunden = (posten: readonly Lohnposten[]): number => posten.filter((p) => istStundenlohn(p.lohnart)).reduce((n, p) => n + (p.menge ?? 0), 0);

export const feiertagslohnKug = (posten: readonly Lohnposten[]): Cents =>
  posten.filter((p) => p.lohnart === KURZARBEIT_LOHNART.feiertag).reduce((n, p) => n + p.betrag, 0);

/** Laufendes Entgelt des Monats ohne den Ausfall und wie gezahlt */
interface Entgelte {
  soll: Cents;
  /** Gezahlt mit dem vollen Lohn für `feiertag` und dem für Tage ohne Lohn: Beides fehlt nicht wegen der Kurzarbeit (Hinweise Kug der Bundesagentur 12/2025, Nr. 11.1, 11.2 und 11.4) */
  gezahlt: Cents;
  /** Voller Lohn der Feiertage, die nur in Höhe des Kurzarbeitergeldes bezahlt werden */
  feiertag: Cents;
}

function entgelte(e: LohnabrechnungEingabe, k: KurzarbeitMonat, z: Abrechnungszeitraum, g: Gezahlt): Entgelte {
  const { stundenlohn, monatsgehalt } = e.stammdaten;
  const lohn = (stunden: number) => Math.round((stunden * (stundenlohn ?? 0)) / 100);
  const gehalt = gehaltImZeitraum(e, z) ?? monatsgehalt;
  const feiertag = !k.feiertag ? 0 : stundenlohn === undefined ? Math.round((gehalt * k.feiertag) / Math.max(k.sollStunden, 1)) : lohn(k.feiertag);
  const ohneLohn = stundenlohn === undefined ? monatsgehalt - gehalt : lohn(k.ohneLohn ?? 0);
  const fehlt = stundenlohn === undefined ? monatsgehalt - g.grundlohn : lohn(k.ausfall + k.krank) + feiertag + ohneLohn;
  const gezahlt = g.gezahlt - feiertagslohnKug(g.posten);
  return { soll: k.soll ?? gezahlt - mehrarbeitIn(g.posten) + fehlt, gezahlt: gezahlt + feiertag + ohneLohn, feiertag };
}

/** Lohn für Feiertage, die auch wegen der Kurzarbeit ausfielen, in Höhe des Kurzarbeitergeldes; leer, wenn der volle gezahlt wird */
export function feiertagsPosten(e: LohnabrechnungEingabe, z: Abrechnungszeitraum, g: Gezahlt): Lohnposten[] {
  const k = e.kurzarbeit;
  if (!k?.feiertag) return [];
  const { soll, gezahlt, feiertag } = entgelte(e, k, z, g);
  const betrag = feiertagslohn(e.jahr, k, { soll, ist: gezahlt + k.istZusatz, voll: feiertag });
  const { steuer, sv, wirkung } = LOHNART_BASEN.laufend;
  if (betrag === 0) return [];
  return [
    { lohnart: KURZARBEIT_LOHNART.feiertag, bezeichnung: "Feiertagslohn in Höhe des Kurzarbeitergeldes", betrag, menge: k.feiertag, steuer, sv, wirkung },
  ];
}

/**
 * Warum es nach der Versicherung der Person kein Kurzarbeitergeld gibt oder OpenBuch es nicht rechnet: Es setzt Pflicht in der
 * Arbeitslosenversicherung voraus (§ 98 Abs. 1 Nr. 1 SGB III) und ruht mit voller Altersrente (§ 107 Abs. 2 SGB III)
 */
export function ohneKurzarbeitergeld(v: LohnStammdaten["versicherung"]): string | null {
  if (v?.ausbildung)
    return "Fällt die Ausbildung aus, zahlst du die Vergütung bis zu sechs Wochen weiter (§ 19 Abs. 1 Nr. 2 BBiG). Kurzarbeit rechnet OpenBuch in der Ausbildung nicht; lass den Monat danach extern abrechnen.";
  if (v && v.av !== "voll")
    return "Kurzarbeitergeld gibt es nur mit Pflicht in der Arbeitslosenversicherung (§ 98 Abs. 1 SGB III). Im Studium, neben der Schule, nach der Regelaltersgrenze und mit voller Erwerbsminderung ist man dort frei (§§ 27 und 28 SGB III).";
  if (v?.personengruppe === "120") return "Mit einer vollen Altersrente ruht das Kurzarbeitergeld (§ 107 Abs. 2 mit § 156 SGB III).";
  if (v?.rv === "befreit") return "Kurzarbeit bei Beiträgen zu einem Versorgungswerk rechnet OpenBuch nicht. Lass den Monat extern abrechnen.";
  return null;
}

interface Gezahlt {
  /** Laufendes beitragspflichtiges Entgelt */
  gezahlt: Cents;
  /** Davon das Gehalt; 0 beim Stundenlohn */
  grundlohn: Cents;
  posten: readonly Lohnposten[];
}

/** Warum sich ein Monat mit Kurzarbeit nicht rechnen lässt */
function ausschluss(
  e: LohnabrechnungEingabe,
  k: KurzarbeitMonat,
  z: Abrechnungszeitraum,
  { soll, ist, bezahlt }: { soll: Cents; ist: Cents; bezahlt: number },
): string | null {
  const s = e.stammdaten;
  const ohneAnspruch = ohneKurzarbeitergeld(s.versicherung);
  if (ohneAnspruch) return ohneAnspruch;
  const w = svBeschaeftigtJahr(e.jahr)?.werte;
  const teilweise = z.teilmonat || z.lohntage !== 30;
  const ohneLohn = ausgefallen(k);
  const pruefungen: [boolean, string][] = [
    [
      s.art !== "beschaeftigt",
      "Kurzarbeitergeld gibt es nur für Beschäftigte, die in der Arbeitslosenversicherung pflichtig sind (§ 98 Abs. 1 SGB III), nicht im Minijob und nicht für beteiligte Geschäftsführer.",
    ],
    [
      s.kv.art === "privat" && k.krank > 0,
      "Krankengeld in Höhe des Kurzarbeitergeldes zahlt nur eine gesetzliche Krankenkasse (§ 47b Abs. 4 SGB V). Für privat Versicherte gilt der Vertrag mit ihrer Versicherung; trag hier keine Stunden mit Krankengeld ein.",
    ],
    [
      s.kv.art === "privat" && (k.feiertag ?? 0) > 0,
      "Feiertagslohn in Höhe des Kurzarbeitergeldes rechnet OpenBuch bei privater Krankenversicherung nicht, weil der Zuschuss daraus nicht geklärt ist. Zahl für den Feiertag den vollen Lohn und lass das Feld leer.",
    ],
    [
      s.mehrfach !== undefined,
      "Kurzarbeit neben einer weiteren Beschäftigung rechnet OpenBuch nicht: Die Arbeitgeber teilen sich die Beitragsbemessungsgrenzen. Lass den Monat extern abrechnen.",
    ],
    [
      z.lohnzeiten.length === 0,
      "In diesem Monat gibt es keinen Lohn, also fällt auch keiner wegen Kurzarbeit aus. Nimm die Angaben unter „Kurzarbeit“ heraus.",
    ],
    [
      teilweise && w !== undefined && soll > w.bbgRvAv,
      `Über ${formatEuro(w?.bbgRvAv ?? 0)} Entgelt rechnet OpenBuch Kurzarbeit nur in ganzen Monaten, ohne Eintritt, Austritt oder Zeiten ohne Lohn. Lass diesen Monat extern abrechnen.`,
    ],
    [
      teilweise && s.stundenlohn !== undefined && k.ohneLohn === undefined,
      "Für die Tage ohne Lohn fehlen die Arbeitsstunden. Trag die Arbeitszeit in den Stammdaten ein.",
    ],
    [
      s.ausland !== undefined && s.ausland.art !== "wohnsitz",
      "Kurzarbeit zusammen mit einer Freistellung oder dem Steuersatz für Grenzgänger aus der Schweiz rechnet OpenBuch nicht. Lass den Monat extern abrechnen.",
    ],
    [
      k.ohneSteuer && s.ausland === undefined,
      "Ohne Lohnsteuer rechnet die Tabelle nur bei Wohnsitz in einem Staat, der das Kurzarbeitergeld selbst besteuert (§ 153 Abs. 4 SGB III). Trag ihn unter „Ausland“ ein.",
    ],
    [
      w !== undefined && s.uebergangsbereich !== false && regelmaessigesEntgelt(s, e.regelmaessig) <= w.uebergangsbereichBis,
      `Wer regelmäßig höchstens ${formatEuro(w?.uebergangsbereichBis ?? 0)} verdient, ist im Übergangsbereich. Kurzarbeit rechnet OpenBuch dort nicht; lass den Monat extern abrechnen.`,
    ],
    [k.ausfall + k.krank <= 0, "Für die Kurzarbeit fehlen die Ausfallstunden."],
    [ohneLohn > k.sollStunden, "Es sind mehr Ausfallstunden eingetragen, als der Monat Arbeitsstunden hat. Prüf die Stunden unter „Kurzarbeit“."],
    [
      bezahlt + ohneLohn > k.sollStunden,
      `Gearbeitete und bezahlte Stunden (${formatHundredths(bezahlt)}) und Ausfallstunden (${formatHundredths(ohneLohn)}) sind zusammen mehr als die ${formatHundredths(k.sollStunden)} Stunden des Monats: Für einen Teil gäbe es Lohn und Kurzarbeitergeld. Zieh die ausgefallenen Stunden von den bezahlten ab, auch an kranken Tagen.`,
    ],
    [
      soll <= ist,
      `Ohne den Ausfall wären es ${formatEuro(soll)}, gezahlt sind ${formatEuro(ist)}. Damit fehlt kein Lohn und es gibt kein Kurzarbeitergeld. Prüf die Beträge unter „Kurzarbeit“.`,
    ],
    [
      k.krank > 0 && w !== undefined && soll > w.bbgKv,
      `Krankengeld in Höhe des Kurzarbeitergeldes rechnet OpenBuch nur bis ${formatEuro(w?.bbgKv ?? 0)} Entgelt im Monat, weil sich darüber die Krankenkasse die Beitragsbemessungsgrenze mit dem Betrieb teilt. Frag die Krankenkasse.`,
    ],
  ];
  return pruefungen.find(([gilt]) => gilt)?.[1] ?? null;
}

const HINWEISE = {
  steuer:
    "Kurzarbeitergeld ist steuerfrei, erhöht aber den Steuersatz auf das übrige Einkommen (§ 32b EStG). Ab 410 € im Jahr muss die Person eine Steuererklärung abgeben (§ 46 Abs. 2 Nr. 1 EStG).",
  tabelle:
    "Das Kurzarbeitergeld ist mit den Werten dieses Jahres nach dem Verfahren der Bundesagentur für Arbeit gerechnet, aber noch nicht mit ihrer Tabelle verglichen. Vergleiche es vor dem Festschreiben.",
  krankengeld: "Das Krankengeld erstattet die Krankenkasse. Die Beiträge daraus führt sie selbst ab.",
  feiertag: "Den Feiertagslohn in Höhe des Kurzarbeitergeldes erstattet niemand. Er ist zu versteuern, die Beiträge daraus trägst du allein.",
  eintritt:
    "Wer während der Kurzarbeit neu anfängt, bekommt nur Kurzarbeitergeld, wenn die Einstellung zwingend war oder auf eine Ausbildung folgt (§ 98 Abs. 1 Nr. 2 SGB III). Vermerk den Tag für die Liste.",
  austritt:
    "Nach einer Kündigung oder einem Aufhebungsvertrag gibt es kein Kurzarbeitergeld mehr (§ 98 Abs. 1 Nr. 3 SGB III). Endet die Beschäftigung so, nimm die Stunden heraus.",
};

/** Fiktives Entgelt für die Beiträge, Leistung und Zeilen der Abrechnung; ein Text, wenn es nicht geht */
export function kurzarbeitImMonat(
  e: LohnabrechnungEingabe,
  z: Abrechnungszeitraum,
  g: Gezahlt,
): string | { fiktiv: Cents; ergebnis: KurzarbeitErgebnis; posten: Bestandteil[]; hinweise: string[] } | null {
  const k = e.kurzarbeit;
  if (!k) return null;
  const { soll, gezahlt, feiertag } = entgelte(e, k, z, g);
  const bezahlt = bezahlteStunden(g.posten);
  const grund = ausschluss(e, k, z, { soll, ist: gezahlt + k.istZusatz, bezahlt });
  if (grund) return grund;
  const gerechnet = kurzarbeitergeld(e.jahr, k, { soll, gezahlt, mehrarbeit: mehrarbeitIn(g.posten) });
  if (!gerechnet) return `Die Werte für ${e.jahr} fehlen, um das Kurzarbeitergeld zu rechnen.`;
  const ergebnis = { ...gerechnet, fehlt: gerechnet.fehlt + feiertag - feiertagslohnKug(g.posten) };
  if (ergebnis.kug + ergebnis.krankengeld === 0) {
    return "Soll und Ist ergeben denselben Betrag in der Tabelle der Bundesagentur, etwa weil beide über der Beitragsbemessungsgrenze liegen. Es gibt kein Kurzarbeitergeld; nimm die Angaben für diesen Monat heraus.";
  }
  return {
    fiktiv: fiktivesEntgelt(e.jahr, ergebnis),
    ergebnis,
    posten: [
      ...(ergebnis.kug > 0 ? [{ ...nettoposten(KURZARBEIT_LOHNART.kug, "Kurzarbeitergeld", ergebnis.kug), menge: ergebnis.ausfall }] : []),
      ...(ergebnis.krankengeld > 0
        ? [{ ...nettoposten(KURZARBEIT_LOHNART.krankengeld, "Krankengeld in Höhe des Kurzarbeitergeldes", ergebnis.krankengeld), menge: ergebnis.krank }]
        : []),
    ],
    hinweise: [
      HINWEISE.steuer,
      ...(bezahlt > 0 && k.soll === undefined && bezahlt + ausgefallen(k) < k.sollStunden
        ? [
            `Bezahlte und ausgefallene Stunden sind zusammen ${formatHundredths(bezahlt + ausgefallen(k))} von ${formatHundredths(k.sollStunden)}. Fehlen Stunden, etwa an kranken Tagen, ist das Kurzarbeitergeld falsch.`,
          ]
        : []),
      ...(KUG_TABELLE_GEPRUEFT.includes(e.jahr) ? [] : [HINWEISE.tabelle]),
      ...(ergebnis.krankengeld > 0 ? [HINWEISE.krankengeld] : []),
      ...(feiertag > 0 ? [HINWEISE.feiertag] : []),
      ...(z.teilmonat && z.von === e.stammdaten.eintritt ? [HINWEISE.eintritt] : []),
      ...(z.teilmonat && z.bis === e.stammdaten.austritt ? [HINWEISE.austritt] : []),
    ],
  };
}

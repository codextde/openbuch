import { type Cents, formatEuro, formatHundredths } from "../money.ts";
import { fiktivesEntgelt, KUG_TABELLE_GEPRUEFT, kurzarbeitergeld, type KurzarbeitMonat } from "../kurzarbeit/betrag.ts";
import { istStundenlohn, type Lohnposten } from "../lohnarten.ts";
import type { KurzarbeitErgebnis } from "../kurzarbeit/typen.ts";
import { svBeschaeftigtJahr } from "../sozialversicherung/index.ts";
import { nettoposten } from "./posten.ts";
import { type Bestandteil, type LohnabrechnungEingabe, type LohnStammdaten, regelmaessigesEntgelt } from "./typen.ts";
import type { Abrechnungszeitraum } from "./zeitraum.ts";

/** Vom Rechenkern gebildet; beide zahlt der Betrieb für die Agentur für Arbeit und die Krankenkasse aus */
export const KURZARBEIT_LOHNART = { kug: "kurzarbeitergeld", krankengeld: "krankengeld_kug" } as const;
export const istKurzarbeit = (lohnart: string | undefined): boolean => lohnart === KURZARBEIT_LOHNART.kug || lohnart === KURZARBEIT_LOHNART.krankengeld;

/** Gehalt nach den Stunden, die nicht ausfallen */
export const kurzlohn = (gehalt: Cents, k: Pick<KurzarbeitMonat, "sollStunden" | "ausfall" | "krank">): Cents =>
  k.sollStunden > 0 ? Math.round((gehalt * Math.max(k.sollStunden - k.ausfall - k.krank, 0)) / k.sollStunden) : gehalt;

const MEHRARBEIT: readonly string[] = ["ueberstunden", "ueberstundenzuschlag"];

const mehrarbeitIn = (posten: readonly Lohnposten[]): Cents =>
  posten.filter((p) => p.sv === "laufend" && MEHRARBEIT.includes(p.lohnart)).reduce((n, p) => n + p.betrag, 0);

/** Gearbeitete und ohne Arbeit bezahlte Stunden beim Stundenlohn, ohne Überstunden */
const bezahlteStunden = (posten: readonly Lohnposten[]): number => posten.filter((p) => istStundenlohn(p.lohnart)).reduce((n, p) => n + (p.menge ?? 0), 0);

/** Entgelt ohne den Ausfall: das gezahlte ohne Mehrarbeit und der Lohn für die ausgefallenen Stunden */
function sollEntgelt(e: LohnabrechnungEingabe, k: KurzarbeitMonat, { gezahlt, grundlohn, posten }: Gezahlt): Cents {
  const s = e.stammdaten;
  const ausgefallen = s.stundenlohn === undefined ? s.monatsgehalt - grundlohn : Math.round(((k.ausfall + k.krank) * s.stundenlohn) / 100);
  return gezahlt - mehrarbeitIn(posten) + ausgefallen;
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
  const pruefungen: [boolean, string][] = [
    [
      s.art !== "beschaeftigt",
      "Kurzarbeitergeld gibt es nur für Beschäftigte, die in der Arbeitslosenversicherung pflichtig sind (§ 98 Abs. 1 SGB III), nicht im Minijob und nicht für beteiligte Geschäftsführer.",
    ],
    [
      s.kv.art === "privat",
      "Kurzarbeit bei privater Krankenversicherung rechnet OpenBuch nicht. Der Zuschuss steigt dann um den Beitrag aus dem Ausfall (§ 257 Abs. 2 SGB V); lass den Monat extern abrechnen.",
    ],
    [
      s.mehrfach !== undefined,
      "Kurzarbeit neben einer weiteren Beschäftigung rechnet OpenBuch nicht: Die Arbeitgeber teilen sich die Beitragsbemessungsgrenzen. Lass den Monat extern abrechnen.",
    ],
    [
      z.svTage !== 30 || z.teilmonat,
      "Kurzarbeit rechnet OpenBuch nur in ganzen Monaten, ohne Eintritt, Austritt oder Zeiten ohne Lohn. Lass diesen Monat extern abrechnen.",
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
    [k.ausfall + k.krank > k.sollStunden, "Es sind mehr Ausfallstunden eingetragen, als der Monat Arbeitsstunden hat. Prüf die Stunden unter „Kurzarbeit“."],
    [
      bezahlt + k.ausfall + k.krank > k.sollStunden,
      `Gearbeitete und bezahlte Stunden (${formatHundredths(bezahlt)}) und Ausfallstunden (${formatHundredths(k.ausfall + k.krank)}) sind zusammen mehr als die ${formatHundredths(k.sollStunden)} Stunden des Monats: Für einen Teil gäbe es Lohn und Kurzarbeitergeld. Zieh die ausgefallenen Stunden von den bezahlten ab, auch an kranken Tagen.`,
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
};

/** Fiktives Entgelt für die Beiträge, Leistung und Zeilen der Abrechnung; ein Text, wenn es nicht geht */
export function kurzarbeitImMonat(
  e: LohnabrechnungEingabe,
  z: Abrechnungszeitraum,
  g: Gezahlt,
): string | { fiktiv: Cents; ergebnis: KurzarbeitErgebnis; posten: Bestandteil[]; hinweise: string[] } | null {
  const k = e.kurzarbeit;
  if (!k) return null;
  const soll = k.soll ?? sollEntgelt(e, k, g);
  const bezahlt = bezahlteStunden(g.posten);
  const grund = ausschluss(e, k, z, { soll, ist: g.gezahlt + k.istZusatz, bezahlt });
  if (grund) return grund;
  const ergebnis = kurzarbeitergeld(e.jahr, k, { soll, gezahlt: g.gezahlt, mehrarbeit: mehrarbeitIn(g.posten) });
  if (!ergebnis) return `Die Werte für ${e.jahr} fehlen, um das Kurzarbeitergeld zu rechnen.`;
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
      ...(bezahlt > 0 && k.soll === undefined && bezahlt + k.ausfall + k.krank < k.sollStunden
        ? [
            `Bezahlte und ausgefallene Stunden sind zusammen ${formatHundredths(bezahlt + k.ausfall + k.krank)} von ${formatHundredths(k.sollStunden)}. Fehlen Stunden, etwa an kranken Tagen, ist das Kurzarbeitergeld falsch.`,
          ]
        : []),
      ...(KUG_TABELLE_GEPRUEFT.includes(e.jahr) ? [] : [HINWEISE.tabelle]),
      ...(ergebnis.krankengeld > 0 ? [HINWEISE.krankengeld] : []),
    ],
  };
}

import { type Lohnposten, VERRECHNUNG } from "../lohnarten.ts";
import { type Cents, formatEuro } from "../money.ts";
import { type SvBeitraege, sozialversicherungJahr } from "../sozialversicherung/index.ts";
import { monatsname } from "./kalender.ts";
import type { Bestandteil, LohnStammdaten } from "./typen.ts";
import { versicherungHinweise } from "../openbuch/lohn-versicherung.ts";
import { vorlaeufigText } from "./werte-stand.ts";
import type { Abrechnungszeitraum } from "./zeitraum.ts";

/* Hinweise zu einer Abrechnung, die die Rechnung nicht verhindern */

const datumText = (iso: string) => iso.split("-").reverse().join(".");

const GEGENPRUEFEN =
  "Gegenprüfen: Abrechnungen mit Sozialversicherung sind noch nicht gegen ein systemgeprüftes Lohnprogramm gerechnet. Vergleiche die Beträge, bevor du festschreibst.";

/** Letzter Abrechnungszeitraum des Jahres: Dezember oder der Monat des Austritts */
const letzterMonatIm = (jahr: number, austritt: string | null) => monatsname(jahr, austritt?.startsWith(`${jahr}-`) ? Number(austritt.slice(5, 7)) : 12);

/** Hinweise aus der Rechnung selbst: Gegenprüfen, vorläufige Werte, Minijob über der Grenze */
export function hinweise(s: LohnStammdaten, sv: SvBeitraege, einmal: Cents): string[] {
  const vorlaeufig = vorlaeufigText(sv.werte);
  const { ueberschreitung } = sv;
  return [
    ...(s.art === "beschaeftigt" ? [GEGENPRUEFEN] : []),
    ...(s.mehrfach && s.mehrfach.andere.length > 0
      ? [`${s.mehrfach.text}${s.art === "beschaeftigt" ? " Meldet die Krankenkasse andere Anteile, gelten ihre." : ""}`]
      : []),
    ...(s.art === "beschaeftigt" && s.steuerklasse === 6 && !s.mehrfach
      ? [
          "Steuerklasse VI: Mit einer zweiten versicherungspflichtigen Beschäftigung zählen die Entgelte zusammen (§ 22 Abs. 2 SGB IV). Liegen sie über einer Beitragsbemessungsgrenze oder im Übergangsbereich, meldet die Krankenkasse die Anteile; OpenBuch rechnet nur die eigene.",
        ]
      : []),
    ...versicherungHinweise(s, { an: sv.rv.an - (sv.einmalig?.rv ?? 0), ag: sv.rv.ag }),
    ...(vorlaeufig ? [vorlaeufig] : []),
    ...(sv.einmalig?.vorjahr
      ? [
          `Die Einmalzahlung zählt in der Sozialversicherung zum ${letzterMonatIm(sv.einmalig.vorjahr, s.austritt)} (Märzklausel, § 23a Abs. 4 SGB IV), mit dessen Sätzen und Grenzen. Melde sie gesondert mit Grund 54.`,
        ]
      : []),
    ...(s.art === "beschaeftigt" &&
    s.versicherung?.kv !== "frei" &&
    sv.einmalig &&
    sv.bemessung.arbeitnehmer === null &&
    (sv.einmalig.kvPv < einmal || sv.einmalig.rvAv < einmal)
      ? [
          `Die Einmalzahlung liegt teilweise über den anteiligen Jahresgrenzen (§ 23a Abs. 3 SGB IV): beitragspflichtig sind ${formatEuro(sv.einmalig.kvPv)} in der Kranken- und Pflegeversicherung, ${formatEuro(sv.einmalig.rvAv)} in der Renten- und Arbeitslosenversicherung.`,
        ]
      : []),
    ...(ueberschreitung
      ? [
          `Unvorhersehbar über der Geringfügigkeitsgrenze (${ueberschreitung.grund}), ${ueberschreitung.bisher + 1}. von höchstens zwei Monaten im Zeitjahr (§ 8 Abs. 1b SGB IV).`,
        ]
      : []),
  ];
}

/** Welche Tage Lohn und Sozialversicherungstage haben, wenn er für einen Teil des Monats wegfällt */
export const fehlzeitHinweis = (z: Abrechnungszeitraum): string[] =>
  z.lohnzeiten.length === 0 || (z.lohnzeiten[0]!.von === z.von && z.lohnzeiten[0]!.bis === z.bis)
    ? []
    : [
        `Lohn gibt es in diesem Monat nur für ${z.lohnzeiten.map(({ von, bis }) => `${datumText(von)} bis ${datumText(bis)}`).join(" und ")}: ${z.svTage} Sozialversicherungstage (§ 7 Abs. 3 SGB IV).`,
        "Ab fünf Arbeitstagen ohne Lohn hintereinander steht der Großbuchstabe U im Lohnkonto und in der Lohnsteuerbescheinigung (§ 41 Abs. 1 Satz 5 EStG).",
      ];

/** Ein Minijob, der nur in diesem Monat über der Grenze liegt */
export function schwankungHinweis(jahr: number, entgelt: Cents, sv: SvBeitraege, prognose: { prognose: Cents; monate: number } | null): string[] {
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  if (!prognose || grenze === undefined || sv.personengruppe !== "minijob" || sv.ueberschreitung || entgelt <= grenze) return [];
  return [
    `Dieser Monat liegt über ${formatEuro(grenze)}. Der Minijob bleibt es, solange das Jahr höchstens ${formatEuro(prognose.monate * grenze)} bringt; voraussichtlich sind es ${formatEuro(prognose.prognose)}. Das gilt nicht, wenn nur wenige Monate weit darüber liegen und die übrigen dafür gekürzt sind (Geringfügigkeits-Richtlinien 2.2.1.2).`,
  ];
}

/** Zu pauschal Besteuertem im Minijob, wo sonst niemand nach der Religion fragt, und zu Abzügen über dem Lohn */
export const postenHinweise = (posten: readonly Lohnposten[], s: LohnStammdaten, verrechnung: readonly Bestandteil[], vereinfacht = false): string[] => [
  ...(s.art === "minijob" && s.konfession === null && !vereinfacht && posten.some((p) => p.steuer === "pauschal25" || p.steuer === "pauschal15")
    ? [
        "Die pauschale Lohnsteuer auf Zuschüsse kommt neben der Pauschsteuer in die Lohnsteuer-Anmeldung. Kirchensteuer ist nicht dabei, weil bei der Person keine Religion eingetragen ist; das brauchst du schriftlich von ihr.",
      ]
    : []),
  ...(s.art === "minijob" && s.minijob.pauschsteuer && posten.some((p) => p.steuer === "abfindung")
    ? [
        `Eine Abfindung im Minijob deckt die Pauschsteuer nicht ab (R 40a.2 LStR). Sie ist hier mit Steuerklasse ${s.steuerklasse} versteuert, kommt in die Lohnsteuer-Anmeldung und braucht eine Lohnsteuerbescheinigung. Ruf dafür die ELStAM ab; hat die Person einen anderen Hauptarbeitgeber, gilt Klasse VI.`,
      ]
    : []),
  ...(verrechnung.some((v) => v.lohnart === VERRECHNUNG.ueberzahlung)
    ? ["Der Lohn reicht nicht für die Abzüge. Der Rest wird mit dem nächsten Lohn verrechnet, bei einer Überzahlung nur bis zur Pfändungsgrenze (§ 394 BGB)."]
    : []),
];

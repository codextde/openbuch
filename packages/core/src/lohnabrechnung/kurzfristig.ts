import { type Cents, formatEuro } from "../money.ts";
import { addDays } from "../holidays.ts";
import { arbeitstageImZeitraum, monatsgrenzen } from "./kalender.ts";

/*
 * Kurzfristige Beschäftigung (§ 8 Abs. 1 Nr. 2 SGB IV): von vornherein auf drei Monate oder 70 Arbeitstage im Kalenderjahr
 * begrenzt, in landwirtschaftlichen Betrieben seit 2026 auf 15 Wochen oder 90 Arbeitstage, über alle Arbeitgeber zusammen.
 * Gerechnet nach den Geringfügigkeits-Richtlinien 2026, B 2.3. Die pauschale Lohnsteuer von 25 % (§ 40a Abs. 1 und 4 EStG) hat
 * eigene Grenzen: 18 zusammenhängende Arbeitstage, 150 € je Arbeitstag und 19 € je Stunde im Durchschnitt.
 */

export interface Kurzfristig {
  /** Ob die Person die Beschäftigung berufsmäßig ausübt; nur über der Geringfügigkeitsgrenze zu klären */
  berufsmaessig: "" | "nein" | "ja";
  /** Landwirtschaftlicher Betrieb nach § 8 Abs. 1 Nr. 2 Halbsatz 2 SGB IV */
  landwirtschaft: boolean;
  /** Zu einem unvorhersehbaren Zeitpunkt sofort erforderlich: Die Grenze von 150 € je Arbeitstag gilt nicht (§ 40a Abs. 1 Nr. 2 EStG) */
  sofort: boolean;
}

export interface KurzfristigeZeit {
  von: string;
  bis: string;
  /** null ohne Angabe; dann zählen nur die Kalendertage */
  arbeitstage: number | null;
}

/** Ein schon abgerechneter anderer Monat der Beschäftigung; eingetragene Stunden in Hundertsteln */
export interface KurzfristigMonat {
  jahr: number;
  monat: number;
  lohn: Cents;
  stunden: number;
  ueberstunden: number;
}

/** Zeitgrenzen bei mehreren Beschäftigungen; 90 Kalendertage stehen für drei Monate, 105 für 15 Wochen */
export const KURZFRISTIG_GRENZEN = {
  allgemein: { tage: 90, arbeitstage: 70, text: "drei Monate oder 70 Arbeitstage" },
  landwirtschaft: { tage: 105, arbeitstage: 90, text: "15 Wochen oder 90 Arbeitstage" },
} as const;

/** Grenzen der Pauschalierung mit 25 % (§ 40a Abs. 1 Satz 2 und Abs. 4 Nr. 1 EStG), seit 2023 */
export const PAUSCHAL25_GRENZEN: { arbeitstage: number; jeTag: Cents; jeStunde: Cents } = { arbeitstage: 18, jeTag: 150_00, jeStunde: 19_00 };

const tageBis = (von: string, bis: string) => arbeitstageImZeitraum(von, bis, [1, 1, 1, 1, 1, 1, 1]);

/** Letzter Tag, wenn ein Zeitraum am `von` beginnt und n Zeitmonate dauert (§ 188 Abs. 2 und 3 BGB) */
export function zeitmonatsende(von: string, n: number): string {
  const [jahr, monat, tag] = von.split("-").map(Number) as [number, number, number];
  const ziel = monatsgrenzen(jahr + Math.floor((monat - 1 + n) / 12), ((monat - 1 + n) % 12) + 1);
  const amTag = `${ziel.erster.slice(0, 8)}${String(tag).padStart(2, "0")}`;
  return amTag > ziel.letzter ? ziel.letzter : addDays(amTag, -1);
}

/**
 * Kalendertage für die Zusammenrechnung: volle Kalendermonate zu 30, Teilmonate mit den tatsächlichen Tagen; ohne vollen
 * Kalendermonat zählt ein Zeitmonat mit 30 (Geringfügigkeits-Richtlinien, B 2.3.2)
 */
export function kurzfristigeTage(von: string, bis: string): number {
  const ersterVoll = von.endsWith("-01") ? von : addDays(monatsgrenzen(Number(von.slice(0, 4)), Number(von.slice(5, 7))).letzter, 1);
  const volle = (ab: string, n = 0): { n: number; danach: string } => {
    const { letzter } = monatsgrenzen(Number(ab.slice(0, 4)), Number(ab.slice(5, 7)));
    return letzter <= bis ? volle(addDays(letzter, 1), n + 1) : { n, danach: ab };
  };
  const { n, danach } = volle(ersterVoll);
  if (n > 0) return tageBis(von, addDays(ersterVoll, -1)) + 30 * n + tageBis(danach, bis);
  const zeitmonat = zeitmonatsende(von, 1);
  return zeitmonat <= bis ? 30 + tageBis(addDays(zeitmonat, 1), bis) : tageBis(von, bis);
}

export interface KurzfristigPruefung {
  ok: boolean;
  /** Mit den früheren Beschäftigungen des Kalenderjahres, in dem diese beginnt */
  tage: number;
  arbeitstage: number | null;
  grenze: (typeof KURZFRISTIG_GRENZEN)[keyof typeof KURZFRISTIG_GRENZEN];
}

/** Ob eine Beschäftigung mit den früheren des Jahres in den Zeitgrenzen bleibt; über den Jahreswechsel zählt der Teil bis Dezember */
export function kurzfristigPruefung(e: {
  von: string;
  bis: string;
  arbeitszeit: readonly number[];
  vorher: readonly KurzfristigeZeit[];
  landwirtschaft: boolean;
}): KurzfristigPruefung {
  const grenze = e.landwirtschaft && e.von >= "2026-01-01" ? KURZFRISTIG_GRENZEN.landwirtschaft : KURZFRISTIG_GRENZEN.allgemein;
  const mitArbeitszeit = e.arbeitszeit.some((n) => n > 0);
  const jahresende = `${e.von.slice(0, 4)}-12-31`;
  const imJahr = e.bis < jahresende ? e.bis : jahresende;
  const vorher = e.vorher
    .filter((v) => v.von <= imJahr && v.bis >= `${e.von.slice(0, 4)}-01-01`)
    .map((v) => ({ ...v, von: v.von.slice(0, 4) < e.von.slice(0, 4) ? `${e.von.slice(0, 4)}-01-01` : v.von }));
  const eigene = { tage: kurzfristigeTage(e.von, e.bis), arbeitstage: mitArbeitszeit ? arbeitstageImZeitraum(e.von, e.bis, e.arbeitszeit) : null };
  const laengstens = grenze === KURZFRISTIG_GRENZEN.landwirtschaft ? addDays(e.von, 104) : zeitmonatsende(e.von, 3);
  const passt = (tage: number, arbeitstage: number | null) => tage <= grenze.tage || (arbeitstage !== null && arbeitstage <= grenze.arbeitstage);
  // Für sich betrachtet darf sie auch über den Jahreswechsel nicht länger dauern
  const allein = e.bis <= laengstens || passt(eigene.tage, eigene.arbeitstage);
  if (vorher.length === 0) return { ok: allein, ...eigene, grenze };
  const tage = vorher.reduce((s, v) => s + kurzfristigeTage(v.von, v.bis), kurzfristigeTage(e.von, imJahr));
  const arbeitstage =
    mitArbeitszeit && vorher.every((v) => v.arbeitstage !== null)
      ? vorher.reduce((s, v) => s + v.arbeitstage!, arbeitstageImZeitraum(e.von, imJahr, e.arbeitszeit))
      : null;
  return { ok: allein && passt(tage, arbeitstage), tage, arbeitstage, grenze };
}

/** Lohn im Durchschnitt der Kalendermonate, in die die Beschäftigung fällt; danach richtet sich, ob Berufsmäßigkeit zählt (B 2.3.3) */
export function monatsdurchschnitt(gehalt: Cents, von: string, bis: string): Cents {
  const monate = (Number(bis.slice(0, 4)) - Number(von.slice(0, 4))) * 12 + Number(bis.slice(5, 7)) - Number(von.slice(5, 7)) + 1;
  const summe = Array.from({ length: monate }, (_, i) => {
    const jahr = Number(von.slice(0, 4)) + Math.floor((Number(von.slice(5, 7)) - 1 + i) / 12);
    const { erster, letzter } = monatsgrenzen(jahr, ((Number(von.slice(5, 7)) - 1 + i) % 12) + 1);
    const [ab, zu] = [von > erster ? von : erster, bis < letzter ? bis : letzter];
    return (gehalt * tageBis(ab, zu)) / tageBis(erster, letzter);
  }).reduce((s, n) => s + n, 0);
  return Math.round(summe / monate);
}

export interface KurzfristigEingabe {
  kurzfristig: Kurzfristig;
  eintritt: string;
  austritt: string | null;
  /** Üblicher Lohn eines ganzen Monats */
  gehalt: Cents;
  arbeitszeit: readonly number[];
  vorher: readonly KurzfristigeZeit[];
  /** Geringfügigkeitsgrenze des Jahres */
  grenze: Cents;
}

const ALTERNATIVE = "Lege sie als Minijob oder als versicherungspflichtig beschäftigt an.";

/** Warum eine Beschäftigung nicht kurzfristig ist; null, wenn sie es ist */
export function kurzfristigFehler(e: KurzfristigEingabe): string | null {
  if (!e.austritt) return "Eine kurzfristige Beschäftigung ist von vornherein befristet. Trag das vereinbarte Ende als Austritt ein.";
  const p = kurzfristigPruefung({ ...e, von: e.eintritt, bis: e.austritt, landwirtschaft: e.kurzfristig.landwirtschaft });
  if (!p.ok) {
    const zahlen = `${p.tage} Kalendertage${p.arbeitstage === null ? "" : ` und ${p.arbeitstage} Arbeitstage`}`;
    const ohneTage =
      p.arbeitstage === null
        ? " Mit der Arbeitszeit je Wochentag und den Arbeitstagen der früheren Beschäftigungen lässt sich auch die andere Grenze prüfen."
        : "";
    return `Kurzfristig sind höchstens ${p.grenze.text} im Kalenderjahr, über alle Arbeitgeber zusammen; hier sind es ${zahlen} (§ 8 Abs. 1 Nr. 2 SGB IV).${ohneTage} ${ALTERNATIVE}`;
  }
  const durchschnitt = monatsdurchschnitt(e.gehalt, e.eintritt, e.austritt);
  if (durchschnitt <= e.grenze || e.kurzfristig.berufsmaessig === "nein") return null;
  return e.kurzfristig.berufsmaessig === "ja"
    ? `Berufsmäßig ausgeübt und mit ${formatEuro(durchschnitt)} im Monat über ${formatEuro(e.grenze)} ist die Beschäftigung versicherungspflichtig (§ 8 Abs. 1 Nr. 2 SGB IV). Wähle „Sozialversicherungspflichtig beschäftigt“.`
    : `Über ${formatEuro(e.grenze)} im Monat ist zu klären, ob die Person berufsmäßig arbeitet, etwa weil sie arbeitslos gemeldet ist. Beantworte die Frage in den Stammdaten.`;
}

/** Warum die Pauschalierung mit 25 % nicht erlaubt ist; null, wenn sie es ist. `stunden` in Hundertsteln */
export function pauschal25Fehler(e: {
  kurzfristig: Kurzfristig;
  eintritt: string;
  austritt: string | null;
  arbeitszeit: readonly number[];
  /** Lohn, Arbeitstage und Stunden der ganzen Beschäftigung: Die Grenzen gelten im Durchschnitt „während der Beschäftigungsdauer“ */
  lohn: Cents;
  arbeitstage: number;
  stunden: number;
}): string | null {
  const { arbeitstage, jeTag, jeStunde } = PAUSCHAL25_GRENZEN;
  if (!e.austritt || !e.arbeitszeit.some((n) => n > 0)) {
    return "Für die Pauschalierung mit 25 % fehlen das Ende der Beschäftigung und die Arbeitszeit je Wochentag.";
  }
  const dauer = arbeitstageImZeitraum(e.eintritt, e.austritt, e.arbeitszeit);
  const rat = "Rechne nach den Steuermerkmalen (ELStAM) ab.";
  if (dauer > arbeitstage) {
    return `Mit 25 % pauschal geht nur eine Beschäftigung bis ${arbeitstage} zusammenhängende Arbeitstage, hier sind es ${dauer} (§ 40a Abs. 1 EStG). ${rat}`;
  }
  if (e.arbeitstage > 0 && !e.kurzfristig.sofort && e.lohn > e.arbeitstage * jeTag) {
    return `Mit 25 % pauschal geht nur ein Lohn bis ${formatEuro(jeTag)} im Durchschnitt je Arbeitstag, hier sind es ${formatEuro(Math.round(e.lohn / e.arbeitstage))} (§ 40a Abs. 1 EStG). ${rat}`;
  }
  if (e.stunden > 0 && e.lohn * 100 > e.stunden * jeStunde) {
    return `Mit 25 % pauschal geht nur ein Lohn bis ${formatEuro(jeStunde)} im Durchschnitt je Stunde, hier sind es ${formatEuro(Math.round((e.lohn * 100) / e.stunden))} (§ 40a Abs. 4 EStG). ${rat}`;
  }
  return null;
}

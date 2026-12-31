import { lohnkirchensteuer, lohnsteuer } from "../lohnsteuer/index.ts";
import { type Cents, formatEuro } from "../money.ts";
import { aktivrenteAus } from "../openbuch/lohn-aktivrente.ts";
import type { Bundesland } from "../steuernummer.ts";
import { freigestellt, nachAbkommen } from "./ausland.ts";
import { istKurzarbeit } from "./kurzarbeit.ts";
import { lohnsteuerEingabe, pva } from "./steuereingabe.ts";
import type { Bestandteil, LohnStammdaten, Steuern } from "./typen.ts";

/*
 * Lohnsteuer-Jahresausgleich durch den Arbeitgeber (§ 42b EStG, https://www.gesetze-im-internet.de/estg/__42b.html) mit der
 * Abrechnung für Dezember: Übersteigt die einbehaltene Steuer die des ganzen Jahres, bekommt der Arbeitnehmer den Unterschied.
 * Zu wenig einbehaltene Steuer fordert er nicht nach (Abs. 2 Satz 4). Die Gründe, aus denen der Arbeitgeber ihn nicht
 * durchführen darf (Abs. 1 Satz 3), nennt `jahresausgleich` alle auf einmal.
 */

/** Ab so vielen Arbeitnehmern am 31. Dezember ist der Arbeitgeber verpflichtet (§ 42b Abs. 1 Satz 2 EStG) */
export const AUSGLEICH_PFLICHT_AB = 10;

/** Ein abgerechneter Monat des Jahres */
export interface AusgleichMonat {
  monat: number;
  stammdaten: LohnStammdaten;
  steuerBrutto: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  bestandteile: readonly Bestandteil[];
  /** Steuerfreier Zuschuss zur privaten Kranken- und Pflegeversicherung */
  zuschuss: Cents;
}

export interface AusgleichEingabe {
  jahr: number;
  bundesland: Bundesland;
  geburtsdatum?: string | undefined;
  eintritt: string;
  austritt: string | null;
  monate: readonly AusgleichMonat[];
  /** Großbuchstaben U des Jahres (§ 41 Abs. 1 Satz 5 EStG) */
  unterbrechungen: number;
}

export type AusgleichErgebnis =
  | {
      ok: true;
      /** Jahresarbeitslohn ohne Abfindungen und Lohn für mehrere Jahre (§ 42b Abs. 2 Satz 2 EStG) */
      arbeitslohn: Cents;
      erhoben: Steuern;
      jahressteuer: Steuern;
      erstattung: Steuern;
    }
  | { ok: false; gruende: string[] };

/** Lohnarten nach § 34 Abs. 2 Nr. 2 und 4 EStG; sie bleiben ohne Antrag des Arbeitnehmers außer Ansatz */
const MEHRJAEHRIG = ["abfindung", "jubilaeum"];
const mehrjaehrig = (b: Bestandteil) => MEHRJAEHRIG.includes(b.lohnart ?? "");

const verschieden = <T>(monate: readonly AusgleichMonat[], f: (s: LohnStammdaten) => T) => new Set(monate.map((m) => f(m.stammdaten))).size > 1;
const einer = (monate: readonly AusgleichMonat[], f: (s: LohnStammdaten) => boolean) => monate.some((m) => f(m.stammdaten));
const nr = (stelle: string) => ` (§ 42b Abs. 1 Satz 3 Nr. ${stelle} EStG)`;

/** Warum der Arbeitgeber den Ausgleich nach dem, was in den Abrechnungen steht, nicht durchführen darf oder OpenBuch ihn nicht rechnet */
export function ausgleichAusschluss(e: AusgleichEingabe): string[] {
  const { jahr, monate } = e;
  const imJahr = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !monate.some((a) => a.monat === m));
  const klassen = new Set(monate.map((m) => m.stammdaten.steuerklasse));
  const pruefungen: [boolean, string][] = [
    [e.eintritt > `${jahr}-01-01` || (e.austritt !== null && e.austritt < `${jahr}-12-31`), "nicht das ganze Jahr beschäftigt (§ 42b Abs. 1 Satz 1 EStG)"],
    [einer(monate, (s) => s.art === "minijob"), "pauschal besteuerter Lohn als Minijob; er bleibt außer Ansatz (§ 40a Abs. 5 EStG)"],
    [klassen.has(5) || klassen.has(6), `Steuerklasse V oder VI im Jahr${nr("2")}`],
    [klassen.size > 1 && ([2, 3, 4] as const).some((k) => klassen.has(k)), `Steuerklasse II, III oder IV nur für einen Teil des Jahres${nr("3")}`],
    [
      einer(monate, (s) => Boolean(s.freibetrag || s.hinzurechnung || s.freibetragJahr || s.hinzurechnungJahr)),
      `Freibetrag oder Hinzurechnungsbetrag${nr("3a")}`,
    ],
    [einer(monate, (s) => s.faktor !== 1000), `Faktorverfahren${nr("3b")}`],
    [
      monate.some((m) => m.bestandteile.some((b) => b.lohnart === "mutterschaftszuschuss")),
      `Zuschuss zum Mutterschaftsgeld, er unterliegt dem Progressionsvorbehalt${nr("4")}`,
    ],
    [
      monate.some((m) => m.bestandteile.some((b) => istKurzarbeit(b.lohnart))),
      `Kurzarbeitergeld oder Krankengeld in seiner Höhe, es unterliegt dem Progressionsvorbehalt${nr("4")}`,
    ],
    [monate.some((m) => aktivrenteAus(m.bestandteile) > 0), `als Aktivrente steuerfreier Lohn (§ 3 Nr. 21 EStG)${nr("4")}`],
    // Der Wohnsitz spielt keine Rolle: Satz 1 verlangt nur ein Dienstverhältnis im ganzen Jahr
    [einer(monate, freigestellt), `von der Lohnsteuer freigestellter Lohn nach einem Doppelbesteuerungsabkommen oder dem Auslandstätigkeitserlass${nr("6")}`],
    [
      verschieden(monate, (s) => (["belgien", "schweiz"].includes(s.ausland?.art ?? "") ? s.ausland?.art : "")),
      "geminderte oder begrenzte Lohnsteuer nach dem Abkommen mit Belgien oder der Schweiz nur in einem Teil des Jahres, das rechnet OpenBuch nicht",
    ],
    [e.unterbrechungen > 0, `mindestens fünf Arbeitstage hintereinander ohne Lohn, Großbuchstabe U${nr("4a")}`],
    [
      verschieden(monate, (s) => s.art) ||
        verschieden(monate, (s) => s.kv.art) ||
        verschieden(monate, (s) => s.pflege.kinderlosenzuschlag) ||
        verschieden(monate, (s) => `${s.versicherung?.kv ?? "voll"} ${s.versicherung?.rv ?? "voll"} ${s.versicherung?.av ?? "voll"}`),
      `Beiträge für Renten-, Kranken- oder Pflegeversicherung oder der Zuschlag für Kinderlose nur in einem Teil des Jahres${nr("5")}`,
    ],
    [verschieden(monate, (s) => (s.kv.art === "gesetzlich" ? s.kv.zusatzbeitrag : 0)), `geänderter Zusatzbeitrag der Krankenkasse${nr("5")}`],
    [verschieden(monate, (s) => pva(s.pflege.kinderUnter25)), `unterschiedliche Abschläge in der Pflegeversicherung${nr("5a")}`],
    [
      verschieden(monate, (s) => (s.kv.art === "privat" ? s.kv.basisbeitrag : 0)) || new Set(monate.map((m) => m.zuschuss)).size > 1,
      "wechselnde Beiträge zur privaten Krankenversicherung, das rechnet OpenBuch nicht",
    ],
    [
      monate.some((m) => m.bestandteile.some(mehrjaehrig) && m.bestandteile.some((b) => b.steuerpflichtig && !b.laufend && !mehrjaehrig(b))),
      "eine Abfindung oder Jubiläumszuwendung im selben Monat wie eine andere Einmalzahlung, das rechnet OpenBuch nicht",
    ],
    [
      imJahr.length > 0 && e.eintritt <= `${jahr}-01-01`,
      `für ${imJahr.length === 1 ? "einen Monat" : `${imJahr.length} Monate`} fehlt eine festgeschriebene Abrechnung in OpenBuch`,
    ],
  ];
  return pruefungen.filter(([gilt]) => gilt).map(([, text]) => text);
}

const NULL_STEUERN: Steuern = { lohnsteuer: 0, soli: 0, kirchensteuer: 0 };
const plus = (a: Steuern, b: Steuern, faktor: 1 | -1 = 1): Steuern => ({
  lohnsteuer: a.lohnsteuer + faktor * b.lohnsteuer,
  soli: a.soli + faktor * b.soli,
  kirchensteuer: a.kirchensteuer + faktor * b.kirchensteuer,
});
export const steuernGesamt = (s: Steuern): Cents => s.lohnsteuer + s.soli + s.kirchensteuer;

/** Lohn und Steuer eines Monats ohne Abfindung und Jubiläumszuwendung; deren Steuer steht am ersten einmaligen Bestandteil */
function ohneMehrjaehriges(m: AusgleichMonat): { arbeitslohn: Cents; steuern: Steuern } {
  const betrag = m.bestandteile.filter(mehrjaehrig).reduce((s, b) => s + b.betrag, 0);
  const steuern = betrag > 0 ? m.bestandteile.reduce((s, b) => plus(s, b.steuern ?? NULL_STEUERN), NULL_STEUERN) : NULL_STEUERN;
  return { arbeitslohn: m.steuerBrutto - betrag, steuern: plus(m, steuern, -1) };
}

/** Erstattung für das Jahr mit den Merkmalen des letzten Monats (§ 42b Abs. 2 Satz 3 EStG), oder alle Gründe, warum es keine gibt */
export function jahresausgleich(e: AusgleichEingabe): AusgleichErgebnis {
  const gruende = ausgleichAusschluss(e);
  if (gruende.length > 0) return { ok: false, gruende };
  const monate = e.monate.toSorted((a, b) => a.monat - b.monat);
  const letzter = monate.at(-1)!;
  // Wer im Jahr ein- oder austritt, schuldet die Kirchensteuer des Jahres für die Monate der Mitgliedschaft (Kirchensteuergesetze der Länder)
  const mitglied = monate.filter((m) => m.stammdaten.konfession);
  // Ohne Konfession im letzten Monat gäbe der Programmablaufplan keine Bemessungsgrundlage aus
  const stammdaten = { ...letzter.stammdaten, konfession: mitglied.at(-1)?.stammdaten.konfession ?? null };
  const { arbeitslohn, erhoben } = monate
    .map(ohneMehrjaehriges)
    .reduce((s, m) => ({ arbeitslohn: s.arbeitslohn + m.arbeitslohn, erhoben: plus(s.erhoben, m.steuern) }), { arbeitslohn: 0, erhoben: NULL_STEUERN });
  const lst = lohnsteuer(e.jahr, { ...lohnsteuerEingabe({ ...e, stammdaten }, arbeitslohn, letzter.zuschuss), LZZ: 1 });
  if (!lst.ok) return { ok: false, gruende: [lst.meldung] };
  const jahressteuer = nachAbkommen(stammdaten, arbeitslohn, {
    lohnsteuer: lst.LSTLZZ,
    soli: lst.SOLZLZZ,
    kirchensteuer: Math.floor((lohnkirchensteuer(lst.BK, e.bundesland) * mitglied.length) / monate.length),
  });
  const zuViel = plus(erhoben, jahressteuer, -1);
  const erstattung: Steuern = { lohnsteuer: Math.max(zuViel.lohnsteuer, 0), soli: Math.max(zuViel.soli, 0), kirchensteuer: Math.max(zuViel.kirchensteuer, 0) };
  return { ok: true, arbeitslohn, erhoben, jahressteuer, erstattung };
}

/** Lohnart der Erstattung in der Abrechnung */
export const JAHRESAUSGLEICH = "jahresausgleich";

/** Zeile nach dem Netto; die Steuern der Abrechnung selbst bleiben, damit das Lohnkonto die Erstattung getrennt zeigt (§ 42b Abs. 4 Satz 1 EStG) */
export function ausgleichZeile(jahr: number, r: Extract<AusgleichErgebnis, { ok: true }>): { posten: Bestandteil[]; betrag: Cents; hinweise: string[] } {
  const betrag = steuernGesamt(r.erstattung);
  if (betrag === 0) return { posten: [], betrag, hinweise: [`Der Lohnsteuer-Jahresausgleich ${jahr} ergibt keine Erstattung.`] };
  const { lohnsteuer: lst, soli, kirchensteuer: kist } = r.erstattung;
  return {
    betrag,
    posten: [
      {
        bezeichnung: `Lohnsteuer-Jahresausgleich ${jahr}`,
        betrag,
        laufend: true,
        steuerpflichtig: false,
        pauschalBesteuert: false,
        svPflichtig: false,
        gesamtbrutto: false,
        lohnart: JAHRESAUSGLEICH,
        wirkung: "netto",
        erstattung: r.erstattung,
      },
    ],
    hinweise: [
      `Lohnsteuer-Jahresausgleich ${jahr} (§ 42b EStG): Lohnsteuer ${formatEuro(lst)}${soli > 0 ? `, Solidaritätszuschlag ${formatEuro(soli)}` : ""}${kist > 0 ? `, Kirchensteuer ${formatEuro(kist)}` : ""} zurück.`,
    ],
  };
}

/** Im Ausgleich erstattete Steuern einer Abrechnung */
export const erstatteteSteuern = (bestandteile: readonly Bestandteil[]): Steuern =>
  bestandteile.reduce((s, b) => (b.erstattung ? plus(s, b.erstattung) : s), NULL_STEUERN);

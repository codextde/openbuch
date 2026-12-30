import { lastBaseRateChange } from "../base-rate.ts";
import { type CustomerType, DEFAULT_INTEREST_MARKUP, type DunningAmounts, dunningAmounts, daysOverdue, lateInterest } from "../dunning.ts";
import { addDays } from "../holidays.ts";
import type { BasisPoints } from "../money.ts";
import { datumDeutsch } from "../period.ts";

/*
 * Verzugszinsen über mehrere Halbjahre: Der Basiszinssatz ändert sich zum 1. Januar und 1. Juli (§ 247 Abs. 1 Satz 2 BGB), jeder
 * Verzugstag zählt mit dem Satz seines Halbjahrs (§ 288 Abs. 1 Satz 2, Abs. 2 BGB).
 */

/** Bekanntgaben der Deutschen Bundesbank im Bundesanzeiger, in Basispunkten je Halbjahr (JJJJ-01, JJJJ-07) */
const BEKANNT: Readonly<Record<string, BasisPoints>> = {
  ...{ "2012-01": 12, "2012-07": 12, "2013-01": -13, "2013-07": -38, "2014-01": -63, "2014-07": -73, "2015-01": -83, "2015-07": -83 },
  ...{ "2016-01": -83, "2016-07": -88, "2017-01": -88, "2017-07": -88, "2018-01": -88, "2018-07": -88, "2019-01": -88, "2019-07": -88 },
  ...{ "2020-01": -88, "2020-07": -88, "2021-01": -88, "2021-07": -88, "2022-01": -88, "2022-07": -88, "2023-01": 162, "2023-07": 312 },
  ...{ "2024-01": 362, "2024-07": 337, "2025-01": 227, "2025-07": 127, "2026-01": 127, "2026-07": 152, "2027-01": 202 },
};

export interface Basiszinsstand {
  /** Satz aus den Firmendaten; null = keine Verzugszinsen */
  baseRate: BasisPoints | null;
  /** Halbjahr, für das der Abruf ihn bestätigt hat */
  baseRateSince?: string | null | undefined;
  /** Bestätigte oder von Hand eingetragene Sätze früherer Halbjahre */
  baseRates?: Readonly<Record<string, BasisPoints>> | undefined;
}

/** Merkt sich den Satz eines Halbjahrs und den bisher bestätigten: Zinsen für die Zeit davor brauchen ihn später noch */
export const mitGemerktemSatz = ({ baseRate, baseRateSince, baseRates }: Basiszinsstand, halbjahr: string, satz: BasisPoints): Record<string, BasisPoints> => ({
  ...baseRates,
  ...(baseRateSince && baseRate !== null ? { [baseRateSince]: baseRate } : {}),
  [halbjahr]: satz,
});

/** Verzugszinssatz ab einem Tag */
export interface Zinssatz {
  ab: string;
  satz: BasisPoints;
}

const naechstesHalbjahr = (halbjahr: string) => (halbjahr.endsWith("01") ? `${halbjahr.slice(0, 4)}-07` : `${Number(halbjahr.slice(0, 4)) + 1}-01`);

/** Alle Halbjahre vom ersten Verzugstag bis heute */
const halbjahre = (von: string, heute: string): string[] => (von > heute ? [] : [von, ...halbjahre(naechstesHalbjahr(von), heute)]);

/** Ob der eingetragene Satz für das laufende Halbjahr gilt: vom Abruf bestätigt, seitdem eingetragen oder gleich dem bekannt gegebenen */
export function basiszinsAktuell({ baseRate, baseRateSince, baseRates }: Basiszinsstand, today: string): boolean {
  const jetzt = lastBaseRateChange(today);
  return baseRate !== null && (baseRateSince === jetzt || baseRates?.[jetzt] === baseRate || BEKANNT[jetzt] === baseRate);
}

/** Zinssätze vom Tag nach `seit` bis heute, gleiche zusammengefasst; `fehlt` nennt, warum OpenBuch sie nicht kennt */
export function verzugszinssaetze(stand: Basiszinsstand, kunde: CustomerType, seit: string, today: string): { saetze: Zinssatz[]; fehlt: string | null } {
  if (stand.baseRate === null) return { saetze: [], fehlt: "Für Verzugszinsen fehlt der Basiszinssatz in den Firmendaten unter Mahnwesen." };
  const jetzt = lastBaseRateChange(today);
  if (!basiszinsAktuell(stand, today)) {
    return {
      saetze: [],
      fehlt: `Der Basiszinssatz in den Firmendaten ist für die Zeit ab ${datumDeutsch(`${jetzt}-01`)} nicht bestätigt. Ruf ihn dort unter Mahnwesen ab oder schalte den automatischen Abruf ein.`,
    };
  }
  const zeitraum = halbjahre(lastBaseRateChange(addDays(seit, 1)), jetzt);
  const satzIn = (halbjahr: string) => (halbjahr === jetzt ? stand.baseRate! : (BEKANNT[halbjahr] ?? stand.baseRates?.[halbjahr]));
  const luecke = zeitraum.find((halbjahr) => satzIn(halbjahr) === undefined);
  if (luecke) {
    return { saetze: [], fehlt: `Für die Verzugszinsen fehlt der Basiszinssatz ab ${datumDeutsch(`${luecke}-01`)}. Erstelle die Mahnung von Hand.` };
  }
  const saetze = zeitraum.map((halbjahr) => ({ ab: `${halbjahr}-01`, satz: satzIn(halbjahr)! + DEFAULT_INTEREST_MARKUP[kunde] }));
  return { saetze: saetze.filter((s, i) => s.satz !== saetze[i - 1]?.satz), fehlt: null };
}

/** Zinsen eines Abschnitts mit gleichem Satz */
export interface Zinsabschnitt {
  von: string;
  bis: string;
  satz: BasisPoints;
  betrag: number;
}

type Eingabe = Omit<Parameters<typeof dunningAmounts>[0], "interestRate">;

/** Beträge der Mahnung mit den Zinsen je Satz; `zinsabschnitte` nur, wenn mehrere gelten. `interestRate` ist dann der letzte */
export function mahnbetraegeMitSaetzen(eingabe: Eingabe, saetze: readonly Zinssatz[]): DunningAmounts & { zinsabschnitte?: Zinsabschnitt[] } {
  const betraege = dunningAmounts({ ...eingabe, interestRate: saetze.at(-1)?.satz ?? null });
  if (saetze.length < 2) return betraege;
  const posten = eingabe.raten?.map(({ vereinbart, open }) => ({ seit: vereinbart, open })) ?? [{ seit: eingabe.dueDate, open: eingabe.open }];
  const spaeter = (a: string, b: string) => (a > b ? a : b);
  const beginn = addDays(posten[0]?.seit ?? eingabe.dueDate, 1);
  const zinsabschnitte = saetze.map(({ ab, satz }, i) => {
    const naechster = saetze[i + 1];
    const bis = naechster ? addDays(naechster.ab, -1) : eingabe.date;
    const davor = addDays(ab, -1);
    const betrag = posten.reduce((summe, p) => summe + lateInterest(p.open, satz, daysOverdue(spaeter(p.seit, davor), bis)), 0);
    return { von: spaeter(ab, beginn), bis, satz, betrag };
  });
  const interest = zinsabschnitte.reduce((summe, a) => summe + a.betrag, 0);
  return { ...betraege, interest, total: betraege.total - betraege.interest + interest, zinsabschnitte };
}

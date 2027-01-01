import { addDays, type Cents, wirtschaftsjahr, wirtschaftsjahrNummer, type Zeitraum } from "@haben/core";
import type { EntwicklungAnsicht } from "../../../lib/geschaeftsentwicklung.ts";
import type { AppPerson } from "../../app-geraete.ts";
import { siehtBereich } from "../../rechte/konto.ts";
import { geschaeftsentwicklung, offeneArbeit, openPositions } from "../auswertungen/index.ts";
import { countDocuments } from "../belege/index.ts";
import { invoiceSummary } from "../rechnungen/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { loadOverviewCards } from "../zugang/index.ts";

/* Kennzahlen der Startseite der App: die Zahlen der Übersicht, für einen Zeitraum zusammengezählt. Gerechnet wird in `auswertungen` */

export const ZEITRAEUME = ["monat", "vormonat", "quartal", "jahr", "vorjahr"] as const;
export type AppZeitraum = (typeof ZEITRAEUME)[number];
export const istZeitraum = (wert: string): wert is AppZeitraum => (ZEITRAEUME as readonly string[]).includes(wert);

/** Erster Tag des Monats, `verschoben` Monate davor oder danach */
function monatsanfang(datum: string, verschoben = 0): string {
  const [jahr, monat] = datum.split("-").map(Number) as [number, number];
  const index = jahr * 12 + monat - 1 + verschoben;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}

const monate = (erster: string, anzahl: number): string[] => Array.from({ length: anzahl }, (_, i) => monatsanfang(erster, i));

/** Kalendermonate eines Zeitraums, der kein Wirtschaftsjahr ist */
function kalendermonate(zeitraum: "monat" | "vormonat" | "quartal", heute: string): string[] {
  if (zeitraum === "monat") return monate(monatsanfang(heute), 1);
  if (zeitraum === "vormonat") return monate(monatsanfang(heute, -1), 1);
  return monate(monatsanfang(heute, -((Number(heute.slice(5, 7)) - 1) % 3)), 3);
}

interface Summen extends Zeitraum {
  einnahmen: Cents;
  ausgaben: Cents;
}

const summe = (werte: readonly Cents[]): Cents => werte.reduce((s, wert) => s + wert, 0);

/** Einnahmen und Ausgaben wie in der Karte „Geschäftsentwicklung“, in der Berechnung, die sich die Person dort gewählt hat */
async function entwicklung(ansicht: EntwicklungAnsicht, zeitraum: AppZeitraum, heute: string): Promise<Summen> {
  const einstellung = wirtschaftsjahrEinstellung(await loadCompany());
  const { beginnMonat, gruendung } = einstellung;
  const laufend = wirtschaftsjahrNummer(heute, beginnMonat);
  const gegruendet = !gruendung || gruendung <= heute;
  // Vor der Gründung gibt es kein Wirtschaftsjahr und nichts zu zählen
  const je = (versatz: 0 | 1) => (gegruendet && wirtschaftsjahr(laufend - versatz, einstellung) ? geschaeftsentwicklung(ansicht, versatz, heute) : null);

  if (zeitraum === "jahr" || zeitraum === "vorjahr") {
    const versatz = zeitraum === "jahr" ? 0 : 1;
    const jahr = laufend - versatz;
    const ganzes = wirtschaftsjahr(jahr, einstellung) ?? wirtschaftsjahr(jahr, { beginnMonat })!;
    const werte = await je(versatz);
    return { von: ganzes.von, bis: ganzes.bis, einnahmen: summe(werte?.einnahmen ?? []), ausgaben: summe(werte?.ausgaben ?? []) };
  }

  const tage = kalendermonate(zeitraum, heute);
  const versatzVon = (tag: string) => (wirtschaftsjahrNummer(tag, beginnMonat) === laufend ? 0 : 1);
  const [dieses, voriges] = await Promise.all(([0, 1] as const).map((versatz) => (tage.some((tag) => versatzVon(tag) === versatz) ? je(versatz) : null)));
  const zaehle = (was: "einnahmen" | "ausgaben") =>
    summe(tage.map((tag) => (versatzVon(tag) === 0 ? dieses : voriges)?.[was][Number(tag.slice(5, 7)) - 1] ?? 0));
  return { von: tage[0]!, bis: addDays(monatsanfang(tage.at(-1)!, 1), -1), einnahmen: zaehle("einnahmen"), ausgaben: zaehle("ausgaben") };
}

export async function kennzahlen(person: AppPerson, zeitraum: AppZeitraum, heute: string, jetzt = new Date()) {
  const ansicht = (await loadOverviewCards(person.id)).find(({ id }) => id === "geschaeftsentwicklung")?.ansicht ?? "bwa";
  const [{ von, bis, einnahmen, ausgaben }, offen, rechnungen, belegeZuPruefen] = await Promise.all([
    entwicklung(ansicht, zeitraum, heute),
    openPositions(heute),
    invoiceSummary(heute),
    siehtBereich(person, "belege") ? countDocuments({ status: "neu" }) : null,
  ]);
  const { ueberfaellig } = offeneArbeit(offen, [], 0);
  return {
    zeitraum,
    von,
    bis,
    einnahmen,
    ausgaben,
    ergebnis: einnahmen - ausgaben,
    offen: rechnungen.openTotal,
    ueberfaellig: ueberfaellig.summe,
    ueberfaelligAnzahl: ueberfaellig.anzahl,
    belegeZuPruefen,
    stand: jetzt.toISOString(),
  };
}

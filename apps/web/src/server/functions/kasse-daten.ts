import { istOss } from "@haben/core";
import {
  barBezahlbareBelege,
  cashBalance,
  kasseEroeffenbar,
  ladenbuch,
  latestCashCount,
  letzteTagesdifferenz,
  offeneErstattungen,
  offeneKartenzahlungen,
  offenesTrinkgeld,
  openItems,
  tagesUebersicht,
} from "../modules/bank/index.ts";
import { today } from "../today.ts";
import { zuordnungAuswahl } from "./bank-zuordnung.ts";

/** Ungeklärte Differenz der letzten Zählung, solange danach nichts mehr eingetragen ist: Sonst passte sie nicht mehr zum Bestand */
async function offeneDifferenz(letzteNummer: number | null) {
  const zaehlung = await latestCashCount();
  const tag = await letzteTagesdifferenz();
  if (tag && tag.letzteZeile === letzteNummer) return { datum: tag.date, differenz: tag.differenz };
  if (!zaehlung || zaehlung.counted === zaehlung.expected || zaehlung.lastCashNumber !== letzteNummer) return null;
  return {
    datum: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(zaehlung.countedAt)),
    differenz: zaehlung.counted - zaehlung.expected,
  };
}

/** Was die Seite „Kasse“ über das Kassenbuch hinaus braucht */
export async function kasseDaten(letzteNummer: number | null) {
  const posten = openItems();
  const [{ kategorien, ownAccounts }, belege, erstattungen, eroeffenbar, karten, differenz, trinkgeldOffen, ladenkasse] = await Promise.all([
    zuordnungAuswahl(null),
    barBezahlbareBelege(posten),
    offeneErstattungen(posten),
    kasseEroeffenbar(),
    offeneKartenzahlungen(),
    offeneDifferenz(letzteNummer),
    offenesTrinkgeld(undefined, today()),
    ladenbuch.ladenkasseInBetrieb(today()),
  ]);
  return {
    kategorien: kategorien.filter((k) => k.art === "ausgabe"),
    /** Die Steuer des Ziellands bietet das Formular erst mit dem One-Stop-Shop an */
    mitZielland: kategorien.some((k) => istOss(k.value)),
    ownAccounts,
    belege,
    erstattungen,
    eroeffenbar,
    karten,
    differenz,
    trinkgeldOffen,
    /** Name der Ladenkasse, die Bargeld von Kunden annimmt; null ohne eine */
    ladenkasse,
  };
}

export async function tagesformularDaten() {
  return { ...(await tagesUebersicht()), bestand: await cashBalance(undefined, today()) };
}

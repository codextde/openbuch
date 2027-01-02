import type { CashBooking } from "../../direktbuchung.ts";

/*
 * Geld, das ohne Verkauf in die Ladenkasse kommt oder sie verlässt. Auch das signiert die TSE (DSFinV-K 2.4, Anhang C).
 * `buch` ist die Art im Kassenbuch; ohne sie wandert das Geld nur zwischen Kassenbuch und Ladenkasse, die Firma hat danach
 * gleich viel Bargeld.
 */

interface BewegungAngabe {
  label: string;
  hinweis: string;
  gvTyp: "Privateinlage" | "Privatentnahme" | "Geldtransit";
  vorzeichen: 1 | -1;
  buch: CashBooking | null;
  nurInhaber?: true;
}

export const KASSEN_BEWEGUNGEN = {
  aus_kassenbuch: {
    label: "Wechselgeld aus dem Kassenbuch",
    hinweis: "Bargeld, das schon im Kassenbuch steht, kommt in die Kasse. Gebucht wird nichts.",
    gvTyp: "Geldtransit",
    vorzeichen: 1,
    buch: null,
  },
  ins_kassenbuch: {
    label: "Geld ins Kassenbuch",
    hinweis: "Bargeld aus der Kasse kommt in den Tresor oder die Geldkassette. Gebucht wird nichts, bar bezahlte Ausgaben trägst du im Kassenbuch ein.",
    gvTyp: "Geldtransit",
    vorzeichen: -1,
    buch: null,
  },
  von_bank: { label: "Geld von der Bank", hinweis: "Abgehobenes Bargeld kommt in die Kasse.", gvTyp: "Geldtransit", vorzeichen: 1, buch: "abhebung" },
  zur_bank: { label: "Geld zur Bank", hinweis: "Bargeld aus der Kasse wird eingezahlt.", gvTyp: "Geldtransit", vorzeichen: -1, buch: "einzahlung" },
  einlage: {
    label: "Privateinlage",
    hinweis: "Du legst eigenes Geld in die Kasse.",
    gvTyp: "Privateinlage",
    vorzeichen: 1,
    buch: "einlage",
    nurInhaber: true,
  },
  entnahme: {
    label: "Privatentnahme",
    hinweis: "Du nimmst Geld für dich aus der Kasse.",
    gvTyp: "Privatentnahme",
    vorzeichen: -1,
    buch: "entnahme",
    nurInhaber: true,
  },
} as const satisfies Record<string, BewegungAngabe>;

export type KassenBewegung = keyof typeof KASSEN_BEWEGUNGEN;
export const KASSEN_BEWEGUNG_KEYS = Object.keys(KASSEN_BEWEGUNGEN) as [KassenBewegung, ...KassenBewegung[]];

/** Am Fehler des Servers (`felder`): Der Verkauf ist zu Ende, der Bildschirm leert den Warenkorb und lässt die Meldung stehen */
export const VERKAUF_BEENDET = "verkauf-beendet";

/** Am Fehler des Servers: Mit dieser Kennung ist schon ein Beleg entstanden, aber mit anderem Inhalt. Was eben kam, steht nirgends */
export const SCHON_ERFASST = "schon-erfasst";

/** Privates Geld gibt es nur bei Einzelunternehmen; bei Gesellschaften gehört es einem Gesellschafter und ins Kassenbuch */
export const kassenBewegungen = (einzelunternehmen: boolean): KassenBewegung[] =>
  KASSEN_BEWEGUNG_KEYS.filter((art) => einzelunternehmen || !("nurInhaber" in KASSEN_BEWEGUNGEN[art]));

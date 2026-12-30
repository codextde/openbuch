/*
 * Zeitleiste am Kontakt, ohne Serverbezug: welche Einträge es gibt, wie der Filter sie zusammenfasst und wozu sich ein
 * Kommentar schreiben oder ein Tag vergeben lässt.
 */

/** Belege, zu denen es Kommentare und Aufgaben gibt */
export const BELEG_ARTEN = ["angebot", "auftragsbestaetigung", "lieferschein", "rechnung", "beleg"] as const;
export type BelegArt = (typeof BELEG_ARTEN)[number];

/** Alles, was Kommentare trägt */
export const KOMMENTAR_ARTEN = [...BELEG_ARTEN, "unterlage", "aufgabe"] as const;
export type KommentarArt = (typeof KOMMENTAR_ARTEN)[number];

export interface Bezug<A extends string = BelegArt> {
  art: A;
  id: string;
}

export const BELEG_PFAD: Record<BelegArt, string> = {
  angebot: "/angebote/",
  auftragsbestaetigung: "/auftragsbestaetigungen/",
  lieferschein: "/lieferscheine/",
  rechnung: "/rechnungen/",
  beleg: "/belege/",
};

export const belegPfad = ({ art, id }: Bezug) => `${BELEG_PFAD[art]}${id}`;

/** Chips über der Zeitleiste, in dieser Reihenfolge; ein Chip steht nur da, wenn es dazu Einträge gibt */
export const VERLAUF_GRUPPEN = {
  belege: "Belege",
  zahlungen: "Zahlungen",
  mails: "E-Mails",
  portal: "Kundenportal",
  notizen: "Notizen",
  aufgaben: "Aufgaben",
  dateien: "Dateien",
  kommentare: "Kommentare",
} as const;
export type VerlaufGruppe = keyof typeof VERLAUF_GRUPPEN;
export const VERLAUF_GRUPPEN_LISTE = Object.keys(VERLAUF_GRUPPEN) as VerlaufGruppe[];

/** So viele Einträge kommen auf einmal, „Mehr anzeigen“ holt die nächsten */
export const VERLAUF_SEITE = 20;

export const MAX_KOMMENTAR = 5000;
export const MAX_AUFGABE_TITEL = 200;
export const MAX_AUFGABE_TEXT = 5000;

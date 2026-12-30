/** Belege, die sich archivieren lassen, mit ihren Namen, ihrer Liste und was „Erledigte archivieren“ nimmt */
export const ARCHIVARTEN = {
  rechnung: { einzahl: "Rechnung", mehrzahl: "Rechnungen", pfad: "/rechnungen", erledigt: "bezahlten, ausgebuchten und stornierten Rechnungen" },
  angebot: { einzahl: "Angebot", mehrzahl: "Angebote", pfad: "/angebote", erledigt: "abgerechneten, abgelehnten, abgelaufenen und ersetzten Angebote" },
  auftragsbestaetigung: {
    einzahl: "Auftragsbestätigung",
    mehrzahl: "Auftragsbestätigungen",
    pfad: "/auftragsbestaetigungen",
    erledigt: "Auftragsbestätigungen, zu denen es eine Rechnung gibt",
  },
  lieferschein: {
    einzahl: "Lieferschein",
    mehrzahl: "Lieferscheine",
    pfad: "/lieferscheine",
    erledigt: "Lieferscheine, zu denen nichts mehr zu berechnen ist",
  },
} as const;

export type Archivart = keyof typeof ARCHIVARTEN;
export const ARCHIVART_KEYS = Object.keys(ARCHIVARTEN) as [Archivart, ...Archivart[]];

/** Wovon der Zähler einer Liste ausgeht: im Archiv die archivierten, bei einer Suche alle, sonst was nicht archiviert ist */
export const anzahlDerListe = (
  { alle, archiviert }: { alle: number; archiviert: number },
  { archiv, mitArchivierten }: { archiv: boolean; mitArchivierten: boolean },
) => (archiv ? archiviert : mitArchivierten ? alle : alle - archiviert);

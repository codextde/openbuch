/** Datum und Uhrzeit mit Sekunden in Deutschland, für Nachweise über Annahme und Widerruf */
export const zeitpunkt = (am: Date, sprache: "de" | "en"): string =>
  new Intl.DateTimeFormat(sprache === "en" ? "en-GB" : "de-DE", {
    timeZone: "Europe/Berlin",
    dateStyle: "long",
    timeStyle: "medium",
  }).format(am) + (sprache === "en" ? " (Europe/Berlin)" : " Uhr");

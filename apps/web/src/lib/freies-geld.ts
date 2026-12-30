/** Warum „Frei verfügbar“ keinen Betrag nennt; die Namen stammen aus freiesGeld() */
export const freiUnbekannt = (ohneStand: readonly string[]): string =>
  ohneStand.length === 0 ? "Noch kein Geschäftskonto" : `Kontostand unbekannt: ${new Intl.ListFormat("de").format(ohneStand.map((name) => `„${name}“`))}`;

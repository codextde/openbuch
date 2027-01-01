/** Der Berichtstag aus dem Kontext (server/modules/auswertungen/openbuch/berichtstag.ts) als Zeitpunkt für die Auswahl der Seiten */
export const berichtsZeit = ({ berichtsTag }: { berichtsTag: string }) => new Date(`${berichtsTag}T12:00:00Z`);

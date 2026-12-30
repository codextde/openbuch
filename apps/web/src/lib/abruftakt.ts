/** Wie oft am Tag OpenBuch verbundene Konten von selbst abruft; öfter erlauben Banken es ohne den Nutzer nicht */
export const ABRUFTAKTE = [1, 2, 4] as const;
export type Abruftakt = (typeof ABRUFTAKTE)[number];

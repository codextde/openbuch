/** Übliche Gründe für Storno und Korrektur zur Auswahl; jeder eigene Text geht auch */
export const STORNOGRUENDE = {
  rechnung: ["Falscher Betrag", "Falscher Kunde", "Doppelt gestellt", "Leistung nicht erbracht", "Auftrag zurückgezogen"],
  korrektur: ["Falscher Betrag", "Falsche Menge", "Nachlass", "Jahresbonus", "Ware zurückgenommen", "Leistung nicht erbracht"],
  buchung: ["Falscher Betrag", "Falsches Konto", "Falsches Datum", "Doppelt gebucht"],
} as const;

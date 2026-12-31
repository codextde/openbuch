/** Ein Titel wie „Leistungsnachweis“ oder „Arbeitsbericht“ belegt Arbeit, keine Ware; das Datum heißt dann Leistungsdatum */
export const nenntLeistung = (titel: string | null | undefined): boolean =>
  /leistung|arbeit|tätigkeit|stunden|einsatz|montage|wartung|service|\bwork|timesheet/i.test(titel ?? "");

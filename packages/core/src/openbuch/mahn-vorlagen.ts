import type { PlaceholderCatalog } from "../placeholders.ts";
import { BETEILIGTE_PLATZHALTER } from "./mail-anrede.ts";

/* Vorlagen für E-Mails des Mahnlaufs: mehrere Mahnungen an einen Kunden und die Rücknahme einer Mahnung; beide wie die Mahnung nur auf Deutsch */

const SAMMELMAHNUNG_PLATZHALTER = {
  anzahl: { label: "Anzahl der gemahnten Rechnungen", group: "Mahnungen" },
  rechnungen: { label: "Liste der Rechnungen", group: "Mahnungen", description: "je Zeile Nummer, Datum, Stufe, Betrag und Frist" },
  betrag: { label: "Summe aller Mahnungen", group: "Mahnungen" },
  ...BETEILIGTE_PLATZHALTER,
} as const satisfies PlaceholderCatalog;

const SAMMELMAHNUNG_VORLAGE = {
  subject: "{anzahl} offene Rechnungen von {firma}",
  body: `{anrede},

zu diesen Rechnungen fehlt uns noch die Zahlung:

{rechnungen}

Zusammen sind das {betrag}. Zu jeder Rechnung finden Sie im Anhang ein eigenes Schreiben.

Sollten Sie inzwischen bezahlt haben, betrachten Sie die Schreiben bitte als gegenstandslos.

Mit freundlichen Grüßen
{firma}`,
};

const RUECKNAHME_PLATZHALTER = {
  stufe: { label: "Mahnstufe", group: "Mahnung", description: "Zahlungserinnerung, 1. Mahnung oder Letzte Mahnung" },
  mahndatum: { label: "Datum der Mahnung", group: "Mahnung" },
  art: { label: "Art des Belegs", group: "Beleg", description: "Rechnung, Abschlagsrechnung …" },
  nummer: { label: "Nummer der Rechnung", group: "Beleg" },
  datum: { label: "Rechnungsdatum", group: "Beleg" },
  ...BETEILIGTE_PLATZHALTER,
} as const satisfies PlaceholderCatalog;

const RUECKNAHME_VORLAGE = {
  subject: "{stufe} zur {art} {nummer} zurückgenommen",
  body: `{anrede},

hiermit nehmen wir unsere {stufe} vom {mahndatum} zur {art} {nummer} zurück. Sie ist damit gegenstandslos. Kosten und Zinsen, die darin stehen, müssen Sie nicht zahlen.

Mit freundlichen Grüßen
{firma}`,
};

export const MAHNLAUF_ARTEN = {
  sammelmahnung: { label: "Mehrere Mahnungen in einer E-Mail", group: "sammelmahnung", general: null, languages: ["de"] },
  ruecknahme: { label: "Mahnung zurückgenommen", group: "ruecknahme", general: null, languages: ["de"] },
} as const;
export const MAHNLAUF_PLATZHALTER = { sammelmahnung: SAMMELMAHNUNG_PLATZHALTER, ruecknahme: RUECKNAHME_PLATZHALTER } as const;
export const MAHNLAUF_VORLAGEN = { sammelmahnung: { de: SAMMELMAHNUNG_VORLAGE }, ruecknahme: { de: RUECKNAHME_VORLAGE } };

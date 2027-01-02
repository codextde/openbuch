import { KUNDENLINK } from "../kundenlink.ts";
import type { PlaceholderCatalog } from "../placeholders.ts";
import { BETEILIGTE_PLATZHALTER } from "./mail-anrede.ts";

/* Vorlagen für Auftragsbestätigung, Lieferschein und einen Entwurf, der vorab zur Durchsicht hinausgeht */

const BELEG = "Beleg";
export const VERSAND_PLATZHALTER = {
  auftragsbestaetigung: {
    art: { label: "Art des Belegs", group: BELEG, description: "Auftragsbestätigung oder dein eigener Titel" },
    nummer: { label: "Nummer", group: BELEG, description: "auf Abruf die des Angebots" },
    datum: { label: "Datum der Bestätigung", group: BELEG, description: "auf Abruf der Tag der Annahme" },
    betrag: { label: "Gesamtbetrag", group: BELEG },
    angebotsnummer: { label: "Nummer des Angebots", group: BELEG, description: "leer ohne Angebot" },
    angebotsdatum: { label: "Datum des Angebots", group: BELEG, description: "leer ohne Angebot" },
    kundenlink: KUNDENLINK,
    ...BETEILIGTE_PLATZHALTER,
  },
  lieferschein: {
    art: { label: "Art des Belegs", group: BELEG, description: "Lieferschein oder dein eigener Titel, etwa Leistungsnachweis" },
    nummer: { label: "Nummer", group: BELEG },
    datum: { label: "Datum des Lieferscheins", group: BELEG },
    lieferdatum: { label: "Lieferdatum", group: BELEG },
    kundenlink: KUNDENLINK,
    ...BETEILIGTE_PLATZHALTER,
  },
  entwurf: {
    art: { label: "Art des Belegs", group: BELEG, description: "Rechnung, Abschlagsrechnung, Angebot oder dein eigener Titel" },
    datum: { label: "Datum des Entwurfs", group: BELEG },
    betrag: { label: "Gesamtbetrag", group: BELEG },
    ...BETEILIGTE_PLATZHALTER,
  },
} as const satisfies Record<string, PlaceholderCatalog>;

export const VERSAND_ARTEN = {
  auftragsbestaetigung: { label: "Auftragsbestätigung", group: "auftragsbestaetigung", general: null, languages: ["de", "en"] },
  lieferschein: { label: "Lieferschein", group: "lieferschein", general: null, languages: ["de", "en"] },
  entwurf: { label: "Entwurf zur Durchsicht", group: "entwurf", general: null, languages: ["de", "en"] },
} as const;

export const VERSAND_VORLAGEN = {
  auftragsbestaetigung: {
    de: {
      subject: "{art} {nummer} von {firma}",
      body: `{anrede},

vielen Dank für Ihren Auftrag. Anbei erhalten Sie {art} {nummer} vom {datum} über {betrag}.

Für Rückfragen sind wir gern für Sie da.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "{art} {nummer} from {firma}",
      body: `{anrede},

thank you for your order. Please find attached {art} {nummer} dated {datum} for {betrag}.

Please do not hesitate to contact us if you have any questions.

Kind regards
{firma}`,
    },
  },
  lieferschein: {
    de: {
      subject: "{art} {nummer} von {firma}",
      body: `{anrede},

anbei erhalten Sie {art} {nummer} zur Lieferung oder Leistung vom {lieferdatum}.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "{art} {nummer} from {firma}",
      body: `{anrede},

please find attached {art} {nummer} for the delivery or service of {lieferdatum}.

Kind regards
{firma}`,
    },
  },
  entwurf: {
    de: {
      subject: "Entwurf zur Durchsicht: {art} von {firma}",
      body: `{anrede},

anbei erhalten Sie vorab einen Entwurf zur Durchsicht: {art} über {betrag}.

Er trägt noch keine Nummer und ist nicht verbindlich. Passt es so für Sie, oder sollen wir etwas ändern? Eine kurze Antwort genügt.

Mit freundlichen Grüßen
{firma}`,
    },
    en: {
      subject: "Draft for your review: {art} from {firma}",
      body: `{anrede},

please find attached a draft for your review: {art} for {betrag}.

It has no number yet and is not binding. Does it suit you, or would you like us to change anything? A short reply is enough.

Kind regards
{firma}`,
    },
  },
};

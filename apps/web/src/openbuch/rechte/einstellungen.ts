import { isEinzelunternehmen, type Rechtsform } from "@haben/core";
import { redirect } from "@tanstack/react-router";
import { type SettingsArea, settingsAreas } from "../../lib/settings-areas.ts";
import { loadGestaltung } from "../../routes/_app/-einstellungen-gestaltung.ts";
import { loadStammdaten } from "../../routes/_app/-stammdaten-daten.ts";
import { getBuchungsregeln } from "../../server/functions/buchungsregeln.ts";
import { getCompany, getExchangeRates } from "../../server/functions/company.ts";
import { getOwnAccounts } from "../../server/functions/eigene-konten.ts";
import { getExportArea } from "../../server/functions/export.ts";
import { getQuoteDefaultAttachments } from "../../server/functions/invoice-attachments.ts";
import { getNumbering } from "../../server/functions/invoices.ts";
import { getBetriebe, getCostCenters } from "../../server/functions/kostenstellen.ts";
import { getZugaenge } from "../../server/functions/zugang.ts";
import { type Bereich, reicht } from "./bereiche.ts";
import type { KontextKonto } from "./navigation.ts";

/** Bereiche der Einstellungen, die nicht nur der Inhaber öffnet, mit dem Recht dafür */
export const RECHT_JE_BEREICH: Partial<Record<SettingsArea, Bereich>> = {
  firma: "einstellungen",
  rechnungen: "einstellungen",
  belegtexte: "einstellungen",
  gestaltung: "einstellungen",
  konten: "einstellungen",
  stammdaten: "einstellungen",
  waehrung: "einstellungen",
  buchungsregeln: "bank",
  sicherheit: "zugaenge",
  zugaenge: "zugaenge",
  export: "exporte",
  lohn: "lohn",
};

export const oeffnetEinstellung = ({ konto, rechte }: KontextKonto, area: SettingsArea): boolean => {
  const recht = RECHT_JE_BEREICH[area];
  return konto === "inhaber" || (recht !== undefined && reicht(rechte, recht, "lesen"));
};

/** Leitet auf den ersten Bereich um, den das Konto öffnen darf, wenn es der gewählte nicht ist */
export function zumErlaubtenBereich({ user, oidc }: { user: KontextKonto; oidc: { only: boolean } }, bereich: SettingsArea = "firma"): void {
  if (oeffnetEinstellung(user, bereich)) return;
  const erster = settingsAreas(oidc.only).find((area) => oeffnetEinstellung(user, area.id));
  if (erster) throw redirect({ to: "/einstellungen", search: { bereich: erster.id }, replace: true });
}

/** Bereiche in der Liste und der offene; GmbH und UG zahlen keine Einkommensteuer, die persönlichen Angaben braucht ELSTER dort trotzdem */
export function bereicheFuer(user: KontextKonto, nurSso: boolean, rechtsform: Rechtsform, bereich: SettingsArea) {
  const areas = settingsAreas(nurSso)
    .filter((area) => oeffnetEinstellung(user, area.id))
    .map((area) => (area.id === "persoenlich" && !isEinzelunternehmen(rechtsform) ? { ...area, hint: "Für Nachrichten an das Finanzamt" } : area));
  return { areas, area: areas.find((area) => area.id === bereich)!, inhaber: user.konto === "inhaber" };
}

/**
 * Daten der Einstellungsseite für Mitarbeiter: ein Teil der Daten des Inhabers, nur, was die Bereiche brauchen, die sie
 * öffnen (`oeffnetEinstellung`); die Seite zeigt keinen anderen.
 */
export async function ladeFuerMitarbeiter({ rechte }: KontextKonto, profil: string | undefined) {
  const [einstellungen, buchungsregeln, zugaenge, exporte] = await Promise.all([
    reicht(rechte, "einstellungen", "lesen") ? ladeEinstellungen(profil) : null,
    reicht(rechte, "bank", "lesen") ? getBuchungsregeln() : null,
    reicht(rechte, "zugaenge", "bearbeiten") ? getZugaenge() : null,
    reicht(rechte, "exporte", "lesen") ? getExportArea() : null,
  ]);
  return { ...einstellungen, ...(buchungsregeln && { buchungsregeln }), ...(zugaenge && { zugaenge }), ...exporte };
}

async function ladeEinstellungen(profil: string | undefined) {
  const [company, numbering, gestaltung, rates, quoteDefaultAttachments, ownAccounts, costCenters, betriebe, stammdaten] = await Promise.all([
    getCompany(),
    getNumbering(),
    loadGestaltung(profil),
    getExchangeRates(),
    getQuoteDefaultAttachments(),
    getOwnAccounts(),
    getCostCenters(),
    getBetriebe(),
    loadStammdaten(),
  ]);
  return { ...company, numbering, ...gestaltung, rates, quoteDefaultAttachments, ownAccounts, costCenters, betriebe, ...stammdaten };
}

import type { SettingsFile } from "./lesen.ts";

/*
 * Bis Version 69 hieß die Vorlage zur Auftragsbestätigung in OpenBuch `bestaetigung`, seit #4386 wie in Haben `auftragsbestaetigung`.
 * In der Datenbank benennt upstream-4_0001 sie um, in einer Datei dies hier.
 */

const neuerName = (schluessel: string) => schluessel.replace(/^bestaetigung(?=:|$)/, "auftragsbestaetigung");

const vorlagen = (wert: unknown) =>
  wert && typeof wert === "object" ? Object.fromEntries(Object.entries(wert).map(([schluessel, vorlage]) => [neuerName(schluessel), vorlage])) : wert;

const benannte = (wert: unknown) =>
  Array.isArray(wert) ? wert.map((v: { kind?: unknown } | null) => (typeof v?.kind === "string" ? { ...v, kind: neuerName(v.kind) } : v)) : wert;

export function mitAuftragsbestaetigung<T extends Pick<SettingsFile, "version" | "mail" | "letterheadProfiles">>(datei: T): T {
  if (datei.version >= 70) return datei;
  const { mail } = datei;
  return {
    ...datei,
    mail: mail && {
      ...mail,
      ...("templates" in mail && { templates: vorlagen(mail.templates) }),
      ...("namedTemplates" in mail && { namedTemplates: benannte(mail.namedTemplates) }),
    },
    letterheadProfiles: datei.letterheadProfiles.map((profil) =>
      "mailTemplates" in profil ? { ...profil, mailTemplates: vorlagen(profil.mailTemplates) } : profil,
    ),
  };
}

import type { StatusLook } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import type { Bestaetigung, DatevMonat, Monatsstand } from "../../server/modules/kanzleiversand/index.ts";

/* Wörter zur direkten Übertragung an DATEV, für beide Seiten */

export const MONATSSTAND: Record<Monatsstand, StatusLook> = {
  leer: { text: "Nichts zu senden" },
  offen: { text: "Noch nicht gesendet", tone: "warn" },
  laeuft: { text: "Wird übertragen", tone: "info", pulse: true },
  neu: { text: "Etwas kam dazu", tone: "warn", emphasis: "notice" },
  fehler: { text: "Nicht übertragen", tone: "danger", emphasis: "urgent" },
  unvollstaendig: { text: "Unvollständig", tone: "warn", emphasis: "notice" },
  ungewiss: { text: "Bitte nachsehen", tone: "danger", emphasis: "urgent" },
  doppelt: { text: "Doppelt bei DATEV", tone: "danger", emphasis: "urgent" },
  bestaetigt: { text: "Von Hand bestätigt" },
  vollstaendig: { text: "Vollständig", tone: "ok" },
};

type Lauf = DatevMonat["uebertragungen"][number];
export const LAUFSTAND: Record<Lauf["status"], StatusLook> = {
  belege: { text: "Sendet Belege", tone: "info", pulse: true },
  stapel: { text: "Stapel wartet", tone: "info", pulse: true },
  uebergabe: { text: "Sieht in DATEV nach", tone: "info", pulse: true },
  pruefung: { text: "DATEV verarbeitet", tone: "info", pulse: true },
  uebertragen: { text: "Übertragen", tone: "ok" },
  bestaetigt: { text: "Von Hand bestätigt" },
  fehler: { text: "Nicht übertragen", tone: "danger", emphasis: "urgent" },
  ungewiss: { text: "Unklar", tone: "danger", emphasis: "urgent" },
  ersetzt: { text: "Ersetzt" },
  doppelt: { text: "Doppelt bei DATEV", tone: "danger", emphasis: "urgent" },
};

type Beleg = DatevMonat["belege"][number];
export const BELEGSTAND: Record<NonNullable<Beleg["status"]>, StatusLook> = {
  laeuft: { text: "Wird gesendet", tone: "info", pulse: true },
  gesendet: { text: "Bei DATEV", tone: "ok" },
  fehler: { text: "Nicht angekommen", tone: "warn", emphasis: "notice" },
  geht_nicht: { text: "Abgelehnt", tone: "danger", emphasis: "urgent" },
  erledigt: { text: "Anders übergeben" },
};

/** Was ein Mensch gesagt hat, trägt Name und Zeit und nie das Grün von „DATEV hat es“ */
export const vonHand = ({ text, ...look }: StatusLook, bestaetigung: Bestaetigung | null): StatusLook & { detail?: string } =>
  bestaetigung
    ? { ...look, text: text === "Von Hand bestätigt" && bestaetigung.vonDir ? "Von dir bestätigt" : text, detail: nameUndZeit(bestaetigung) }
    : { ...look, text };
export const nameUndZeit = ({ name, am }: Bestaetigung) => `${name}, ${formatDateTime(am)}`;

export const UMGEBUNG = { produktion: "Produktion", sandbox: "Testumgebung" } as const;
export const DIENST = { buchungen: "Buchungen und Belege (Buchungsdatenservice)", belege: "Nur Belege (Belegbilderservice)" } as const;

export const anzahl = (n: number, eins: string, viele: string) => `${n.toLocaleString("de-DE")} ${n === 1 ? eins : viele}`;
/** „29098-55003“ → „29098 / 55003“ */
export const nummern = (mandant: string) => mandant.replace("-", " / ");

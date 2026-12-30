import { type MailLanguage, recurrenceParts, serienmailFehler } from "@haben/core";
import type { Serienmail } from "../../server/modules/rechnungen/index.ts";

/* Was die Vorlage einer wiederkehrenden Rechnung zusätzlich kennt: den Text ihrer E-Mail und den Ankertag ihrer Termine */

export interface Serienangaben {
  /** null = Standardvorlage */
  mail?: Serienmail | null;
  /** Tag im Monat, auf den die Termine fallen: nach dem 30. November bleibt es der 31. */
  anchorDay?: number | undefined;
}

/** Im Formular: Der Ankertag gilt, solange der gespeicherte Termin steht; ein neuer Termin bringt seinen eigenen mit */
export interface Serienstand {
  mail: Serienmail | null;
  anker: { nextDate: string; tag: number } | null;
}

export const serienstand = ({ mail = null, anchorDay, nextDate, recurrence }: Serienangaben & { nextDate: string; recurrence: string }): Serienstand => ({
  mail,
  anker: anchorDay && recurrenceParts(recurrence).weeks === null ? { nextDate, tag: anchorDay } : null,
});

export const ankertag = ({ anker, nextDate }: Pick<Serienstand, "anker"> & { nextDate: string }): number | undefined =>
  anker?.nextDate === nextDate ? anker.tag : undefined;

const unvollstaendig = (mail: Serienmail | null) => mail?.art === "text" && Object.values(serienmailFehler(mail)).some((fehler) => fehler !== null);

/** Ein angefangener Text geht nicht mit, wenn die Vorlage keine E-Mail sendet; er hielte sonst das Speichern auf */
export const serienwerte = (v: Serienstand & { nextDate: string }, sendByMail: boolean): Serienangaben => ({
  mail: !sendByMail && unvollstaendig(v.mail) ? null : v.mail,
  anchorDay: ankertag(v),
});

export const serienfehler = (v: Serienstand & { mode: string; sendByMail: boolean }) =>
  v.mode === "festschreiben" && v.sendByMail && v.mail?.art === "text" ? serienmailFehler(v.mail) : { mailSubject: null, mailBody: null };

/** Zur Wahl am Termin: benannte Vorlagen für Rechnungen und der Text der Standardvorlage als Anfang eines eigenen */
export interface Mailauswahl {
  benannte: { id: string; name: string; language: MailLanguage }[];
  standard: Record<MailLanguage, { subject: string; body: string }>;
}

export const OHNE_AUSWAHL: Mailauswahl = { benannte: [], standard: { de: { subject: "", body: "" }, en: { subject: "", body: "" } } };

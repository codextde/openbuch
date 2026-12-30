/*
 * E-Mail: Versand mit Protokoll und Einstellungen; Fristen-Erinnerung und Prüfwert-Mail liegen bei finanzamt und auswertungen.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export {
  baseUrl,
  berlinHour,
  deleteMailSettings,
  escapeHtml,
  haltFest,
  ladeSignatur,
  lastMails,
  loadMailSettings,
  MailError,
  MailUnresolvedError,
  mailSettingsSchema,
  MAIL_ACTOR,
  mailSettingsSummary,
  mailCommonSchema,
  mailSignatureSchema,
  mailTemplatesSchema,
  mitAbsender,
  mitSignatur,
  putMailTemplates,
  antwortadresseGeaendert,
  mailTargetChanged,
  saveMailSettings,
  saveMailSignature,
  saveMailTemplates,
  send,
  senderName,
  sendTestMail,
  signaturText,
  SMTP_PRESETS,
} from "./mail.ts";
export {
  addMailFile,
  dateienFuerArt,
  ladeMailDateien,
  loadMailFile,
  MAX_VERSANDDATEIEN,
  removeVorlagenDatei,
  type Vorlagenbezug,
  vorlagenDateien,
  type Vorlagendatei,
} from "./openbuch/dateien.ts";
export { alsVorlageSchema } from "./openbuch/als-vorlage.ts";
export { postfachAngabenSchema, savePostfachAngaben } from "./openbuch/postfach-angaben.ts";
export { beendePostfach, postfachClientSchema, postfachStand, startePostfach } from "./openbuch/postfach-anmeldung.ts";
export { type Postfach, trennePostfach, verbundenesKonto } from "./openbuch/postfach-konto.ts";
export { abgelaufeneMails, loescheAbgelaufeneMails } from "./openbuch/aufbewahrung.ts";
export { gesendeteMail, loadGesendeteDatei } from "./openbuch/inhalt.ts";
export { MAYBE_ACCEPTED } from "./unresolved.ts";
export { mailPreferencesSchema, saveMailPreferences, storedGraph, vorlageUebernehmen } from "./settings.ts";
export { bounceCheckStatus, runDueBounceCheck } from "./bounces.ts";
export { copyAddress, loadReminderSettings, systemRecipient } from "./owner.ts";
export { errorCause, logFailure } from "./error-cause.ts";
export { graphSizeProblem, graphTokenProvider, type TokenProvider } from "./transport-graph.ts";

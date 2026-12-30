/*
 * Das eigene Konto und die E-Mails dazu: Passwort vergessen, Anmeldeadresse und zweite Adresse, Sitzungen und vertraute
 * Browser, Sicherheitshinweise, Einladung per E-Mail. Anmeldung und Einlösen des Passworts stehen in der Infrastruktur
 * (server/auth.ts, server/konto-link.ts, server/vertrauter-browser.ts), weil Better Auth sie braucht.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export {
  adresseSchema,
  beantrageAdresse,
  beantrageZweitadresse,
  entferneZweitadresse,
  kontoLinkAnsicht,
  loeseKontoLinkEin,
  meineAdressen,
  verwirfAdresse,
} from "./adressen.ts";
export { einladungSchema, ladeEin } from "./einladung.ts";
export { passwortVergessen } from "./passwort-vergessen.ts";
export { postBereit, postMoeglich, systemversand } from "./post.ts";
export { offeneHinweise, sicherheitshinweise, warneVorPostwechsel } from "./sicherheitsmails.ts";
export { beendeSitzung, meineSitzungen, meldeUeberallAb, vergissBrowser } from "./sitzungen.ts";

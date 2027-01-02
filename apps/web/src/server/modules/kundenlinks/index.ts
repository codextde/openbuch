/*
 * Kundenlinks: geheime Links auf festgeschriebene Belege, ihre Einstellungen und Grenzen. Was die öffentliche Seite zeigt und
 * annimmt, liegt in kundenportal.
 */
export { belegFakten, codeAdressen, gemahnterKaeufer, genannterKaeufer, type LinkBeleg, linkBis, WIDERRUF_TAGE } from "./beleg.ts";
export {
  laufendeOnlineZahlungen,
  loadPaymentSettings,
  onlineErlaubt,
  onlineVorgesehen,
  onlineZahlungEingerichtet,
  paymentSettingsSchema,
  savePaymentSettings,
  setOnlineErlaubt,
  zahllinkFuerBlatt,
  zahllinkImEntwurf,
} from "./bezahlen.ts";
export { loadPortalSettings, PortalError, portalBasis, portalOrigin, type PortalSettings, portalSettingsSchema, savePortalSettings } from "./einstellungen.ts";
export { type Challenge, challengeOf, gleich, plzNormal, portalHmac, tokenHash } from "./geheim.ts";
export {
  GRENZE_ANTWORT,
  GRENZE_BERECHNEN,
  GRENZE_CODE_IP,
  GRENZE_CODE_LINK,
  GRENZE_DATEI,
  GRENZE_FREMDE_ADRESSE,
  GRENZE_IP,
  GRENZE_LINK,
  GRENZE_LINK_GESAMT,
  GRENZE_MELDUNG,
  GRENZE_VERLAUF,
} from "./grenzen.ts";
export {
  belegOf,
  createLink,
  type DocumentLink,
  extendLink,
  findLink,
  insertLink,
  linkEvent,
  linkEventsFor,
  linkOffen,
  linksFor,
  lockLink,
  unlockLink,
  withdrawLink,
  withdrawLinksOf,
} from "./links.ts";
export { mitKundenlink, mitKundenlinks, ohneKundenlink, vorschlagMitKundenlink } from "./mail-link.ts";
export { alteVersucheLoeschen, anfrageIp, type Grenze, versuchErstatten, versucheLoeschen, versuchZaehlen } from "./versuche.ts";

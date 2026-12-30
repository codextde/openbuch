/*
 * One-Stop-Shop, EU-Regelung (docs/one-stop-shop.md): ab wann die Steuer des Ziellands gilt, die Meldung je Quartal mit
 * Berichtigungen, Datei für das BZStOnline-Portal, Vermerk der Abgabe und Aufzeichnungen. Die Umsätze liest es aus den
 * Rechnungen; es schreibt nur die Tabellen openbuch_oss_*. Übermittelt wird nichts.
 *
 * Öffentliche Schnittstelle des Moduls: Andere Module, Server Functions und Routen importieren nur von hier
 * (Modulgrenzen, scripts/modulgrenzen/regel.ts).
 */
export { ossAufzeichnungen, ossDatei, type OssFormat } from "./bericht.ts";
export {
  nimmOssMeldungZurueck,
  type OssHinweis,
  ossMeldung,
  type OssMeldungAnsicht,
  ossQuartale,
  type OssStand,
  ossStand,
  type OssQuartalStand,
  ossZahlungen,
  vermerkeOssMeldung,
} from "./meldung.ts";
export { entferneOssAnmeldung, entferneOssWechsel, OssError, speichereOssAnmeldung, speichereOssWechsel } from "./teilnahme.ts";

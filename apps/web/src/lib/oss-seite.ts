import { ossWechselAm, type OssWechsel } from "@haben/core";
import { formatDate } from "./format.ts";

/** Anmeldung und Erklärung zum One-Stop-Shop beim BZSt (§ 18j UStG) */
export const OSS_BZST = "https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html";

/** Welche Steuer heute gilt, in einem Satz */
export function ossGeltung(wechsel: readonly OssWechsel[], heute: string): string {
  const jetzt = ossWechselAm(wechsel, heute);
  const spaeter = wechsel.find((w) => w.ab > heute);
  const gilt = jetzt?.verfahren === "zielland" ? `Seit ${formatDate(jetzt.ab)} gilt die Steuer des Ziellands` : "Es gilt die deutsche Umsatzsteuer";
  if (!spaeter) return jetzt?.grund === "registrierung" ? `${gilt}, weil du beim BZSt angemeldet bist` : gilt;
  if (spaeter.grund === "registrierung") return `${gilt}, ab ${formatDate(spaeter.ab)} die Steuer des Ziellands, weil du beim BZSt angemeldet bist`;
  return `${gilt}, ab ${formatDate(spaeter.ab)} ${spaeter.verfahren === "zielland" ? "die Steuer des Ziellands" : "die deutsche"}`;
}

/** Anmeldung am Portal, in dem die Erklärung abgegeben wird */
export const OSS_PORTAL = "https://www.elster.de/bportal/start";

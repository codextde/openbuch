import { buildKassenbonPdf, qrSvg } from "@haben/dokumente";
import { gleich, loadPortalSettings, portalBasis, portalHmac } from "../kundenlinks/index.ts";
import { ladeKassenbon } from "./beleg-lesen.ts";
import { LadenkasseError } from "./fehler.ts";

/*
 * Der Beleg als Datei: gedruckt oder digital über einen QR-Code auf dem Bildschirm (§ 146a Abs. 2 AO, AEAO Nr. 2.5). Der
 * Link trägt die Kennung des Belegs und einen Prüfwert, den nur dieser Server ausrechnen kann. Es gibt ihn nur mit
 * eingeschaltetem Kundenportal, denn sonst erreicht ihn kein fremdes Telefon.
 */

export async function kassenbonDatei(vorgangId: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string }> {
  const bon = await ladeKassenbon(vorgangId);
  return { bytes: await buildKassenbonPdf(bon), filename: `Kassenbeleg-${bon.nummer}.pdf`, mimeType: "application/pdf" };
}

const pruefwert = (vorgangId: string) => portalHmac("kassenbon", vorgangId).slice(0, 24);
const KENNUNG = /^([0-9a-f]{32})([A-Za-z0-9_-]{24})$/;

/** Adresse des Belegs für den Kunden mit QR-Code; null, wenn das Kundenportal aus ist */
export async function kassenbonLink(vorgangId: string): Promise<{ url: string; qr: string } | null> {
  const settings = await loadPortalSettings();
  if (!settings.active) return null;
  const url = `${portalBasis(settings)}/api/k/${vorgangId.replaceAll("-", "")}${pruefwert(vorgangId)}/kassenbon`;
  return { url, qr: qrSvg(url) };
}

/** Beleg hinter dem Link eines Kunden; null, wenn der Link nicht stimmt oder das Kundenportal aus ist */
export async function kassenbonZumLink(kennung: string): Promise<Awaited<ReturnType<typeof kassenbonDatei>> | null> {
  const [, hex, wert] = KENNUNG.exec(kennung) ?? [];
  if (!hex || !wert || !(await loadPortalSettings()).active) return null;
  const vorgangId = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  if (!gleich(wert, pruefwert(vorgangId))) return null;
  return kassenbonDatei(vorgangId).catch((error: unknown) => {
    if (error instanceof LadenkasseError) return null;
    throw error;
  });
}

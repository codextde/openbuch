import { pfadAus } from "../firmen/pfad-aus.ts";
import { inOpenBuchApp } from "./vertrag.ts";

/*
 * Was die Seiten anders machen, wenn sie in der OpenBuch-App laufen (docs/api-apps.md). Alles steht hier: Der Scanner der App ersetzt
 * den im Browser, und Dateien gehen an die App, weil eine Web-Ansicht weder herunterladen noch drucken kann. Was es dort nicht gibt,
 * blendet die Klasse `nicht-in-der-app` aus.
 */

/** Setzt `data-in-app` vor dem ersten Zeichnen; läuft als Inline-Skript im <head> (routes/__root.tsx) */
export const IN_APP_SCRIPT = `if(/(?:^|\\s)OpenBuchApp\\/\\d/.test(navigator.userAgent))document.documentElement.dataset.inApp="1";`;

export const laeuftInApp = (): boolean => typeof navigator !== "undefined" && inOpenBuchApp(navigator.userAgent);

/** `datei` lädt die App mit der Sitzung der Seite; `daten` ist eine Datei, die erst im Browser entstanden ist */
export type Nachricht = { art: "scannen" } | { art: "datei"; url: string; name: string } | { art: "daten"; name: string; base64: string };

interface Ziel {
  href: string;
  /** Wert von `download`, null ohne */
  download: string | null;
}

const letzterTeil = (pfad: string): string => {
  const teil = pfad.split("/").findLast(Boolean) ?? "";
  try {
    return decodeURIComponent(teil);
  } catch {
    return teil;
  }
};

/** Nur ein Name, nie ein Weg zu einem anderen Ordner */
const dateiname = (name: string): string => name.replace(/[/\\\p{Cc}]+/gu, "_").replace(/^\.+/, "") || "Datei";

/** Was ein Klick auf diesen Link der App sagt; „blob“, wenn die Datei im Browser liegt, null, wenn der Link ein gewöhnlicher ist */
export function nachrichtZu({ href, download }: Ziel, seite: string): Nachricht | { art: "blob"; url: string; name: string } | null {
  if (!URL.canParse(href, seite)) return null;
  const url = new URL(href, seite);
  if (url.protocol === "blob:" || url.protocol === "data:") return download === null ? null : { art: "blob", url: url.href, name: dateiname(download) };
  // Ein Pfad, der mit // beginnt, liest sich allein als Adresse eines anderen Servers
  if (url.origin !== new URL(seite).origin || url.pathname.startsWith("//")) return null;
  const pfad = url.pathname.slice(pfadAus(url.pathname).length);
  if (pfad === "/belege/scannen") return { art: "scannen" };
  if (download === null && !/^\/api\/(?!auth\/)/.test(pfad)) return null;
  return { art: "datei", url: url.pathname + url.search, name: dateiname(download || letzterTeil(pfad)) };
}

const sende = (nachricht: Nachricht): void =>
  (window as { ReactNativeWebView?: { postMessage: (text: string) => void } }).ReactNativeWebView?.postMessage(JSON.stringify(nachricht));

const alsBase64 = (blob: Blob): Promise<string> =>
  new Promise((fertig, gescheitert) => {
    const leser = new FileReader();
    leser.onload = () => fertig(String(leser.result).split(",")[1] ?? "");
    leser.onerror = () => gescheitert(leser.error);
    leser.readAsDataURL(blob);
  });

/** Sobald die Seite läuft; ein zweiter Aufruf und eine Seite ohne die Brücke der App ändern nichts */
export function verbindeMitApp(): void {
  const { dataset } = document.documentElement;
  if (!("ReactNativeWebView" in window) || dataset.inApp === "verbunden") return;
  dataset.inApp = "verbunden";
  // Die Regeln der Seite (Content-Security-Policy) lassen `fetch` auf blob: nicht zu, auch der App nicht. Deshalb merkt sie sich die Dateien selbst
  const dateien = new Map<string, Blob>();
  const [anlegen, freigeben] = [URL.createObjectURL.bind(URL), URL.revokeObjectURL.bind(URL)];
  URL.createObjectURL = (datei) => {
    const url = anlegen(datei);
    if (datei instanceof Blob) dateien.set(url, datei);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    dateien.delete(url);
    freigeben(url);
  };

  /** Was die App übernommen hat, oder null */
  const uebergeben = (link: HTMLAnchorElement): Nachricht["art"] | null => {
    const nachricht = nachrichtZu({ href: link.href, download: link.getAttribute("download") }, window.location.href);
    if (nachricht?.art !== "blob") {
      if (nachricht) sende(nachricht);
      return nachricht?.art ?? null;
    }
    const datei = dateien.get(nachricht.url);
    if (!datei) return null;
    void alsBase64(datei).then((base64) => sende({ art: "daten", name: nachricht.name, base64 }));
    return "daten";
  };

  // Vor dem Router und vor jedem Knopf, der den Klick sonst selbst verarbeitet
  window.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      const art = link && uebergeben(link);
      if (!art) return;
      event.preventDefault();
      // Sonst lüde der Knopf dieselbe Datei noch einmal; beim Scannen soll sich das Menü darum wie immer schließen
      if (art !== "scannen") event.stopPropagation();
    },
    { capture: true },
  );
  // Downloads entstehen auch an Links, die nie auf der Seite stehen (lib/download.ts)
  const klick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!uebergeben(this)) klick.call(this);
  };
}

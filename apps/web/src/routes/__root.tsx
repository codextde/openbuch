import { marke } from "../lib/produktname.ts";
import { tabTitel } from "../lib/tab-titel.ts";
import { HeadContent, Outlet, Scripts, createRootRoute, useRouter } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { istPortalPfad } from "../lib/portal-pfad.ts";
import { FirmenPfad } from "../openbuch/firmen/pfad-kontext.ts";
import { firmenPfad, mitFirmenpfad } from "../openbuch/firmen/pfad.ts";
import { syncThemeColor, THEME_SCRIPT } from "../lib/theme.ts";
import { NAV_SCRIPT } from "../lib/nav-rail.ts";
import { PRIVAT_SCRIPT } from "../lib/privatmodus.ts";
import { IN_APP_SCRIPT, laeuftInApp, verbindeMitApp } from "../openbuch/app/in-der-app.ts";
import { workerAdresse } from "../openbuch/scanner/einstellung.ts";
import pdfViewerStyles from "@speicherstadt/pdf/viewer.css?url";
import firmaStile from "../styles/firma-wechseln.css?url";
import markenStile from "../styles/marke.css?url";
import openbuchStile from "../styles/openbuch.css?url";
import zeitleisteStile from "../styles/openbuch-zeitleiste.css?url";
import styles from "../styles.css?url";

/** Mit mehreren Firmen ist jede eine eigene App und nennt ihren Namen nur, wer hinein darf: Dafür braucht der Abruf die Sitzung */
const manifestLink = () => ({
  rel: "manifest",
  href: mitFirmenpfad("/manifest.webmanifest"),
  ...(firmenPfad() ? { crossOrigin: "use-credentials" as const } : {}),
});

export const Route = createRootRoute({
  head: () => {
    const { symbol, icon, maskierbar, css } = marke();
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        // Navigation von Wald hell; im Browser setzt syncThemeColor die Farbe der gewählten Navigation
        { name: "theme-color", content: "#16211C" },
        // Eine Instanz gehört nicht in Suchmaschinen (zusammen mit X-Robots-Tag, security-headers.ts)
        { name: "robots", content: "noindex" },
        { title: tabTitel() },
      ],
      links: [
        { rel: "icon", href: symbol ?? "/favicon.svg", type: "image/svg+xml" },
        manifestLink(),
        { rel: "apple-touch-icon", href: icon ?? maskierbar ?? "/apple-touch-icon.png" },
        // Der Viewer der Belegansicht (#2155) vor den eigenen Regeln: styles.css färbt ihn ein
        { rel: "stylesheet", href: pdfViewerStyles },
        { rel: "stylesheet", href: styles },
        // Nach styles.css, damit das Suchfeld der Firmen vor `.field input` gilt; das CSS des Betreibers bleibt das letzte
        { rel: "stylesheet", href: firmaStile },
        { rel: "stylesheet", href: markenStile },
        { rel: "stylesheet", href: openbuchStile },
        { rel: "stylesheet", href: zeitleisteStile },
        ...(css ? [{ rel: "stylesheet", href: css }] : []),
      ],
    };
  },
  component: () => (
    <Document>
      <Outlet />
    </Document>
  ),
});

function Document({ children }: { children: ReactNode }) {
  const nonce = useRouter().options.ssr?.nonce;
  const produkt = marke();
  // Service Worker fürs Installieren und für Teil-Uploads aus dem Teilen-Menü; data-bereit zeigt den E2E-Tests die Hydrierung
  useEffect(() => {
    document.documentElement.dataset.bereit = "1";
    // Kunden im Portal installieren nichts und bekommen keinen Service Worker
    if ("serviceWorker" in navigator && !istPortalPfad(location.pathname.slice(firmenPfad().length)))
      void navigator.serviceWorker.register(workerAdresse()).catch(() => {});
  }, []);
  useEffect(syncThemeColor, []);
  useEffect(() => {
    if (laeuftInApp()) verbindeMitApp();
  }, []);
  return (
    // data-theme und data-mode setzt das Skript vor dem Hydrieren; der Server kennt die Wahl nicht
    <html lang="de" data-basis={produkt.theme} data-vorgabe={produkt.modus} data-marke={JSON.stringify(produkt)} suppressHydrationWarning>
      <head>
        {/* Theme und Seitenleisten-Breite vor dem ersten Zeichnen setzen, sonst blitzt oder springt die Oberfläche */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: feste Skripte aus dem Quelltext, keine Eingaben */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + NAV_SCRIPT + PRIVAT_SCRIPT + IN_APP_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        <FirmenPfad value={firmenPfad()}>{children}</FirmenPfad>
        <Scripts />
      </body>
    </html>
  );
}

// docs/ als Hilfe, die jede Installation selbst unter /hilfe/ ausliefert (bauen.ts). Die Website des Originals baut
// website/astro.config.ts; von dort kommen Menü, umgezogene Anker und Symbole.
import { docsConfig } from "@speicherstadt/docs";
import { movedAnchors } from "../src/moved-anchors.ts";
import { nav } from "../src/nav.ts";
import { symbols } from "../src/symbols.ts";
import { fusszeile } from "./fusszeile.ts";
import { MODUS_UEBERNEHMEN } from "./modus.ts";
import { hilfeNav } from "./nav.ts";
import { symbole } from "./symbole.ts";

export default {
  ...docsConfig({
    // Nur der Unterpfad: keine Sitemap, kein canonical, auf jeder Seite noindex, und beim Bauen keine Anfrage an GitHub
    site: "/hilfe",
    title: "OpenBuch Hilfe",
    description: "Anleitung für OpenBuch, passend zur installierten Version.",
    languages: { de: "Deutsch" },
    // Ozean, die Farbe von OpenBuch ab Werk (apps/web/src/styles.css)
    accent: { light: "#1d5fa8", dark: "#6aa8f0", button: true },
    docsDir: "quelle",
    nav: hilfeNav(nav),
    movedAnchors,
    footer: fusszeile,
    symbols: symbole(symbols, new URL("../quelle", import.meta.url).pathname),
    anchors: "unicode",
    files: ["assets/**"],
    pictures: "*.png",
    docsLink: false,
    starlight: {
      logo: { src: "../quelle/assets/icon.svg" },
      favicon: "/assets/icon.svg",
      lastUpdated: false,
      head: [{ tag: "script", content: MODUS_UEBERNEHMEN }],
      expressiveCode: { shiki: { langAlias: { caddy: "nginx" } } },
      components: {
        SocialIcons: "./src/components/ZurApp.astro",
        MobileMenuFooter: "./src/components/ZurAppMenue.astro",
      },
      customCss: ["../src/styles/startseite.css", "./src/styles/hilfe.css"],
    },
  }),
  outDir: "../dist-hilfe",
};

import {
  accentPalette,
  briefpapierRaender,
  DEFAULT_ACCENT,
  DEFAULT_OPTIONS,
  eingebautesLayout,
  LETTERHEAD_FONTS,
  layoutOptionen,
  legalStelle,
  layoutVorgaben,
  layoutVorlagen,
  logoStelle,
  STANDARD_LAYOUT_ID,
} from "@haben/core";
import { blattLook, blattRaender, folgekopfZeile, logoMasse, mitAbsenderwahl } from "./openbuch/blatt-eingaben.ts";
import type { Letterhead } from "./types.ts";

/*
 * Was der Briefkopf der Vorlage mitgibt (#113): eingebautes Layout mit Optionen, Logo, Schrift und Akzentfarbe; dazu die
 * Gruppe jeder Zeile im Infoblock.
 */

/** Jede Zeile im Infoblock mit Gruppe (meta[].group): „kerndaten“, wo sie keine andere hat, etwa „referenz“ */
function mitGruppen(data: object): object {
  const meta = (data as { meta?: unknown }).meta;
  if (!Array.isArray(meta)) return data;
  return { ...data, meta: meta.map((zeile: { group?: string }) => ({ ...zeile, group: zeile.group ?? "kerndaten" })) };
}

/** Eingebautes Layout eines Briefkopfs mit aufgelösten Optionen; ohne Angabe oder unbekannt (etwa „klassisch“ von vor 0312) Klar in der Fassung „Klassisch“ */
function katalogLayout(letterhead: Letterhead) {
  const gewaehlt = letterhead.layout ? eingebautesLayout(letterhead.layout.id) : undefined;
  const layout = gewaehlt ?? eingebautesLayout(STANDARD_LAYOUT_ID);
  if (!layout) throw new Error("Das Standardlayout fehlt im Katalog der Layouts.");
  return { layout, optionen: layoutOptionen(layout, gewaehlt ? letterhead.layout?.optionen : { fassung: "klassisch" }) };
}

/** Vorlage für Beleg oder Mahnung nach Layout und Optionen; die Fassung „Klassisch“ von Klar bleibt rechnung.typ und mahnung.typ */
export function layoutTemplate(art: "beleg" | "mahnung", letterhead: Letterhead): string {
  const { layout, optionen } = katalogLayout(letterhead);
  return layoutVorlagen(layout, optionen)[art];
}

/** Stelle der Pflichtangaben (#1651): bei eingebauten Layouts aufgelöst, eigene bekommen die Wahl; die Randspalte setzt ihre eigene */
function legalPosition(letterhead: Letterhead, layout: ReturnType<typeof katalogLayout>["layout"], optionen: Record<string, string>) {
  const gewaehlt = letterhead.options?.legalPosition ?? "layout";
  if (!letterhead.layout) return gewaehlt;
  const stelle = legalStelle(layout, optionen, gewaehlt);
  return stelle === "rand" ? gewaehlt : stelle;
}

/** Ein eingebautes Layout mit Randspalte füllt das Blatt bis zum rechten Rand: Es behält seinen Satzspiegel und das Logo oben */
const mitRandspalte = (letterhead: Letterhead, layout: ReturnType<typeof katalogLayout>["layout"], optionen: Record<string, string>) =>
  letterhead.layout !== undefined && legalStelle(layout, optionen, "layout") === "rand";

/** Eigene Ränder (#665), auch ohne Briefpapier */
function eigeneRaender(letterhead: Letterhead, layout: ReturnType<typeof katalogLayout>["layout"], optionen: Record<string, string>) {
  if (mitRandspalte(letterhead, layout, optionen)) return {};
  const options = letterhead.options ?? DEFAULT_OPTIONS;
  const raender = briefpapierRaender(options);
  return { ...(raender ? { marginLeft: raender.links, marginRight: raender.rechts } : {}), ...blattRaender(options.blatt) };
}

/** Daten für die Vorlage mit dem Briefkopf: Akzentfarbe und passende Grautöne immer, das Logo als Dateiname neben der Vorlage */
export function templateInputs(data: object, letterhead: Letterhead): object {
  const { logo, background, backgroundNext, options = DEFAULT_OPTIONS } = letterhead;
  const { layout, optionen } = katalogLayout(letterhead);
  const size = logoMasse(options.logoSize, options.blatt);
  // Ein eigenes Layout, das sich selbst beschreibt (#1472), nennt Stellen und Optionen wie der Katalog
  const eigenes = letterhead.eigenesLayout;
  const wahl = eigenes ? layoutOptionen(eigenes.angabe, eigenes.optionen) : optionen;
  const stelle = logoStelle(eigenes?.angabe ?? layout, wahl, options.logoPosition);
  const look = {
    logoHeight: size.height,
    logoWidth: size.width,
    logoLeft: stelle === "links",
    logoPosition: stelle,
    ...(options.blatt?.logoAnschrift && !mitRandspalte(letterhead, layout, optionen) ? { logoPlace: options.blatt.logoAnschrift } : {}),
    foldMarks: options.foldMarks,
    backgroundPages: options.backgroundPages,
    ...eigeneRaender(letterhead, layout, optionen),
    ...blattLook(options.blatt),
    legalPosition: legalPosition(letterhead, layout, optionen),
    // Ältere gespeicherte Gestaltung kennt die Wahl nicht (#2046)
    footerAlign: options.footerAlign ?? "oben",
    // Feldvertrag: leer bei eigenen Layouts, die keine Optionen nennen; die tragen kein eingebautes Layout im Briefkopf (withCustomLayout)
    options: letterhead.layout || eigenes ? wahl : {},
  };
  // „Wie im Layout“: Schrift und Akzentfarbe aus den Vorgaben des Layouts, eine eigene Wahl gilt immer
  const vorgaben = layoutVorgaben(layout, optionen);
  const font = options.font === "layout" ? vorgaben.font : options.font;
  const accent = letterhead.options?.accentFromLayout ? vorgaben.accent : (letterhead.accent ?? DEFAULT_ACCENT);
  const { regular, medium, semibold } = LETTERHEAD_FONTS[font];
  return {
    ...mitGruppen(mitAbsenderwahl(data, letterhead)),
    ...folgekopfZeile(data, options.blatt),
    accent,
    palette: accentPalette(accent),
    look,
    font: { regular, medium, semibold },
    ...(logo ? { logo: `logo.${logo.format}` } : {}),
    ...(background ? { background: `briefpapier.${background.format}` } : {}),
    ...(backgroundNext ? { backgroundNext: `briefpapier-folge.${backgroundNext.format}` } : {}),
  };
}

import { TABELLEN_SPALTEN } from "@haben/core";
import { z } from "zod";
import { flag, text } from "../layout-schema-text.ts";

/* Felder des Vertrags aus den Feinheiten des Blatts (blatt-eingaben.ts und spalten.ts); layout-schema.ts setzt sie ein */

const mm = (beschreibung: string) => z.number().optional().describe(beschreibung);

const schrift = z
  .strictObject({
    size: z.number().describe("Schriftgröße in Prozent der Größe im Layout, 80 bis 130"),
    weight: z.enum(["layout", "normal", "fett"]).describe("Schnitt; „layout“, wie das Layout ihn vorsieht"),
  })
  .optional();

export const followHeader = text("Zeile über dem Text jeder Folgeseite, z. B. „Rechnung 2026-001 · Muster GmbH“; fehlt, wenn abgewählt").optional();

export const backgroundNext = text(
  "PNG-Dateiname neben der Vorlage für die Folgeseiten, wenn das PDF-Briefpapier dort eine eigene Seite hat; nur in der Vorschau, am PDF fehlt es wie background",
).optional();

export const blattLookFelder = {
  keepRows: flag("Eine Position nicht über zwei Seiten umbrechen, solange sie auf eine passt").optional(),
  pageNumber: z.enum(["mitte", "aus"]).optional().describe("Stelle der Seitenzahl: „mitte“ oder „aus“; fehlt bei rechts"),
  marginTop: mm("Oberer Rand der Folgeseiten in mm von der Blattkante neben dem Briefpapier; fehlt sonst (üblich sind 20)"),
  contentTop: mm("Beginn des Betreffs auf der ersten Seite in mm von der Blattkante neben dem Briefpapier; fehlt sonst (üblich sind 98,46)"),
  marginBottom: mm("Unterer Rand der ersten Seite in mm neben dem Briefpapier; fehlt sonst (üblich sind 34)"),
  marginBottomNext: mm("Unterer Rand der Folgeseiten in mm, nie mehr als look.marginBottom; fehlt wie dieser"),
  addressLeft: mm("Linke Kante der Anschrift in mm von der Blattkante, wenn sie verschoben ist; fehlt sonst (25)"),
  addressTop: mm("Oberkante des Anschriftfelds in mm von der Blattkante, wenn es verschoben ist; fehlt sonst (45)"),
  type: z
    .strictObject({
      text: schrift.describe("Einleitung, Zahlung und Schluss"),
      heading: schrift.describe("Überschrift"),
      table: schrift.describe("Positionen, auf der Mahnung die gemahnten Rechnungen"),
      totals: schrift.describe("Summen"),
    })
    .optional()
    .describe("Eigene Schriftgröße und eigener Schnitt je Bereich; ein Bereich ohne eigene Wahl fehlt"),
};

export const spaltenKoepfe = {
  gtin: text("Kopf der Spalte GTIN").optional(),
  discount: text("Kopf der Spalte Rabatt").optional(),
};

export const spaltenZeile = {
  gtin: text("GTIN des Artikels, leer ohne; fehlt, wenn die Spalte aus ist oder keine Position eine hat").optional(),
  discountShort: text("Rabatt der Position für eine eigene Spalte, z. B. „10 %“, leer ohne; fehlt ohne diese Spalte. discount nennt ihn als Satz").optional(),
  carry: text(
    "Übertrag: Summe der Beträge bis einschließlich dieser Position, auch ausgeblendeter; fehlt, wenn abgewählt, bei einer einzigen Position und auf dem Lieferschein",
  ).optional(),
};

export const tableColumns = z
  .array(z.strictObject({ key: z.enum(TABELLEN_SPALTEN).describe("Name der Spalte wie in labels.columns"), label: text("Kopf der Spalte") }))
  .optional()
  .describe(
    "Spalten der Positionen in der gewählten Reihenfolge, nur die gezeigten; „pos“ steht zuerst, „net“ zuletzt. Den Steuersatz (vat) trägt lines[].rate",
  );

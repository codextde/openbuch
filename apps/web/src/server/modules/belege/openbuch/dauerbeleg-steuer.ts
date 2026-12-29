import type { Cents } from "@haben/core";
import { DocumentError } from "../document-error.ts";

/** So beginnt der Dateiname eines Eigenbelegs zum Dauerbeleg; daran erkennt OpenBuch ihn wieder */
export const EIGENBELEG_ANFANG = "Eigenbeleg Dauerbeleg";

/** Eine Vorlage, deren Dokument ein Eigenbeleg ist, trägt keine Vorsteuer: Sie braucht eine Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG) */
export function pruefeEigenbelegSteuer(filename: string | null, v: { taxShown: boolean; kleinbetrag: boolean; amounts: readonly { tax: Cents }[] }): void {
  if (!filename?.startsWith(EIGENBELEG_ANFANG) || !(v.taxShown || v.kleinbetrag || v.amounts.some((a) => a.tax !== 0))) return;
  throw new DocumentError(
    "Ein Eigenbeleg berechtigt nicht zum Vorsteuerabzug. Stell „Umsatzsteuer im Dokument“ auf „Nicht ausgewiesen“ oder lade den Vertrag hoch.",
  );
}

import { formatEuro } from "@haben/core";
import { formatDateTime } from "../../lib/format.ts";

/** Guthaben, das der Anbieter beim letzten Abruf nannte, zum Vergleich mit dem Konto in OpenBuch; leer ohne */
export function guthabenText(anbieter: string, karte: { guthaben: { betrag: number; am: string } | null; inOpenBuch: number | null } | null): string {
  if (!karte?.guthaben) return "";
  const { betrag, am } = karte.guthaben;
  const dort = ` Guthaben laut ${anbieter} am ${formatDateTime(am)}: ${formatEuro(betrag)}.`;
  if (karte.inOpenBuch === null) return dort;
  if (karte.inOpenBuch === betrag) return `${dort} OpenBuch kommt auf denselben Stand.`;
  return `${dort} OpenBuch kommt auf ${formatEuro(karte.inOpenBuch)}; noch nicht abgeschlossene Zahlungen können das erklären.`;
}

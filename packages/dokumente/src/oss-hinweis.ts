import { landName, ossLand } from "@haben/core";
import type { Language } from "./i18n.ts";
import type { InvoiceDocument } from "./types.ts";

type OssBeleg = Pick<InvoiceDocument, "taxTreatment" | "foreignPlace" | "language">;

const landText = (doc: OssBeleg): string | null => {
  const land = ossLand(doc.taxTreatment ?? "regulaer", doc.foreignPlace && { foreignPlace: doc.foreignPlace });
  return land && landName(land, doc.language ?? "de");
};

const HINWEIS: Record<Language, (land: string) => string> = {
  de: (land) => `Ausgewiesen ist die Umsatzsteuer für ${land}; sie wird über den One-Stop-Shop erklärt (§ 18j UStG).`,
  en: (land) => `The VAT shown is the VAT of ${land}, declared through the EU One-Stop-Shop (§ 18j UStG).`,
};

/** Wessen Umsatzsteuer der Beleg ausweist, auf dem Blatt und in der E-Rechnung (BT-22); null ohne One-Stop-Shop */
export function ossHinweis(doc: OssBeleg): string | null {
  const land = landText(doc);
  return land && HINWEIS[doc.language ?? "de"](land);
}

/** Satz mit dem Land davor, „Frankreich 20 %“, wenn die Steuer des Ziellands ausgewiesen ist */
export function mitZielland(doc: OssBeleg, rate: string): string {
  const land = landText(doc);
  return land ? `${land} ${rate}` : rate;
}

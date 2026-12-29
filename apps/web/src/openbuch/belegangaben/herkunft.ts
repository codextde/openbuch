import { standardFuerProfil } from "../../lib/standard-texte.ts";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";

type Stand = Pick<InvoiceEditorModel, "initial" | "intro" | "letterheadProfileId" | "markenprofile" | "quote" | "textBlocks">;

/** Woher die Einleitung einer Rechnung aus einem Angebot kommt (texte-fortfuehren.ts); null, sobald sie jemand geändert hat */
export function einleitungHinweis({ initial, intro, letterheadProfileId, markenprofile, quote, textBlocks }: Stand): string | null {
  const angebot = initial.fromQuote;
  if (quote || !angebot || !intro.trim()) return null;
  const nummer = `Angebot ${angebot.number ?? ""}`.trim();
  const profil = letterheadProfileId || (markenprofile.find((p) => p.isDefault)?.id ?? null);
  if (intro === standardFuerProfil(textBlocks, "rechnung", profil).kopf) return `Dein Standardtext für Rechnungen, statt der Einleitung aus ${nummer}.`;
  return intro === angebot.intro ? `Übernommen aus ${nummer}.` : null;
}

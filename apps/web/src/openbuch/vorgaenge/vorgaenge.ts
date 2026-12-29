import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";

type Stand = Pick<InvoiceEditorModel, "contactId" | "initialId" | "kind" | "lines" | "variant">;

/** Nur solange die neue Rechnung leer ist: Übernehmen legt einen eigenen Entwurf an und lässt diesen liegen */
export const zeigtVorgaenge = ({ contactId, initialId, kind, lines, variant }: Stand): boolean =>
  kind === "rechnung" && !initialId && variant === null && contactId !== "" && lines.every((line) => !line.description.trim() && !line.unitPrice.trim());

const GENANNT = 4;

/** „LS-1, LS-2 und 3 weitere“ */
export function aufzaehlung(nummern: readonly string[]): string {
  const weitere = nummern.length - GENANNT;
  return weitere > 0 ? `${nummern.slice(0, GENANNT).join(", ")} und ${weitere} weitere` : nummern.join(", ");
}

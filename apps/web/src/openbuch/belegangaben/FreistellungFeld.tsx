import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { freistellungHinweis } from "./freistellung-hinweis.ts";

const hinweisZum = ({ hasIssueDate, issueDate, dueDate, vorgaben }: InvoiceEditorModel) =>
  freistellungHinweis(vorgaben.freistellungen, issueDate, (hasIssueDate && dueDate) || null);

/** Freistellungsbescheinigung (§ 48b EStG) auf der Rechnung nennen und beilegen; nur, wer eine hinterlegt hat, sieht das Feld */
export function FreistellungFeld({ editor }: { editor: InvoiceEditorModel }) {
  const { angaben, kind, setAngaben, touch, vorgaben } = editor;
  if (kind !== "rechnung" || (vorgaben.freistellungen.length === 0 && !angaben.exemptionNote)) return null;
  const { art, text } = hinweisZum(editor);
  return (
    <div className="checkbox-hinted" style={{ gridColumn: "1 / -1" }}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={angaben.exemptionNote}
          aria-describedby="freistellung-hinweis"
          onChange={(e) => touch(setAngaben)({ ...angaben, exemptionNote: e.target.checked })}
        />
        Freistellungsbescheinigung beilegen (Bau)
      </label>
      <span id="freistellung-hinweis" className={art === "fehlt" && angaben.exemptionNote ? "field-error" : "field-hint"}>
        {text}
      </span>
    </div>
  );
}

/** Rückfrage vor dem Festschreiben: Die Bescheinigung läuft ab, bevor der Kunde zahlen muss */
export function FreistellungVorFestschreiben({ editor }: { editor: InvoiceEditorModel }) {
  if (editor.kind !== "rechnung" || !editor.angaben.exemptionNote) return null;
  const { art, text } = hinweisZum(editor);
  return art === "warnung" ? (
    <div className="banner banner-warn" role="status">
      Freistellungsbescheinigung: {text}
    </div>
  ) : null;
}

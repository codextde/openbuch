import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { formatDate } from "../../lib/format.ts";

/** Freistellungsbescheinigung (§ 48b EStG) auf der Rechnung nennen und beilegen; nur, wer eine hinterlegt hat, sieht das Feld */
export function FreistellungFeld({ editor }: { editor: InvoiceEditorModel }) {
  const { angaben, issueDate, kind, setAngaben, touch, vorgaben } = editor;
  if (kind !== "rechnung" || (vorgaben.freistellungen.length === 0 && !angaben.exemptionNote)) return null;
  const gueltig = vorgaben.freistellungen.find((f) => f.validFrom <= issueDate && issueDate <= f.validTo);
  const fehlt = angaben.exemptionNote && issueDate !== "" && !gueltig;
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
      <span id="freistellung-hinweis" className={fehlt ? "field-error" : "field-hint"}>
        {fehlt
          ? `Am ${formatDate(issueDate)} gilt keine. Hinterleg eine neue unter Einstellungen › Rechnungen.`
          : `Dein Kunde zahlt dann ohne 15 % Steuerabzug${gueltig ? `; sie gilt bis ${formatDate(gueltig.validTo)}` : ""}.`}
      </span>
    </div>
  );
}

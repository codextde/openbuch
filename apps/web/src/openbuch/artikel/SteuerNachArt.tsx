import { TAX_TREATMENTS } from "@haben/core";
import { EMPTY_DETAILS, exclusionReason } from "../../components/OutgoingTaxFields.tsx";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { behandlungNachArt } from "./steuer-nach-art.ts";

/** Leiser Vorschlag unter der Umsatzsteuer, wenn Ware wie eine Leistung behandelt wird oder umgekehrt */
export function SteuerNachArt({ editor }: { editor: InvoiceEditorModel }) {
  const { articles, chooseExemptionReason, chooseTaxDetails, chooseTreatment, editable, lines, taxDetails, taxTreatment } = editor;
  const { kleinunternehmer, kleinunternehmerAmLeistungstag } = editor;
  const vorschlag = editable ? behandlungNachArt(taxTreatment, lines, articles) : null;
  // Was die Kleinunternehmerregelung der Firma ausschließt, ist kein Vorschlag
  if (!vorschlag || exclusionReason(vorschlag.behandlung, kleinunternehmer, kleinunternehmerAmLeistungstag)) return null;
  const { art, behandlung } = vorschlag;
  const umstellen = () => {
    chooseTreatment(behandlung);
    chooseExemptionReason("");
    // Wie bei der Auswahl von Hand: Die neue Behandlung braucht ihre eigene Zuordnung
    chooseTaxDetails({ ...(taxDetails ?? EMPTY_DETAILS), exemption: null, ancillary: null, foreignPlace: null });
  };
  return (
    <div className="banner banner-info" style={{ gridColumn: "1 / -1" }}>
      Die Positionen sind {art === "produkt" ? "Produkte" : "Dienstleistungen"}. Dafür passt meist „{TAX_TREATMENTS[behandlung].kurz}“.{" "}
      <button type="button" className="link-button" onClick={umstellen}>
        Umstellen
      </button>
    </div>
  );
}

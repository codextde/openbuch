import { formatEuro } from "@haben/core";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { formatDate } from "../../lib/format.ts";
import { einbehaltVorschlag } from "./einbehalt.ts";

/** Sicherheitseinbehalt: Teil der Rechnung, den der Kunde erst nach der Frist für Mängel zahlt */
export function EinbehaltFeld({ editor }: { editor: InvoiceEditorModel }) {
  const { dueDate, einbehalt, einbehaltMoeglich, einbehaltStand, error, issueDate, previewGross, serviceFrom, serviceTo, setEinbehalt, touch } = editor;
  if (!einbehaltMoeglich && !einbehalt) return null;
  const setze = touch(setEinbehalt);
  const betrag = einbehaltStand.extras.retentionAmount;
  return (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8, gridColumn: "1 / -1" }}>
      <legend className="sr-only">Sicherheitseinbehalt</legend>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={einbehalt !== null}
          onChange={(e) => setze(e.target.checked ? einbehaltVorschlag(serviceTo || serviceFrom || issueDate) : null)}
        />
        Sicherheitseinbehalt (Bau)
      </label>
      {einbehalt && (
        <>
          <div className="form-grid">
            <Field label="Höhe" hint="Satz auf die ganze Leistung oder ein Betrag" error={error("einbehaltHoehe")}>
              {(control) => (
                <input
                  {...control}
                  inputMode="decimal"
                  value={einbehalt.hoehe}
                  placeholder="5 %"
                  onChange={(e) => setze({ ...einbehalt, hoehe: e.target.value })}
                />
              )}
            </Field>
            <Field label="Fällig am" hint="Oft fünf Jahre nach der Abnahme, nach VOB/B vier" error={error("einbehaltFaellig")}>
              {(control) => <DatumFeld {...control} name="retentionDue" value={einbehalt.faellig} onChange={(faellig) => setze({ ...einbehalt, faellig })} />}
            </Field>
          </div>
          {betrag !== null && betrag > 0 && dueDate && (
            <p className="small muted" style={{ margin: 0 }}>
              {previewGross === betrag
                ? `Mehr ist nicht offen: Die ganzen ${formatEuro(betrag)} zahlt der Kunde erst am Tag des Einbehalts.`
                : `Einbehalten: ${formatEuro(betrag)}. Bis ${formatDate(dueDate)} zu zahlen: ${formatEuro(previewGross - betrag)}.`}{" "}
              Die Umsatzsteuer bleibt voll fällig.
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

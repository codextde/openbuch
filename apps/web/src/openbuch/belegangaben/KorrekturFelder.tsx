import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { GrundDrucken, StornoGrundFeld } from "../protokoll/StornoGrund.tsx";
import type { Belegangaben } from "./vorgaben.ts";

type Betroffene = NonNullable<Belegangaben["concerns"]>;

/** Rechnungen, die eine Korrektur ohne Rechnung in den Büchern betrifft; ohne sie nennt sie der Zeitraum (§ 31 Abs. 5 UStDV) */
export function BetroffeneRechnungen({ value, error, onChange }: { value: Betroffene; error?: string | undefined; onChange: (value: Betroffene) => void }) {
  const setze = (index: number, teil: Partial<Betroffene[number]>) => onChange(value.map((r, i) => (i === index ? { ...r, ...teil } : r)));
  return (
    <FieldGroup
      id="betroffene-rechnungen"
      label="Betrifft die Rechnungen (optional)"
      hint={
        value.length === 0
          ? "Der Kunde muss erkennen, welche Rechnungen gemindert sind. Ohne Nummern steht nur der Zeitraum auf dem Beleg, das reicht bei einem vereinbarten Jahresbonus."
          : undefined
      }
      error={error}
      style={{ gridColumn: "1 / -1" }}
    >
      <div className="stack" style={{ gap: 8 }}>
        {value.map((rechnung, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Die Zeilen haben keine eigene Kennung und werden nicht umsortiert
          <div key={index} className="form-row cols-3" style={{ alignItems: "end" }}>
            <Field label={`Nummer ${index + 1}`}>
              {(control) => <input {...control} value={rechnung.number} maxLength={50} onChange={(e) => setze(index, { number: e.target.value })} />}
            </Field>
            <Field label={`Datum ${index + 1}`}>
              {(control) => <DatumFeld {...control} value={rechnung.issueDate} onChange={(issueDate) => setze(index, { issueDate })} />}
            </Field>
            <button type="button" className="btn" onClick={() => onChange(value.filter((_, i) => i !== index))}>
              Entfernen
            </button>
          </div>
        ))}
        {value.length < 50 && (
          <div className="actions">
            <button type="button" className="btn btn-sm" onClick={() => onChange([...value, { number: "", issueDate: "" }])}>
              Rechnung nennen
            </button>
          </div>
        )}
      </div>
    </FieldGroup>
  );
}

/** Grund und Bezug im Editor einer Korrektur */
export function KorrekturFelder({ editor }: { editor: InvoiceEditorModel }) {
  const { angaben, corrects, error, setAngaben, touch } = editor;
  const setze = (teil: Partial<Belegangaben>) => touch(setAngaben)({ ...angaben, ...teil });
  return (
    <div className="stack">
      <StornoGrundFeld art="korrektur" wert={angaben.reason ?? ""} onChange={(reason) => setze({ reason: reason || null })} />
      <GrundDrucken checked={angaben.reasonPrinted} disabled={!angaben.reason} onChange={(reasonPrinted) => setze({ reasonPrinted })} />
      {!corrects && (
        <BetroffeneRechnungen
          value={angaben.concerns ?? []}
          error={error("concerns")}
          onChange={(concerns) => setze({ concerns: concerns.length > 0 ? concerns : null })}
        />
      )}
    </div>
  );
}

export const korrekturKurz = ({ reason, concerns }: Pick<Belegangaben, "reason" | "concerns">): string =>
  [reason, concerns?.length ? (concerns.length === 1 ? concerns[0]!.number : `${concerns.length} Rechnungen`) : ""].filter(Boolean).join(", ");

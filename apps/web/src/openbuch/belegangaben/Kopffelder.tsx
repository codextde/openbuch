import { nenntLeistung } from "@haben/core";
import { useId } from "react";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { nenntRechnung, TITEL_VORSCHLAEGE } from "../../lib/belegtitel.ts";
import type { Belegangaben } from "./vorgaben.ts";

const TITEL_MAX = 60;

/** Eigener Titel mit Vorschlägen; `standard` ist der übliche der Belegart */
export function TitelFeld({
  art,
  standard,
  value,
  error,
  disabled = false,
  onChange,
}: {
  art: keyof typeof TITEL_VORSCHLAEGE;
  standard: string;
  value: string;
  error?: string | undefined;
  disabled?: boolean;
  onChange: (titel: string) => void;
}) {
  const liste = useId();
  const ohneArt = art === "rechnung" && value.trim() !== "" && !nenntRechnung(value);
  return (
    <Field
      label="Titel (optional)"
      error={error}
      hint={
        ohneArt
          ? `Darunter steht zusätzlich „${standard}“, damit der Beleg als Rechnung erkennbar bleibt.`
          : art === "lieferschein" && nenntLeistung(value)
            ? "Das Lieferdatum heißt auf dem Beleg damit „Leistungsdatum“. Nummernkreis und Belegart ändert ein Titel nicht."
            : `Leer steht „${standard}“ auf dem Beleg. Nummernkreis und Belegart ändert ein Titel nicht.`
      }
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => (
        <>
          <input
            {...control}
            name="title"
            list={liste}
            value={value}
            maxLength={TITEL_MAX}
            disabled={disabled}
            autoComplete="off"
            placeholder={standard}
            onChange={(e) => onChange(e.target.value)}
          />
          <datalist id={liste}>
            {TITEL_VORSCHLAEGE[art].map((titel) => (
              <option key={titel} value={titel} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  );
}

const DATUMSARTEN = [
  { value: "", label: "Leistung", description: "„Leistungsdatum“ oder „Leistungszeitraum“" },
  { value: "lieferung", label: "Lieferung", description: "„Lieferdatum“ oder „Lieferzeitraum“" },
];
/** § 14 Abs. 4 Nr. 6 UStG verlangt den Zeitpunkt auch dann, wenn er der Tag der Rechnung ist; der Hinweis genügt (Abschn. 14.5 Abs. 16 UStAE) */
const WIE_RECHNUNG = { value: "rechnungsdatum", label: "Wie Rechnungsdatum", description: "Hinweis statt eines eigenen Datums" };

/** Wie der Tag oder Zeitraum der Leistung auf dem Beleg heißt; steht neben „Leistung von“ und „Leistung bis“ */
export function DatumsartWahl({
  value,
  options = DATUMSARTEN,
  onChange,
}: {
  value: Belegangaben["dateKind"];
  options?: typeof DATUMSARTEN;
  onChange: (wahl: Belegangaben["dateKind"]) => void;
}) {
  return (
    <Field label="Heißt auf dem Beleg" className="ek-datum">
      {(control) => (
        <Select {...control} name="dateKind" value={value ?? ""} options={options} onChange={(wahl) => onChange((wahl || null) as Belegangaben["dateKind"])} />
      )}
    </Field>
  );
}

export function DatumsartFeld({ editor }: { editor: InvoiceEditorModel }) {
  const { angaben, quote, serviceFrom, serviceTo, setAngaben, setServiceFrom, setServiceTo, touch } = editor;
  const mitDatum = Boolean(serviceFrom || serviceTo);
  // Ohne Datum steht im Angebot nichts, was heißen könnte
  if (quote && !mitDatum) return null;
  const gewaehlt = angaben.dateKind === "rechnungsdatum" && mitDatum ? null : angaben.dateKind;
  return (
    <DatumsartWahl
      value={gewaehlt}
      options={quote ? DATUMSARTEN : [...DATUMSARTEN, WIE_RECHNUNG]}
      onChange={(dateKind) => {
        touch(setAngaben)({ ...angaben, dateKind });
        if (dateKind !== "rechnungsdatum") return;
        setServiceFrom("");
        setServiceTo("");
      }}
    />
  );
}

/** Titel im Abschnitt „Dokument“; Storno und Korrektur heißen immer so */
export function EditorTitel({ editor }: { editor: InvoiceEditorModel }) {
  const { angaben, editable, error, kind, quote, setAngaben, standardTitel, touch } = editor;
  if (kind !== "rechnung" && !quote) return null;
  return (
    <TitelFeld
      art={quote ? "angebot" : "rechnung"}
      standard={standardTitel}
      value={angaben.title ?? ""}
      error={error("title")}
      disabled={!editable}
      onChange={(title) => touch(setAngaben)({ ...angaben, title: title || null })}
    />
  );
}

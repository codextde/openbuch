import { type BasisPoints, type Cents, formatCurrency, parseDiscount } from "@haben/core";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";

export type Anteil = { kind: "prozent"; value: BasisPoints } | { kind: "betrag"; value: Cents };

/** Abschlag ohne Zahlungsplan: ein Prozentsatz des Auftrags oder ein Betrag */
export function AbschlagFormular({
  offen,
  currency,
  betragsart,
  busy,
  onCreate,
  onCancel,
}: {
  /** Was vom Auftrag noch nicht in Abschlägen berechnet ist, brutto */
  offen: Cents;
  currency: string;
  /** „netto“, „brutto“ oder leer ohne Umsatzsteuer: So liest der Server einen Betrag */
  betragsart: string;
  busy: boolean;
  onCreate: (share: Anteil) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const share = parseDiscount(text);
  const gueltig = share !== null && share !== "ungültig";
  const { form, error, check } = useSubmitCheck({ hoehe: gueltig ? null : "Gib einen Prozentsatz bis 100 % oder einen Betrag ein." });
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (check() && gueltig) onCreate(share);
  }
  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="stack" style={{ gap: 12 }}>
      <Field
        label="Höhe des Abschlags"
        error={error("hoehe")}
        hint={`Prozent des Auftrags oder Betrag${betragsart ? ` ${betragsart}` : ""}. Noch nicht berechnet: ${formatCurrency(offen, currency)}${betragsart ? " brutto" : ""}.`}
      >
        {(control) => (
          <input {...control} autoFocus inputMode="decimal" value={text} placeholder="30 % oder 3.000,00" onChange={(e) => setText(e.target.value)} />
        )}
      </Field>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Abschlagsrechnung erstellen
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

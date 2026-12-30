import type { Belegbedingung } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import { useRecht } from "../rechte/use-recht.tsx";
import { zielKurz } from "./kurz.ts";
import { type Belegvorgaben, ohneStandard } from "./vorgaben.ts";
import { ZahlungsbedingungDialog } from "./ZahlungsbedingungDialog.tsx";

const OHNE = "";
/** Vom Beleg übernommen und nicht mehr in der Auswahl: archiviert, inzwischen geändert oder in diesem Dialog angelegt */
const VOM_BELEG = "beleg";

/**
 * Auswahl der Zahlungsbedingung. `ohne` heißt der Fall ohne Namen: auf der Rechnung gelten dann die Felder darunter, auf dem
 * Angebot steht nichts dazu.
 */
export function BedingungFeld({
  bedingungen,
  value,
  ohne,
  hint,
  error,
  disabled = false,
  onChange,
}: {
  bedingungen: Belegvorgaben["bedingungen"];
  value: Belegbedingung | null;
  ohne: { label: string; description: string };
  hint?: string;
  error?: string | undefined;
  disabled?: boolean;
  onChange: (bedingung: Belegbedingung | null) => void;
}) {
  const darfAnlegen = useRecht("einstellungen");
  const [anlegen, setAnlegen] = useState(false);
  const ausListe =
    value && bedingungen.find((b) => b.id === value.id && zielKurz(b) === zielKurz(value) && b.textDe === value.textDe && b.textEn === value.textEn);
  const optionen = [
    { value: OHNE, ...ohne },
    ...(value && !ausListe ? [{ value: VOM_BELEG, label: value.name || zielKurz(value), description: zielKurz(value) }] : []),
    ...bedingungen.map((b) => ({ value: b.id!, label: b.name, description: zielKurz(b) })),
  ];
  return (
    <>
      <Field label="Zahlungsbedingung" hint={hint} error={error} style={{ gridColumn: "1 / -1" }}>
        {(control) => (
          <Select
            {...control}
            name="paymentTerm"
            value={ausListe?.id ?? (value ? VOM_BELEG : OHNE)}
            options={optionen}
            disabled={disabled}
            actions={darfAnlegen ? [{ key: "neu", label: "Neue Zahlungsbedingung", icon: "plus", run: () => setAnlegen(true) }] : []}
            onChange={(wahl) => {
              if (wahl === VOM_BELEG) return;
              const gewaehlt = bedingungen.find((b) => b.id === wahl);
              onChange(gewaehlt ? ohneStandard(gewaehlt) : null);
            }}
          />
        )}
      </Field>
      {anlegen && (
        <ZahlungsbedingungDialog
          bedingung={null}
          onClose={() => setAnlegen(false)}
          onSaved={(gespeichert) => {
            setAnlegen(false);
            onChange(gespeichert);
          }}
        />
      )}
    </>
  );
}

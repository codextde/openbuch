import { type Belegbedingung, geltendeBedingung, type Mahnplan, PRICE_MODES, type SkontoStufe } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { BedingungFeld } from "./BedingungFeld.tsx";
import type { Belegvorgaben, Kundenvorgabe } from "./vorgaben.ts";

export interface KontaktBelegvorgabenDaten extends Omit<Belegvorgaben, "kunden"> {
  /** null = noch kein Kontakt oder nichts abweichend */
  kunde: Kundenvorgabe | null;
  /** Eigener Mahnplan; fehlt, solange der Kontakt nicht angelegt ist */
  mahnplan?: { contactId: string; plan: Mahnplan | null } | null;
}

const PREISE = { netto: "netto", brutto: "brutto, mit Umsatzsteuer" } as const;

/** Name des versteckten Felds, in dem die Wahl mit dem Kontaktformular abgeht (belegvorgabenAus) */
const FELD = "belegvorgaben";

const OHNE: Kundenvorgabe = { paymentTermId: null, priceMode: null, noGiroCode: false, noPaymentLink: false };

export function belegvorgabenAus(form: FormData): Kundenvorgabe | undefined {
  const wert = form.get(FELD);
  return typeof wert === "string" ? (JSON.parse(wert) as Kundenvorgabe) : undefined;
}

/**
 * Womit neue Belege an diesen Kunden beginnen: Zahlungsbedingung, netto oder brutto und die QR-Codes. Die Bedingung füllt
 * Zahlungsziel und Skonto darunter; wer dort etwas anderes einträgt, löst sie, wie am Beleg.
 */
export function KontaktBelegvorgaben({
  daten,
  zahlungsziel,
  skonto,
  onBedingung,
  onGeaendert,
}: {
  daten: KontaktBelegvorgabenDaten;
  /** Stand der Felder darunter; null = wie in den Einstellungen */
  zahlungsziel: number | null;
  skonto: readonly SkontoStufe[] | null;
  onBedingung: (bedingung: Belegbedingung | null) => void;
  onGeaendert: (() => void) | undefined;
}) {
  const [bedingungen, setBedingungen] = useState(daten.bedingungen);
  const [wahl, setWahl] = useState<Kundenvorgabe>(daten.kunde ?? OHNE);
  const gewaehlt = bedingungen.find((b) => b.id === wahl.paymentTermId) ?? null;
  const bedingung = zahlungsziel === null || skonto === null ? null : geltendeBedingung(gewaehlt, { paymentTermDays: zahlungsziel, skonto: [...skonto] });
  const setze = (patch: Partial<Kundenvorgabe>) => {
    setWahl({ ...wahl, ...patch });
    onGeaendert?.();
  };
  return (
    <>
      <input type="hidden" name={FELD} value={JSON.stringify({ ...wahl, paymentTermId: bedingung?.id ?? null })} />
      <BedingungFeld
        bedingungen={bedingungen}
        value={bedingung}
        ohne={
          zahlungsziel === null && skonto === null
            ? { label: "wie in den Einstellungen", description: "Der Standard aus den Firmendaten." }
            : { label: "Eigene Angaben", description: "Zahlungsziel und Skonto gelten, wie sie darunter stehen." }
        }
        onChange={(neu) => {
          if (neu && !bedingungen.some((b) => b.id === neu.id)) setBedingungen([...bedingungen, { ...neu, isDefault: false }]);
          setze({ paymentTermId: neu?.id ?? null });
          onBedingung(neu);
        }}
      />
      <Field label="Preise auf Belegen" hint="Womit neue Rechnungen und Angebote an diesen Kunden beginnen.">
        {(control) => (
          <select {...control} value={wahl.priceMode ?? ""} onChange={(e) => setze({ priceMode: PRICE_MODES.find((m) => m === e.target.value) ?? null })}>
            <option value="">wie in den Einstellungen ({daten.priceMode})</option>
            {PRICE_MODES.map((m) => (
              <option key={m} value={m}>
                {PREISE[m]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <FieldGroup label="Bezahlen per QR-Code" hint="Auf neuen Rechnungen an diesen Kunden.">
        <div className="stack" style={{ gap: 0 }}>
          <label className="checkbox">
            <input type="checkbox" checked={!wahl.noGiroCode} onChange={(e) => setze({ noGiroCode: !e.target.checked })} />
            GiroCode für die Banking-App
          </label>
          {daten.zahlungslink && (
            <label className="checkbox">
              <input type="checkbox" checked={!wahl.noPaymentLink} onChange={(e) => setze({ noPaymentLink: !e.target.checked })} />
              Zahlungslink aus den Firmendaten
            </label>
          )}
        </div>
      </FieldGroup>
    </>
  );
}

import { type BelegEmpfaenger, plzProblem, ustIdEingabeProblem } from "@haben/core";
import type { ReactNode } from "react";
import { empfaengerAusAnschrift, fuerRechnung, gleicherEmpfaenger, type WeitereAnschrift } from "../../lib/empfaenger.ts";
import { land as installationsland } from "../../lib/land.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { useVertrieb } from "../../lib/use-rolle.tsx";
import { anschriftWerte, anschriftZeile } from "../DeliveryAddressFields.tsx";
import { Field } from "../Field.tsx";
import { LandCombobox } from "../LandCombobox.tsx";
import { Select } from "../Select.tsx";

/*
 * Unter „Kunde“ im Beleg-Editor: beim Einmalkunden die Felder des Empfängers, sonst die Wahl zwischen der Anschrift am Kontakt
 * und seinen weiteren Rechnungsanschriften. Hat der Kunde keine, steht hier nichts.
 */

export const LEERER_EMPFAENGER: BelegEmpfaenger = {
  name: "",
  adresszusatz: "",
  strasse: "",
  plz: "",
  ort: "",
  land: installationsland.inland,
  email: "",
  ustId: "",
  gln: "",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Fehler vor dem Speichern, je Feld ein Satz; ohne Empfänger keine */
export function empfaengerFehler(empfaenger: BelegEmpfaenger | null) {
  const { name, land, plz, email, ustId } = empfaenger ?? { ...LEERER_EMPFAENGER, name: "-" };
  return {
    empfaengerName: name.trim() ? null : "Trag ein, an wen der Beleg geht.",
    empfaengerPlz: plz.trim() ? plzProblem(land, plz) : null,
    empfaengerEmail: email?.trim() && !EMAIL.test(email.trim()) ? "Die E-Mail-Adresse ist ungültig." : null,
    empfaengerUstId: ustId?.trim() ? ustIdEingabeProblem(ustId) : null,
  };
}

/** Empfänger zur Auswahl „Rechnungsanschrift“; eine andere Anschrift beginnt leer, sonst bliebe es bei der gespeicherten */
export function empfaengerZurWahl(wahl: string, anschriften: readonly WeitereAnschrift[]): BelegEmpfaenger | null {
  if (wahl === "kontakt") return null;
  return wahl === "frei" ? LEERER_EMPFAENGER : empfaengerAusAnschrift(anschriften[Number(wahl)]!);
}

interface Props {
  empfaenger: BelegEmpfaenger | null;
  onChange: (empfaenger: BelegEmpfaenger | null) => void;
  einmalkunde: boolean;
  anschriften: readonly WeitereAnschrift[];
  /** Anschrift am Kontakt, für die Zeile unter der Auswahl */
  kontaktZeile: string;
  error: (feld: string) => string | undefined;
  disabled: boolean;
  /** Dialog „Neuer Kunde“ mit diesen Angaben; „vertrieb“ legt keine Kontakte an (#607) */
  onAlsKontakt: () => void;
}

export function EmpfaengerFelder({ empfaenger, onChange, einmalkunde, anschriften, kontaktZeile, error, disabled, onAlsKontakt }: Props) {
  const vertrieb = useVertrieb();
  const pflegtKontakte = useRecht("kontakte");
  if (einmalkunde) {
    return (
      <Eingabe werte={empfaenger ?? LEERER_EMPFAENGER} onChange={onChange} error={error} disabled={disabled} mitUstId>
        {!vertrieb && pflegtKontakte && !disabled && (
          <button type="button" className="link-button small" onClick={onAlsKontakt}>
            Als Kontakt speichern
          </button>
        )}
      </Eingabe>
    );
  }
  const wahl = anschriften.filter(fuerRechnung);
  if (wahl.length === 0 && !empfaenger) return null;
  const gewaehlt = empfaenger ? wahl.findIndex((a) => gleicherEmpfaenger(empfaengerAusAnschrift(a), { ...LEERER_EMPFAENGER, ...empfaenger })) : -1;
  const wert = !empfaenger ? "kontakt" : gewaehlt >= 0 ? String(gewaehlt) : "frei";

  return (
    <>
      <Field
        label="Rechnungsanschrift"
        hint={wert === "kontakt" ? kontaktZeile : empfaenger && wert !== "frei" ? anschriftZeile(anschriftWerte(empfaenger)) : undefined}
        style={{ gridColumn: "1 / -1" }}
      >
        {(control) => (
          <Select
            {...control}
            value={wert}
            disabled={disabled}
            options={[
              { value: "kontakt", label: "Wie am Kontakt", description: kontaktZeile },
              ...wahl.map((a, i) => ({
                value: String(i),
                label: a.bezeichnung || a.name,
                description: [a.bezeichnung ? a.name : "", anschriftZeile(anschriftWerte(a)), a.vorgabe ? "Vorgabe" : ""].filter(Boolean).join(" · "),
              })),
              { value: "frei", label: "Andere Anschrift", description: "Nur für diesen Beleg" },
            ]}
            onChange={(neu) => onChange(neu === wert ? empfaenger : empfaengerZurWahl(neu, wahl))}
          />
        )}
      </Field>
      {wert === "frei" && <Eingabe werte={empfaenger!} onChange={onChange} error={error} disabled={disabled} />}
    </>
  );
}

function Eingabe({
  werte,
  onChange,
  error,
  disabled,
  mitUstId = false,
  children,
}: {
  werte: BelegEmpfaenger;
  onChange: (empfaenger: BelegEmpfaenger) => void;
  error: (feld: string) => string | undefined;
  disabled: boolean;
  mitUstId?: boolean;
  children?: ReactNode;
}) {
  const text = (key: Exclude<keyof BelegEmpfaenger, "land">) => ({
    value: werte[key] ?? "",
    onChange: (e: { target: { value: string } }) => onChange({ ...werte, [key]: e.target.value }),
    autoComplete: "off",
  });
  return (
    <fieldset
      className="fieldset-plain form-grid empfaenger-felder"
      disabled={disabled}
      style={{ gridColumn: "1 / -1" }}
      aria-label="Empfänger nur für diesen Beleg"
    >
      <Field label="Name oder Firma" error={error("empfaengerName")} style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} {...text("name")} name="empfaenger" maxLength={200} />}
      </Field>
      <Field label="Straße und Hausnummer" style={{ gridColumn: "1 / -1" }}>
        {(control) => <input {...control} {...text("strasse")} maxLength={200} />}
      </Field>
      <div className="form-row cols-address" style={{ gridColumn: "1 / -1" }}>
        <Field label="PLZ" error={error("empfaengerPlz")}>
          {(control) => <input {...control} {...text("plz")} maxLength={10} inputMode={werte.land === "DE" ? "numeric" : "text"} />}
        </Field>
        <Field label="Ort">{(control) => <input {...control} {...text("ort")} maxLength={100} />}</Field>
        <Field label="Land">
          {(control) => <LandCombobox {...control} name="empfaengerLand" value={werte.land} onChoose={(land) => onChange({ ...werte, land })} />}
        </Field>
      </div>
      <Field label="E-Mail (optional)" error={error("empfaengerEmail")} style={mitUstId ? undefined : { gridColumn: "1 / -1" }}>
        {(control) => <input {...control} {...text("email")} type="email" maxLength={200} />}
      </Field>
      {mitUstId && (
        <Field label="USt-IdNr. (optional)" error={error("empfaengerUstId")}>
          {(control) => <input {...control} {...text("ustId")} maxLength={20} className="mono" spellCheck={false} autoCapitalize="off" />}
        </Field>
      )}
      {children && <div style={{ gridColumn: "1 / -1" }}>{children}</div>}
    </fieldset>
  );
}

import { Field } from "../../components/Field.tsx";
import type { MarkenprofilOption } from "../../components/MarkenprofilWahl.tsx";
import { Select } from "../../components/Select.tsx";

/** Markenprofil von Auftragsbestätigung und Lieferschein wie im Rechnungseditor; erst ab dem zweiten Profil, leer = Standardprofil */
export function MarkenprofilFeld({ profile, value, onChange }: { profile: readonly MarkenprofilOption[]; value: string; onChange: (id: string) => void }) {
  if (profile.length < 2) return null;
  const standard = profile.find((p) => p.isDefault)?.id ?? "";
  return (
    <Field
      label="Markenprofil"
      hint="Gestaltung, Logo, Kontaktangaben, Texte und E-Mail-Absender, auch für Folgebelege. Vorgabe ist das Profil des Kunden."
      style={{ gridColumn: "1 / -1" }}
    >
      {(control) => (
        <Select
          {...control}
          name="letterheadProfileId"
          value={value || standard}
          options={profile.map((p) => ({ value: p.id, label: p.isDefault ? `${p.name} (Standard)` : p.name }))}
          onChange={(id) => onChange(id === standard ? "" : id)}
        />
      )}
    </Field>
  );
}

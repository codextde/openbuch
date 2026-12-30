import { GESELLSCHAFTER_ROLLEN, type GesellschafterRolle, isKommanditgesellschaft, type Rechtsform } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { LandCombobox } from "../../components/LandCombobox.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getGesellschafter, saveGesellschafterFn } from "../../server/functions/gesellschafter.ts";

export type Gesellschafter = Awaited<ReturnType<typeof getGesellschafter>>["gesellschafter"][number];
type Eingabe = Omit<Gesellschafter, "einlagen" | "number"> & { number: string };

const PERSONEN: Record<Gesellschafter["person"], string> = {
  natuerlich: "Natürliche Person",
  gesellschaft: "Personengesellschaft",
  koerperschaft: "Körperschaft, z. B. GmbH",
};

/** Vorgaben für einen neuen Gesellschafter mit der nächsten freien Nummer */
export function neuerGesellschafter(rechtsform: Rechtsform, vorhanden: readonly Gesellschafter[]): Gesellschafter {
  // In der KG ist der erste persönlich haftend, weitere sind meist Kommanditisten; bei der GmbH & Co. KG haftet die GmbH
  const role = isKommanditgesellschaft(rechtsform) && vorhanden.some((g) => g.role === "vollhafter") ? "teilhafter" : "vollhafter";
  return {
    number: Math.max(0, ...vorhanden.map((g) => g.number)) + 1,
    name: "",
    role,
    person: rechtsform === "gmbh_co_kg" && role === "vollhafter" ? "koerperschaft" : "natuerlich",
    street: "",
    postalCode: "",
    city: "",
    country: "DE",
    taxNumber: "",
    taxOffice: "",
    taxId: "",
    birthDate: null,
    enteredOn: null,
    leftOn: null,
    receivesNotices: vorhanden.length === 0,
    einlagen: [],
  };
}

export function GesellschafterDialog({
  vorgabe,
  neu,
  rechtsform,
  onClose,
  onDone,
}: {
  vorgabe: Gesellschafter;
  neu: boolean;
  rechtsform: Rechtsform;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveGesellschafterFn);
  const { busy, notice, run } = useAction();
  const { einlagen: _einlagen, ...angaben } = vorgabe;
  const [f, setF] = useState<Eingabe>({ ...angaben, number: String(vorgabe.number) });
  const setze = (teil: Partial<Eingabe>) => setF((bisher) => ({ ...bisher, ...teil }));
  const [weiteres, setWeiteres] = useState(false);
  const nummer = Number(f.number);
  const natuerlich = f.person === "natuerlich";
  const fehler = {
    number: Number.isInteger(nummer) && nummer >= 1 && nummer <= 9999 ? null : "Beteiligtennummer von 1 bis 9999.",
    name: f.name.trim() ? null : "Trag den Namen ein.",
    taxId: !natuerlich || /^(\d{11})?$/.test(f.taxId.replace(/\s/g, "")) ? null : "Die IdNr. hat 11 Ziffern.",
    leftOn: f.leftOn && f.enteredOn && f.leftOn < f.enteredOn ? "Der Austritt liegt vor dem Eintritt." : null,
  };
  const { form, error, check } = useSubmitCheck(fehler);
  const titel = neu ? "Neuer Gesellschafter" : `${vorgabe.name} bearbeiten`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (fehler.taxId || fehler.leftOn) setWeiteres(true);
    if (!check()) return;
    void run(async () => {
      const person = natuerlich ? {} : { birthDate: null, taxId: "" };
      await speichern({ data: { ...f, taxId: f.taxId.replace(/\s/g, ""), ...person, number: nummer, neu } });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <div className="form-row cols-2">
          <Field label={natuerlich ? "Name" : "Firma"} error={error("name")}>
            {(control) => <input {...control} value={f.name} maxLength={200} onChange={(e) => setze({ name: e.target.value })} />}
          </Field>
          <Field label="Beteiligtennummer" error={error("number")} hint="Wie in der Feststellungserklärung; bleibt über die Jahre gleich.">
            {(control) => (
              <input {...control} className="num" inputMode="numeric" value={f.number} readOnly={!neu} onChange={(e) => setze({ number: e.target.value })} />
            )}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Person">
            {(control) => (
              <select {...control} value={f.person} onChange={(e) => setze({ person: e.target.value as Gesellschafter["person"] })}>
                {(Object.keys(PERSONEN) as Gesellschafter["person"][]).map((key) => (
                  <option key={key} value={key} disabled={rechtsform === "partg" && key !== "natuerlich"}>
                    {PERSONEN[key]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {isKommanditgesellschaft(rechtsform) && (
            <Field
              label="Haftung"
              hint={f.role === "teilhafter" ? "Haftet nur bis zur Haftsumme (§ 171 HGB)." : "Komplementär, haftet unbeschränkt (§ 161 HGB)."}
            >
              {(control) => (
                <select {...control} value={f.role} onChange={(e) => setze({ role: e.target.value as GesellschafterRolle })}>
                  {(Object.keys(GESELLSCHAFTER_ROLLEN) as GesellschafterRolle[]).map((key) => (
                    <option key={key} value={key}>
                      {GESELLSCHAFTER_ROLLEN[key]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </div>
        <Field label="Straße und Hausnummer">
          {(control) => <input {...control} value={f.street} maxLength={200} onChange={(e) => setze({ street: e.target.value })} />}
        </Field>
        <div className="form-row cols-place">
          <Field label="PLZ">
            {(control) => (
              <input {...control} value={f.postalCode} maxLength={10} inputMode="numeric" onChange={(e) => setze({ postalCode: e.target.value })} />
            )}
          </Field>
          <Field label="Ort">{(control) => <input {...control} value={f.city} maxLength={100} onChange={(e) => setze({ city: e.target.value })} />}</Field>
          <Field label="Land">{(control) => <LandCombobox {...control} name="country" value={f.country} onChoose={(country) => setze({ country })} />}</Field>
        </div>
        <EinklappAbschnitt id="gesellschafter-steuer" titel="Steuer und Beteiligung" offen={weiteres} onOffen={setWeiteres}>
          <div className="form-row cols-2">
            <Field label={natuerlich ? "Eigene Steuernummer" : "Steuernummer"} hint="Beim Finanzamt des Gesellschafters, nicht die der Gesellschaft.">
              {(control) => <input {...control} className="mono" value={f.taxNumber} maxLength={20} onChange={(e) => setze({ taxNumber: e.target.value })} />}
            </Field>
            <Field label="Finanzamt">
              {(control) => <input {...control} value={f.taxOffice} maxLength={100} onChange={(e) => setze({ taxOffice: e.target.value })} />}
            </Field>
            {natuerlich && (
              <>
                <Field label="IdNr." error={error("taxId")} hint="Steuerliche Identifikationsnummer, 11 Ziffern.">
                  {(control) => (
                    <input
                      {...control}
                      className="mono"
                      inputMode="numeric"
                      value={f.taxId}
                      maxLength={14}
                      onChange={(e) => setze({ taxId: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Geburtsdatum">
                  {(control) => <DatumFeld {...control} value={f.birthDate ?? ""} onChange={(tag) => setze({ birthDate: tag || null })} />}
                </Field>
              </>
            )}
            <Field label="Beteiligt seit">
              {(control) => <DatumFeld {...control} value={f.enteredOn ?? ""} onChange={(tag) => setze({ enteredOn: tag || null })} />}
            </Field>
            <Field label="Ausgeschieden am" error={error("leftOn")}>
              {(control) => <DatumFeld {...control} value={f.leftOn ?? ""} onChange={(tag) => setze({ leftOn: tag || null })} />}
            </Field>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={f.receivesNotices} onChange={(e) => setze({ receivesNotices: e.target.checked })} />
            <span>Bekommt die Bescheide der Gesellschaft (§ 183 AO)</span>
          </label>
        </EinklappAbschnitt>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { useIstInhaber } from "../../openbuch/rechte/use-recht.tsx";
import { Field } from "../Field.tsx";
import { IbanInput } from "../IbanInput.tsx";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

export function Bankverbindung({
  company,
  iban,
  onIban,
  error,
}: {
  company: Firma;
  iban: string;
  onIban: (iban: string) => void;
  error: (name: "iban") => string | undefined;
}) {
  const readOnly = !useIstInhaber();
  return (
    <section className="form-section" aria-labelledby="company-bank">
      <h3 id="company-bank">Bankverbindung</h3>
      {readOnly && <p className="field-hint">Bankverbindung, Gläubiger-ID und Zahlungslink ändert nur ein Inhaber.</p>}
      <Field label="IBAN" error={error("iban")}>
        {(control) => (
          <IbanInput
            {...control}
            readOnly={readOnly}
            name="iban"
            value={iban}
            onChange={onIban}
            placeholder="DE00 0000 0000 0000 0000 00"
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
          />
        )}
      </Field>
      <Field
        label="Kontoinhaber"
        hint={
          <>
            Nur nötig, wenn das Konto nicht auf den Firmennamen läuft, z. B. auf dich als Person. Steht im GiroCode und in der E-Rechnung; die Bank des Kunden
            vergleicht ihn beim Überweisen mit dem Inhaber des Kontos.
          </>
        }
      >
        {(control) => (
          <input {...control} readOnly={readOnly} name="kontoinhaber" defaultValue={company.kontoinhaber} maxLength={70} placeholder={company.name} />
        )}
      </Field>
      <div className="form-row cols-2">
        <Field label="Bank">{(control) => <input {...control} readOnly={readOnly} name="bank" defaultValue={company.bank} />}</Field>
        <Field label="BIC">
          {(control) => (
            <input {...control} readOnly={readOnly} name="bic" defaultValue={company.bic} className="mono" spellCheck={false} autoCapitalize="off" />
          )}
        </Field>
      </div>
      <Field
        label="Gläubiger-ID"
        hint={
          <>
            Nur für SEPA-Lastschriften nötig. Die Bundesbank vergibt sie auf Antrag; sie steht auf jedem Mandat und auf der Rechnung, die per Lastschrift
            eingezogen wird.
          </>
        }
      >
        {(control) => (
          <input
            {...control}
            readOnly={readOnly}
            name="glaeubigerId"
            defaultValue={company.glaeubigerId}
            placeholder="DE98ZZZ09999999999"
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
          />
        )}
      </Field>
    </section>
  );
}

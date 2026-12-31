import { isGmbhOderUg, PFLICHTANGABEN, type Rechtsform } from "@haben/core";
import { useState } from "react";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "./EinklappAbschnitt.tsx";
import { handelsregisterKurz } from "./kurzwerte.ts";

type Firma = Awaited<ReturnType<typeof loadCompany>>;

const HANDELSREGISTER = { titel: "Handelsregister", nummer: "z. B. HRA 12345" };
/** Titel, Beispiel der Registernummer und Erklärung je Rechtsform mit Pflichtangaben (PFLICHTANGABEN) */
const REGISTER: Partial<Record<Rechtsform, { titel: string; nummer: string; text: string }>> = {
  ek: {
    ...HANDELSREGISTER,
    text: "Pflichtangaben nach § 37a HGB: Haben übernimmt Ort der Handelsniederlassung, Registergericht und HRA-Nummer auf Geschäftsbriefe und in E-Mails. Die vollständige Firma mit Rechtsformzusatz steht im Abschnitt Unternehmen.",
  },
  ohg: { ...HANDELSREGISTER, text: "Pflichtangaben nach § 125 HGB: Sitz, Registergericht und HRA-Nummer stehen im Fuß der Belege und unter E-Mails." },
  kg: { ...HANDELSREGISTER, text: "Pflichtangaben nach §§ 125, 177a HGB: Sitz, Registergericht und HRA-Nummer stehen im Fuß der Belege und unter E-Mails." },
  gmbh_co_kg: {
    ...HANDELSREGISTER,
    titel: "Handelsregister und Komplementärin",
    text: "Pflichtangaben nach §§ 125, 177a HGB: Haftet keine natürliche Person, stehen neben dem Register der KG auch Firma, Register und Geschäftsführung der Komplementärin auf jedem Geschäftsbrief.",
  },
  partg: {
    titel: "Partnerschaftsregister",
    nummer: "z. B. PR 1234",
    text: "Pflichtangaben nach § 7 Abs. 3 PartGG: Sitz, Registergericht und Nummer stehen im Fuß der Belege und unter E-Mails. Der Zusatz „mit beschränkter Berufshaftung“ gehört in den Namen.",
  },
  eg: {
    titel: "Genossenschaftsregister und Vorstand",
    nummer: "z. B. GnR 123",
    text: "Pflichtangaben nach § 25a GenG: Sitz, Registergericht, Nummer und alle Vorstandsmitglieder stehen im Fuß der Belege und unter E-Mails.",
  },
  ltd: {
    titel: "Register und Zweigniederlassung",
    nummer: "z. B. 123456",
    text: "Pflichtangaben nach § 35a Abs. 4 GmbHG: Auf jeden Geschäftsbrief gehören Sitz und Register im Gründungsstaat, das Handelsregister der deutschen Zweigniederlassung und alle Geschäftsführer (directors).",
  },
};
const KAPG = {
  titel: "Handelsregister und Geschäftsführung",
  nummer: "z. B. HRB 12345 HB",
  text: "Gehören in den Jahresabschluss (§ 264 Abs. 1a HGB) und auf jeden Geschäftsbrief (§ 35a GmbHG): Haben druckt sie in den Fuß der Belege und hängt sie an E-Mails an. Sie stehen im Registerauszug.",
};

/** Nur bei Rechtsformen mit Pflichtangaben; ohne diese Felder bleiben die gespeicherten Angaben, siehe onSubmit in FirmaForm */
export function Handelsregister({
  company,
  rechtsform,
  letterIssues,
  offen,
  onOffen,
}: {
  company: Firma;
  rechtsform: Rechtsform;
  letterIssues: string[];
  offen: boolean;
  onOffen: (offen: boolean) => void;
}) {
  const [registernummer, setRegisternummer] = useState(company.registernummer);
  const [inGruendung, setInGruendung] = useState(company.inGruendung);
  const einzelkaufmann = rechtsform === "ek";
  const { grundlage, leitung, komplementaerin, zweigniederlassung } = PFLICHTANGABEN[rechtsform]!;
  const { titel, nummer, text } = REGISTER[rechtsform] ?? KAPG;
  return (
    <EinklappAbschnitt id="company-register" titel={titel} kurz={handelsregisterKurz(registernummer, letterIssues.length > 0)} offen={offen} onOffen={onOffen}>
      <p className="field-hint" style={{ marginTop: 0 }}>
        {text}
      </p>
      {letterIssues.length > 0 && (
        <div className="banner" id="letter-issues">
          Für Rechnungen und Geschäftsbriefe fehlt noch ({grundlage}): {letterIssues.join(", ")}.
        </div>
      )}
      <div className="form-row cols-2">
        <Field
          label={einzelkaufmann ? "Ort der Handelsniederlassung" : "Sitz"}
          hint={
            einzelkaufmann
              ? "Wie im Register; leer = Ort der Anschrift."
              : zweigniederlassung
                ? "Im Gründungsstaat, wie im Register dort"
                : "Laut Gesellschaftsvertrag; leer = Ort der Anschrift."
          }
        >
          {(control) => (
            <input
              {...control}
              name="sitz"
              defaultValue={company.sitz}
              maxLength={100}
              placeholder={zweigniederlassung ? "z. B. Dublin, Irland" : company.ort}
            />
          )}
        </Field>
        <Field label={zweigniederlassung ? "Register im Gründungsstaat" : "Registergericht"}>
          {(control) => (
            <input
              {...control}
              name="registergericht"
              defaultValue={company.registergericht}
              maxLength={100}
              placeholder={zweigniederlassung ? "z. B. Companies Registration Office" : "z. B. Amtsgericht Bremen"}
            />
          )}
        </Field>
        <Field label="Registernummer" hint={inGruendung ? "Kommt mit der Eintragung" : undefined}>
          {(control) => (
            <input
              {...control}
              name="registernummer"
              value={registernummer}
              onChange={(event) => setRegisternummer(event.target.value)}
              maxLength={40}
              placeholder={nummer}
              className="mono"
            />
          )}
        </Field>
        <Field label="Eingetragen am">
          {(control) => <DatumFeld {...control} name="eingetragenAm" min="0001-01-01" defaultValue={company.eingetragenAm ?? ""} />}
        </Field>
      </div>
      {isGmbhOderUg(rechtsform) && (
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              name="inGruendung"
              checked={inGruendung}
              onChange={(event) => setInGruendung(event.target.checked)}
              aria-describedby="in-gruendung-hint"
            />
            <span>In Gründung, noch nicht eingetragen</span>
          </label>
          <span id="in-gruendung-hint" className="field-hint">
            Bis zur Eintragung steht „i. Gr.“ auf Belegen und Briefen, und die Registernummer wird nicht vermisst (§ 11 Abs. 1 GmbHG).
          </span>
        </div>
      )}
      {komplementaerin && <Komplementaerin company={company} />}
      {zweigniederlassung && <Zweigniederlassung company={company} />}
      {leitung && (
        <div className="form-row cols-2">
          <Field
            label={leitung === "vorstand" ? "Vorstand" : komplementaerin ? "Geschäftsführer der Komplementärin" : "Geschäftsführer"}
            hint="Alle, einer je Zeile, mit ausgeschriebenem Vornamen."
          >
            {(control) => (
              <textarea
                {...control}
                name="geschaeftsfuehrer"
                defaultValue={company.geschaeftsfuehrer}
                maxLength={1000}
                rows={2}
                placeholder="z. B. Erika Mustermann"
              />
            )}
          </Field>
          <Field label="Vorsitz des Aufsichtsrats" hint="Nur, wenn die Gesellschaft einen Aufsichtsrat mit Vorsitz hat.">
            {(control) => <input {...control} name="aufsichtsratVorsitz" defaultValue={company.aufsichtsratVorsitz} maxLength={200} />}
          </Field>
        </div>
      )}
    </EinklappAbschnitt>
  );
}

/** Deutsche Zweigniederlassung einer ausländischen Gesellschaft (§ 13d HGB) */
function Zweigniederlassung({ company }: { company: Firma }) {
  return (
    <div className="form-row cols-2">
      <Field label="Ort der Zweigniederlassung" hint="Leer = Ort der Anschrift">
        {(control) => <input {...control} name="zweigniederlassung" defaultValue={company.zweigniederlassung} maxLength={100} placeholder={company.ort} />}
      </Field>
      <Field label="Registergericht der Zweigniederlassung">
        {(control) => (
          <input
            {...control}
            name="zweigniederlassungRegistergericht"
            defaultValue={company.zweigniederlassungRegistergericht}
            maxLength={100}
            placeholder="z. B. Amtsgericht Bremen"
          />
        )}
      </Field>
      <Field label="Registernummer der Zweigniederlassung">
        {(control) => (
          <input
            {...control}
            name="zweigniederlassungRegisternummer"
            defaultValue={company.zweigniederlassungRegisternummer}
            maxLength={40}
            placeholder="z. B. HRB 12345"
            className="mono"
          />
        )}
      </Field>
    </div>
  );
}

/** Firma und Register der haftenden Gesellschaft; ihre Geschäftsführer stehen im Feld darunter */
function Komplementaerin({ company }: { company: Firma }) {
  return (
    <div className="form-row cols-2">
      <Field label="Firma der Komplementärin">
        {(control) => (
          <input {...control} name="komplementaerin" defaultValue={company.komplementaerin} maxLength={200} placeholder="z. B. Muster Verwaltungs GmbH" />
        )}
      </Field>
      <Field label="Sitz der Komplementärin" hint="Leer = Sitz der KG">
        {(control) => <input {...control} name="komplementaerinSitz" defaultValue={company.komplementaerinSitz} maxLength={100} />}
      </Field>
      <Field label="Registergericht der Komplementärin">
        {(control) => <input {...control} name="komplementaerinRegistergericht" defaultValue={company.komplementaerinRegistergericht} maxLength={100} />}
      </Field>
      <Field label="Registernummer der Komplementärin">
        {(control) => (
          <input
            {...control}
            name="komplementaerinRegisternummer"
            defaultValue={company.komplementaerinRegisternummer}
            maxLength={40}
            placeholder="z. B. HRB 12345"
            className="mono"
          />
        )}
      </Field>
    </div>
  );
}

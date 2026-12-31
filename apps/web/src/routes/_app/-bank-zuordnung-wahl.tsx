import { Link } from "@tanstack/react-router";
import { Field } from "../../components/Field.tsx";
import { GbrPartnerSelect } from "../../components/GbrPartnerSelect.tsx";
import { AUFLADUNG_OPTION } from "../../components/KategorieFelder.tsx";
import { ueberzahlungOption } from "../../components/UeberzahlungFelder.tsx";
import { DARLEHEN_OPTION, DIRECT_HINT, type Data, type DirectChoice, KATEGORIE_OPTION, STEUER_OPTION, UST_VORANMELDUNG_HINT } from "./-bank-daten.ts";
import { postenOption } from "../../openbuch/posten/PostenFelder.tsx";
import type { Zuordnung } from "./-bank-zuordnung-zustand.ts";

/** Buchungsart für die Direktbuchung eines Umsatzes ohne Rechnung */
export function BuchungsartWahl({
  directKinds,
  gesellschaft,
  ueberzahlung,
  ausgabe,
  posten = [],
  value,
  onChange,
}: {
  directKinds: Data["directKinds"];
  gesellschaft: boolean;
  /** Überzahlung eines Kunden bzw. ihre Rückzahlung (#2333); nicht auf einem privaten Konto */
  ueberzahlung: boolean;
  ausgabe: boolean;
  /** Offene sonstige Posten; ohne sie fehlt die Buchungsart */
  posten?: Data["posten"];
  value: DirectChoice;
  onChange: (value: DirectChoice) => void;
}) {
  return (
    <Field
      label="Buchen als"
      hint={
        <>
          {DIRECT_HINT}
          {value === "ustVorauszahlung" && (
            <>
              <br />
              {UST_VORANMELDUNG_HINT}
            </>
          )}
          {value === "zuKlaeren" && (
            <>
              <br />
              Der Umsatz ist damit erledigt, fehlt aber in Gewinn und Umsatzsteuer, bis du ihn unter <Link to="/austausch">Austausch</Link> neu zuordnest. Hat
              deine Steuerberatung einen Zugang, stellst du ihr danach unten deine Frage.
            </>
          )}
          {ausgabe && value !== "zuKlaeren" && value !== "kategorie" && value !== "aufladung" && value !== "ueberzahlung" && (
            <>
              <br />
              Für Ausgaben mit Rechnung den Beleg erst unter <Link to="/belege">Belege</Link> hochladen und buchen.
            </>
          )}
        </>
      }
      announceHint
    >
      {(control) => (
        <select {...control} value={value} onChange={(e) => onChange(e.target.value as DirectChoice)}>
          {/* Eine Aufladung gibt es nur im Einzelunternehmen (#1356): In GmbH und UG ist die Zahlung eine Forderung */}
          {[
            ...directKinds,
            KATEGORIE_OPTION,
            ...(gesellschaft ? [] : [AUFLADUNG_OPTION]),
            STEUER_OPTION,
            DARLEHEN_OPTION,
            ...postenOption(posten),
            ...(ueberzahlung ? [ueberzahlungOption(ausgabe)] : []),
          ].map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Bei einer GbR: wessen Einlage oder Entnahme es ist */
export function Gesellschafter({ z }: { z: Zuordnung }) {
  return (
    z.partnerWahl && (
      <GbrPartnerSelect partners={z.partnerWahl} value={z.wahl.partnerNumber} onChange={z.wahl.setPartnerNumber} error={z.error("partnerNumber")} />
    )
  );
}

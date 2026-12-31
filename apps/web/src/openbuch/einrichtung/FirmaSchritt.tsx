import { type Bundesland, BUNDESLAENDER } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { useSteuerangaben } from "../../components/firma/steuerangaben.ts";
import { ibanAnzeige, IbanInput } from "../../components/IbanInput.tsx";
import type { FirmaErsteAngaben } from "../../server/modules/auswertungen/index.ts";
import { firmaBereinigt, firmaFehler, type FirmaTexte } from "./firma.ts";

/** Eingaben des ersten Schritts; `null` beim erneuten Durchgehen, dann stehen sie in den Firmendaten */
export function useFirma(firma: FirmaErsteAngaben | null, eigeneEmail: string) {
  const [texte, setTexte] = useState<FirmaTexte>(() => ({
    name: firma?.name ?? "",
    strasse: firma?.strasse ?? "",
    plz: firma?.plz ?? "",
    ort: firma?.ort ?? "",
    email: firma?.email || eigeneEmail,
    iban: ibanAnzeige(firma?.iban ?? ""),
  }));
  const steuer = useSteuerangaben({
    steuernummer: firma?.steuernummer ?? "",
    bundesland: firma?.bundesland ?? null,
    finanzamt: firma?.finanzamt ?? "",
    ustId: "",
  } as Parameters<typeof useSteuerangaben>[0]);
  const { nummer } = steuer.felder(() => undefined);

  function angaben(): FirmaErsteAngaben | undefined {
    if (!firma) return undefined;
    const form = new FormData();
    form.set("steuernummer", nummer.steuernummer);
    steuer.insFormular(form);
    return firmaBereinigt({
      ...texte,
      bundesland: steuer.anschrift.bundesland,
      steuernummer: String(form.get("steuernummer")).trim(),
      finanzamt: nummer.erkannt ?? nummer.finanzamt,
    });
  }

  return {
    texte,
    setzen: (name: keyof FirmaTexte, wert: string) => setTexte((bisher) => ({ ...bisher, [name]: wert })),
    steuer,
    angaben,
    fehler: { ...firmaFehler(texte), "firma-steuernummer": steuer.fehler.steuernummer },
  };
}

export function FirmaSchritt({
  firma: { texte, setzen, steuer },
  error,
}: {
  firma: ReturnType<typeof useFirma>;
  error: (feld: "firma-plz" | "firma-email" | "firma-iban" | "firma-steuernummer") => string | undefined;
}) {
  const { nummer } = steuer.felder(() => error("firma-steuernummer"));
  const { bundesland, onBundesland, ausSteuernummer } = steuer.anschrift;
  const eingabe = (name: keyof FirmaTexte) => ({
    name,
    value: texte[name],
    onChange: (e: { target: { value: string } }) => setzen(name, e.target.value),
  });
  return (
    <section className="form-section" aria-labelledby="einrichtung-schritt">
      <Field label="Name der Firma" hint="So steht er auf deinen Rechnungen. Ohne Firma dein Vor- und Nachname.">
        {(control) => <input {...control} {...eingabe("name")} autoComplete="organization" />}
      </Field>
      <Field label="Straße und Hausnummer">{(control) => <input {...control} {...eingabe("strasse")} autoComplete="street-address" />}</Field>
      <div className="form-row cols-place">
        <Field label="PLZ" error={error("firma-plz")}>
          {(control) => <input {...control} {...eingabe("plz")} inputMode="numeric" autoComplete="postal-code" />}
        </Field>
        <Field label="Ort">{(control) => <input {...control} {...eingabe("ort")} autoComplete="address-level2" />}</Field>
        <Field label="Bundesland" hint={ausSteuernummer ? "Aus der Steuernummer" : undefined}>
          {(control) => (
            <select
              {...control}
              name="bundesland"
              value={bundesland ?? ""}
              disabled={ausSteuernummer}
              onChange={(e) => onBundesland((e.target.value || null) as Bundesland | null)}
            >
              <option value="">Bitte wählen</option>
              {Object.entries(BUNDESLAENDER).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="E-Mail" hint="Für Rückfragen deiner Kunden, steht auf der Rechnung." error={error("firma-email")}>
          {(control) => <input {...control} {...eingabe("email")} type="email" autoComplete="email" />}
        </Field>
        <Field label="Steuernummer" hint={nummer.erkannt ?? "Vom letzten Bescheid. Noch keine? Leer lassen."} error={nummer.fehler}>
          {(control) => (
            <input
              {...control}
              name="steuernummer"
              value={nummer.steuernummer}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => nummer.onSteuernummer(e.target.value, { formatieren: e.target.selectionStart === e.target.value.length, verlassen: false })}
              onBlur={(e) => nummer.onSteuernummer(e.target.value, { formatieren: true, verlassen: true })}
              placeholder="z. B. 21/815/08150"
              className="mono"
              inputMode="numeric"
            />
          )}
        </Field>
      </div>
      <Field label="IBAN" hint="Das Konto, auf das Kunden zahlen." error={error("firma-iban")}>
        {(control) => (
          <IbanInput
            {...control}
            name="iban"
            value={texte.iban}
            onChange={(iban) => setzen("iban", iban)}
            placeholder="DE00 0000 0000 0000 0000 00"
            className="mono"
            spellCheck={false}
            autoCapitalize="off"
          />
        )}
      </Field>
    </section>
  );
}

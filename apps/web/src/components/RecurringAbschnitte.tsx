import { TAX_TREATMENTS } from "@haben/core";
import type { ReactNode } from "react";
import { REFERENZ_FELDER, referenzWerte } from "../lib/referenzen.ts";
import { Accordion, useAbschnitteHalten } from "./Accordion.tsx";
import { ArbeitskostenField } from "./ArbeitskostenField.tsx";
import { Field } from "./Field.tsx";
import type { EuFrage } from "../lib/eu-kunde.ts";
import type { OssAngaben } from "../lib/oss-editor.ts";
import { laufzeitKurz } from "../lib/vertragslaufzeit.ts";
import { type Aufklappen, EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { bezugKurz, FORMAT_KURZ, steuerKurz, zahlungKurz } from "./invoice-editor-abschnitte.ts";
import { type AttachmentRow, InvoiceAttachments } from "./InvoiceAttachments.tsx";
import { InvoiceFormatField } from "./InvoiceFormatField.tsx";
import { OrderReferenceFields } from "./OrderReferenceFields.tsx";
import { OutgoingTaxFields } from "./OutgoingTaxFields.tsx";
import { PaymentMethodField, PaymentTermField } from "./PaymentMethodFields.tsx";
import { PropertyRetentionField } from "./PropertyRetentionField.tsx";
import type { FormState, TeilProps } from "./RecurringFormParts.tsx";
import { BedingungFeld } from "../openbuch/belegangaben/BedingungFeld.tsx";
import { TitelFeld } from "../openbuch/belegangaben/Kopffelder.tsx";
import type { Belegvorgaben } from "../openbuch/belegangaben/vorgaben.ts";
import { Select } from "./Select.tsx";
import { LAUFZEIT_FELDER, LAUFZEIT_TITEL, VertragslaufzeitFelder } from "./VertragslaufzeitFelder.tsx";

// Karte unter den Positionen der Serie (DESIGN.md, Beleg-Editoren): was eine Vorgabe hat, eingeklappt, das Gesetzte hinter dem
// Titel, in der Folge des Blatts wie im Rechnungseditor. Danach, was am Termin geschieht, und an der gespeicherten Vorlage die
// Anhänge der Rechnungen. Offen oder zu hält RecurringForm
// (useAbschnitte), damit ein Fehler an einem Feld darin den Abschnitt aufklappt.

export type RecurringAbschnitt = "zahlung" | "steuer" | "bezug" | "format" | "termin" | "laufzeit" | "anhaenge" | "anhaengeNaechste";

/** Anker-IDs der Überschriften; über sie findet der Fokus den Abschnitt eines Felds mit Fehler */
export const RECURRING_ABSCHNITT_ID: Record<RecurringAbschnitt, string> = {
  zahlung: "serie-zahlung",
  steuer: "serie-steuer",
  bezug: "serie-bezug",
  format: "serie-format",
  termin: "serie-termin",
  laufzeit: "serie-laufzeit",
  anhaenge: "serie-anhaenge",
  anhaengeNaechste: "serie-anhaenge-naechste",
};

/** Die Felder je Abschnitt: Schlüssel der Prüfung im Browser (RecurringForm) und Namen am Fehler des Servers */
export const RECURRING_FELDER: Record<RecurringAbschnitt, RegExp> = {
  zahlung: /^(term|paymentTerm|paymentTermDays|paymentMethod)$/,
  steuer: /^(tax|taxTreatment|taxDetails|exemption\w*|propertyRetention|arbeitskosten\w*)$/,
  bezug: new RegExp(`^(${REFERENZ_FELDER.join("|")})$`),
  format: /^(format|title)$/,
  termin: /^(mode|sendByMail|active|mail\w*)$/,
  laufzeit: LAUFZEIT_FELDER,
  // Die Anhänge haben kein Feld im Formular: Sie sind mit der Auswahl gespeichert, ihre Fehler stehen bei ihnen
  anhaenge: /^$/,
  anhaengeNaechste: /^$/,
};

/** Die Vorlage kennt keine Zahlung vorab; das Mandat wählt jeder Lauf selbst */
const ZAHLUNGSARTEN = ["ueberweisung", "lastschrift"] as const;

/** Was am Termin entsteht: `mode` und `sendByMail` der Vorlage in einer Auswahl */
const AM_TERMIN = [
  { value: "entwurf", label: "Als Entwurf anlegen", description: "Du prüfst die Rechnung und schreibst sie selbst fest." },
  { value: "festschreiben", label: "Sofort festschreiben", description: "Haben vergibt die Nummer, erzeugt PDF und E-Rechnung und bucht sie." },
  {
    value: "mail",
    label: "Festschreiben und per E-Mail senden",
    description: "Wie „Sofort festschreiben“, dazu geht die Rechnung per E-Mail an den Kunden.",
  },
] as const;
type AmTermin = (typeof AM_TERMIN)[number]["value"];

/** Die Wahl unter „Neue Rechnung“ aus `mode` und `sendByMail`; ein Entwurf geht nie per Mail */
export const amTermin = (v: Pick<FormState, "mode" | "sendByMail">): AmTermin => (v.mode === "entwurf" ? "entwurf" : v.sendByMail ? "mail" : "festschreiben");

/** Umkehrung von amTermin: was die Wahl in der Vorlage setzt */
export const amTerminWerte = (wahl: AmTermin): Pick<FormState, "mode" | "sendByMail"> => ({
  mode: wahl === "entwurf" ? "entwurf" : "festschreiben",
  sendByMail: wahl === "mail",
});

/** Die Anhänge einer gespeicherten Vorlage (#2165): für jede Rechnung oder nur für die nächste */
export type RecurringAnhaenge = { id: string; dateien: (AttachmentRow & { nextOnly: boolean })[] };

/** Referenznummern (#688), die jede Rechnung der Vorlage trägt */
function ReferenzAbschnitt({ v, set, aufklappen }: Pick<TeilProps, "v" | "set"> & { aufklappen: Aufklappen & { id: string } }) {
  const werte = referenzWerte(v);
  return (
    <EinklappAbschnitt titel="Referenznummern" kurz={bezugKurz({ ...werte, delivery: false })} ebene={2} {...aufklappen}>
      <Raster>
        <OrderReferenceFields value={werte} onChange={set} hideLabel />
      </Raster>
    </EinklappAbschnitt>
  );
}

function TerminAbschnitt({
  v,
  set,
  hinweis,
  aufklappen,
  mail,
}: Pick<TeilProps, "v" | "set"> & { hinweis: string | undefined; aufklappen: Aufklappen & { id: string }; mail: ReactNode }) {
  return (
    <EinklappAbschnitt titel="Am Termin" kurz={terminKurz(v)} ebene={2} {...aufklappen}>
      <Raster>
        <Field label="Neue Rechnung" hint={hinweis} announceHint style={{ gridColumn: "1 / -1" }}>
          {(control) => (
            <Select {...control} name="mode" value={amTermin(v)} options={[...AM_TERMIN]} onChange={(wahl) => set(amTerminWerte(wahl as AmTermin))} />
          )}
        </Field>
        {amTermin(v) === "mail" && mail}
      </Raster>
      <VorlageAktiv checked={v.active} onChange={(active) => set({ active })} />
    </EinklappAbschnitt>
  );
}

export function RecurringAbschnitte(
  props: TeilProps & {
    /** euKunde: Frage zu einem Kunden im EU-Ausland (#3656) */
    steuer: { kleinunternehmer: boolean; euKunde: EuFrage; oss: OssAngaben };
    abschnitt: (id: RecurringAbschnitt) => Aufklappen;
    arbeitskosten: boolean;
    setArbeitskosten: (an: boolean) => void;
    kostenstellen?: ReactNode;
    /** Text der E-Mail; steht da, wenn am Termin eine hinausgeht */
    mail?: ReactNode;
    bedingungen: Belegvorgaben["bedingungen"];
    /** Nur an der gespeicherten Vorlage */
    anhaenge?: RecurringAnhaenge | undefined;
  },
) {
  const { v, set, error } = props;
  const { abschnitt, nachlauf } = useAbschnitteHalten(props.abschnitt, RECURRING_ABSCHNITT_ID);
  return (
    <Accordion style={nachlauf ? { marginBottom: nachlauf } : undefined}>
      <EinklappAbschnitt
        titel="Zahlung"
        kurz={zahlungKurz({ rechnung: true, zahlungsart: v.paymentMethod, tage: v.paymentTermDays, faellig: null, skonto: false })}
        ebene={2}
        {...abschnitt("zahlung")}
      >
        <Raster>
          {(props.bedingungen.length > 0 || v.extras.paymentTerm) && (
            <BedingungFeld
              bedingungen={props.bedingungen}
              value={v.extras.paymentTerm?.paymentTermDays === Number(v.paymentTermDays) ? v.extras.paymentTerm : null}
              ohne={{ label: "Wie beim Kunden", description: "Zahlungsziel aus dieser Vorlage, Skonto vom Kunden." }}
              onChange={(paymentTerm) =>
                set({ extras: { ...v.extras, paymentTerm }, ...(paymentTerm ? { paymentTermDays: String(paymentTerm.paymentTermDays) } : {}) })
              }
            />
          )}
          <PaymentTermField
            name="paymentTermDays"
            value={v.paymentTermDays}
            dueDate=""
            valid={!error("term")}
            error={error("term")}
            onChange={(paymentTermDays) => set({ paymentTermDays })}
          />
          <PaymentMethodField
            value={v.paymentMethod}
            methods={ZAHLUNGSARTEN}
            style={{ gridColumn: "1 / -1" }}
            announceHint
            hint={
              v.paymentMethod === "lastschrift"
                ? "Jede Rechnung nimmt das jüngste Mandat des Kunden, das am Fälligkeitstag gilt, und kündigt den Einzug an diesem Tag an. Ohne gültiges Mandat entsteht keine Rechnung, der Hinweis steht dann an der Vorlage."
                : undefined
            }
            onChange={(paymentMethod) => set({ paymentMethod: paymentMethod === "lastschrift" ? "lastschrift" : "ueberweisung" })}
          />
        </Raster>
      </EinklappAbschnitt>
      <EinklappAbschnitt
        titel="Steuer"
        kurz={steuerKurz({
          behandlung: TAX_TREATMENTS[v.taxTreatment].kurz,
          waehrung: null,
          kurs: "",
          grundstueck: v.propertyRetention,
          arbeitskosten: props.arbeitskosten,
          euKundeOffen: props.steuer.euKunde?.offen,
        })}
        ebene={2}
        {...abschnitt("steuer")}
      >
        <Raster>
          <OutgoingTaxFields
            treatment={v.taxTreatment}
            details={v.taxDetails}
            exemptionReason={v.exemptionReason}
            kleinunternehmer={props.steuer.kleinunternehmer}
            error={error("tax")}
            reasonError={error("exemption")}
            euLand={props.steuer.euKunde?.land}
            oss={props.steuer.oss}
            onTreatmentChange={(taxTreatment) => set({ taxTreatment })}
            onDetailsChange={(taxDetails) => set({ taxDetails })}
            onReasonChange={(exemptionReason) => set({ exemptionReason })}
          />
        </Raster>
        <PropertyRetentionField checked={v.propertyRetention} onChange={(propertyRetention) => set({ propertyRetention })} />
        <ArbeitskostenField checked={props.arbeitskosten} onChange={props.setArbeitskosten} />
      </EinklappAbschnitt>
      <ReferenzAbschnitt v={v} set={set} aufklappen={abschnitt("bezug")} />
      <EinklappAbschnitt
        titel="Titel und E-Rechnung"
        kurz={[v.extras.title, FORMAT_KURZ[v.format]].filter(Boolean).join(", ")}
        ebene={2}
        {...abschnitt("format")}
      >
        <Raster>
          <TitelFeld
            art="rechnung"
            standard="Rechnung"
            value={v.extras.title ?? ""}
            error={error("title")}
            onChange={(title) => set({ extras: { ...v.extras, title: title || null } })}
          />
          <InvoiceFormatField value={v.format} onChange={(format) => set({ format })} style={{ gridColumn: "1 / -1" }} />
        </Raster>
      </EinklappAbschnitt>
      {props.kostenstellen}
      <TerminAbschnitt v={v} set={set} hinweis={terminHinweis(v, props.steuer.euKunde)} aufklappen={abschnitt("termin")} mail={props.mail} />
      <EinklappAbschnitt titel={LAUFZEIT_TITEL} kurz={laufzeitKurz(v.laufzeit)} ebene={2} {...abschnitt("laufzeit")}>
        <VertragslaufzeitFelder value={v.laufzeit} onChange={(laufzeit) => set({ laufzeit })} error={error} />
      </EinklappAbschnitt>
      {props.anhaenge && (
        <>
          <InvoiceAttachments
            kind="vorlage"
            ownerId={props.anhaenge.id}
            attachments={props.anhaenge.dateien.filter((datei) => !datei.nextOnly)}
            editable
            aufklappen={abschnitt("anhaenge")}
          />
          <InvoiceAttachments
            kind="vorlage-naechste"
            ownerId={props.anhaenge.id}
            attachments={props.anhaenge.dateien.filter((datei) => datei.nextOnly)}
            editable
            aufklappen={abschnitt("anhaengeNaechste")}
          />
        </>
      )}
    </Accordion>
  );
}

const Raster = ({ children }: { children: ReactNode }) => <div className="form-grid">{children}</div>;

/** „Als Entwurf anlegen“, „Festschreiben und per E-Mail senden, inaktiv“; „inaktiv“ wie das Merkmal in der Liste */
export function terminKurz(v: Pick<FormState, "mode" | "sendByMail" | "active">): string {
  const was = AM_TERMIN.find((wahl) => wahl.value === amTermin(v))!.label;
  return v.active ? was : `${was}, inaktiv`;
}

/** Unter „Neue Rechnung“: Was Haben selbst festschreibt, sieht vorher niemand mehr, auch keine offene Frage zum Privatkunden (#3656) */
export function terminHinweis(v: Pick<FormState, "mode">, euKunde: EuFrage): string | undefined {
  if (v.mode !== "festschreiben" || !euKunde?.offen) return undefined;
  return "Unter „Steuer“ fehlt noch, ob der Kunde Privatkunde ist und was er bekommt; bis dahin zählt jede Rechnung als ungeklärt.";
}

function VorlageAktiv({ checked, onChange }: { checked: boolean; onChange: (active: boolean) => void }) {
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input type="checkbox" name="active" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby="serie-aktiv-hinweis" />
        Vorlage aktiv
      </label>
      <span id="serie-aktiv-hinweis" className="field-hint">
        Ausgeschaltet entstehen keine neuen Rechnungen.
      </span>
    </div>
  );
}

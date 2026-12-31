import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Accordion, useAbschnitteHalten } from "../../../components/Accordion.tsx";
import { ContactCombobox } from "../../../components/ContactCombobox.tsx";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { EditorHeaderGrid } from "../../../components/EditorHeaderGrid.tsx";
import { Field } from "../../../components/Field.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { bezugKurz } from "../../../components/invoice-editor-abschnitte.ts";
import { LinesCard } from "../../../components/LinesCard.tsx";
import { BELEG_NAMEN, BESTAETIGUNG_PLATZHALTER } from "../../../components/beleg-platzhalter-werte.ts";
import { LETZTES_DATUM } from "../../../lib/jahre.ts";
import { referenzWerte } from "../../../lib/referenzen.ts";
import { DatumsartWahl, TitelFeld } from "../../../openbuch/belegangaben/Kopffelder.tsx";
import { MarkenprofilFeld } from "../../../openbuch/belegangaben/MarkenprofilFeld.tsx";
import { BedingungFeld } from "../../../openbuch/belegangaben/BedingungFeld.tsx";
import type { ConfirmationFormState, NewConfirmation } from "./-bestaetigung-zustand.ts";

// Karten der neuen Auftragsbestätigung wie im Rechnungseditor (DESIGN.md, Beleg-Editoren): Auftragsdaten, Positionen und das
// Seltene eingeklappt. Aus einem Angebot stehen dessen Positionen fest da

export const CONFIRMATION_FORM_ID = "confirmation-form";

/** Anker-ID der Überschrift je eingeklapptem Abschnitt und die Felder darin (useAbschnitte) */
export const CONFIRMATION_ABSCHNITT_ID = {
  zahlung: "bestaetigung-zahlung",
  bestellung: "bestaetigung-bestellung",
  dokument: "bestaetigung-dokument",
} as const;
export const CONFIRMATION_FELDER = { zahlung: /^paymentTerm$/, bestellung: /^buyerOrderReference$/, dokument: /^title$/ };

/** Wer und wann: Kunde oder das Angebot, Belegdatum, bei der direkten Bestätigung die Leistung */
export function ConfirmationDetails({ form }: { form: ConfirmationFormState }) {
  const { quote, direct, check } = form;
  return (
    <section className="card card-editor" aria-labelledby="auftrag">
      <h2 id="auftrag">Auftragsdaten</h2>
      <EditorHeaderGrid>
        {quote ? (
          <p className="ek-kunde" style={{ margin: 0 }}>
            Aus Angebot{" "}
            <Link to="/angebote/$id" params={{ id: quote.id }}>
              {quote.number}
            </Link>{" "}
            für {quote.customer}
          </p>
        ) : (
          <Field label="Kunde" error={check.error("contact")} className="ek-kunde">
            {(control) => (
              <ContactCombobox
                {...control}
                rolle="kunde"
                contacts={form.allContacts}
                contactId={form.contactId}
                onChoose={(id) => form.setContactId(id)}
                onCreate={form.setNewName}
                required
              />
            )}
          </Field>
        )}
        <Field label="Belegdatum" error={check.error("date")} className="ek-datum">
          {(control) => (
            <DatumFeld {...control} name="issueDate" min={form.minDate} max={LETZTES_DATUM} value={form.issueDate} onChange={form.setIssueDate} required />
          )}
        </Field>
        {direct && (
          <>
            <Field label="Leistung von" className="ek-datum">
              {(control) => <DatumFeld {...control} name="serviceFrom" value={form.serviceFrom} onChange={form.setServiceFrom} />}
            </Field>
            <Field label="Leistung bis" error={check.error("serviceTo")} className="ek-datum">
              {(control) => <DatumFeld {...control} name="serviceTo" value={form.serviceTo} onChange={form.setServiceTo} />}
            </Field>
            {(form.serviceFrom || form.serviceTo) && (
              <DatumsartWahl value={form.dateKind} onChange={(wahl) => form.setDateKind(wahl === "lieferung" ? wahl : null)} />
            )}
            <MarkenprofilFeld profile={direct.markenprofile} value={form.letterheadProfileId} onChange={form.setLetterheadProfileId} />
          </>
        )}
      </EditorHeaderGrid>
    </section>
  );
}

/** Positionen der direkten Bestätigung, gebaut wie in Rechnung und Serie (LinesCard) */
export function ConfirmationLines({ form, direct }: { form: ConfirmationFormState; direct: NonNullable<NewConfirmation["direct"]> }) {
  // Kennzeichen und Arbeitsanteil bringt der Artikel mit. Einmal gezeigt, bleibt die Auswahl stehen, auch auf „Material“.
  const gekennzeichnet = form.lines.some((line) => line.arbeitskosten);
  const [mitKosten, setMitKosten] = useState(gekennzeichnet);
  if (gekennzeichnet && !mitKosten) setMitKosten(true);
  return (
    <LinesCard
      duplizieren
      positionen={{ lines: form.lines, setLines: form.setLines, parsed: form.parsed }}
      // Ohne Steuerausweis (Kleinunternehmer) gelten die Preise ohne Wahl
      preise={{ special: form.special, priceMode: form.special ? null : form.priceMode, setPriceMode: form.setPriceMode }}
      units={direct.units}
      catalog={{ articles: direct.articles, language: form.allContacts.find((c) => c.id === form.contactId)?.language ?? "de", mitRabatt: true }}
      error={form.check.error}
      texte={{
        intro: form.intro,
        note: form.note,
        setIntro: form.setIntro,
        setNote: form.setNote,
        blocks: direct.textBlocks,
        contactId: form.contactId || null,
        platzhalterHinweis: "Platzhalter wie {nummer} oder {betrag} setzt Haben beim Festschreiben ein.",
        platzhalter: BESTAETIGUNG_PLATZHALTER,
        platzhalterNamen: BELEG_NAMEN,
      }}
      arbeitskosten={mitKosten}
      rabatt={{
        discount: form.discount,
        zeile:
          form.discountText === null
            ? null
            : {
                text: form.discountText,
                fehler: form.check.error("discount") ?? null,
                basis: form.special ? "netto" : form.priceMode,
                onChange: form.setDiscountText,
                onEntfernen: () => form.setDiscountText(null),
              },
      }}
      summe="Gesamtbetrag"
    />
  );
}

/** Was selten gebraucht wird, eingeklappt: Zahlungsbedingung ohne Angebot (sonst gilt dessen), Bestellnummer des Kunden und eigener Titel */
export function ConfirmationAbschnitte({ form }: { form: ConfirmationFormState }) {
  const { abschnitt, nachlauf } = useAbschnitteHalten(form.abschnitt, CONFIRMATION_ABSCHNITT_ID);
  // Aus dem Angebot mit dessen Bestellnummer vorbelegt, je Bestätigung änderbar (#3182)
  const [orderNumber, setOrderNumber] = form.quote ? [form.selection.orderNumber, form.selection.setOrderNumber] : [form.orderNumber, form.setOrderNumber];
  return (
    <Accordion style={nachlauf ? { marginBottom: nachlauf } : undefined}>
      {form.direct && (
        <EinklappAbschnitt titel="Zahlung" kurz={form.paymentTerm?.name ?? ""} ebene={2} {...abschnitt("zahlung")}>
          <BedingungFeld
            bedingungen={form.direct.vorgaben.bedingungen}
            value={form.paymentTerm}
            ohne={{ label: "Nicht nennen", description: "Auf der Auftragsbestätigung steht nichts zur Zahlung." }}
            hint="Steht unter der Summe und geht in die Rechnungen aus der Bestätigung über."
            onChange={form.setPaymentTerm}
          />
        </EinklappAbschnitt>
      )}
      <EinklappAbschnitt
        titel="Bestellung"
        kurz={bezugKurz({ ...referenzWerte({ buyerOrderReference: orderNumber }), delivery: false })}
        ebene={2}
        {...abschnitt("bestellung")}
      >
        <Field label="Bestellnummer (optional)">
          {(control) => <input {...control} name="buyerOrderReference" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} maxLength={100} />}
        </Field>
      </EinklappAbschnitt>
      <EinklappAbschnitt titel="Dokument" kurz={form.title} ebene={2} {...abschnitt("dokument")}>
        <TitelFeld art="auftragsbestaetigung" standard="Auftragsbestätigung" value={form.title} error={form.check.error("title")} onChange={form.setTitle} />
      </EinklappAbschnitt>
    </Accordion>
  );
}

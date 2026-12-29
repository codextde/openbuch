import { FieldGroup } from "../../components/FieldGroup.tsx";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { BedingungFeld } from "./BedingungFeld.tsx";

/** Zahlungsbedingung im Editor: Auf der Rechnung füllt sie Zahlungsziel und Skonto darunter, auf dem Angebot steht nur sie */
export function InvoiceBedingung({ editor }: { editor: InvoiceEditorModel }) {
  const { alreadyPaid, bedingung, editable, kind, quote, vorgaben, waehleBedingung } = editor;
  if (!quote && (kind !== "rechnung" || alreadyPaid)) return null;
  // Ohne angelegte Bedingungen reichen auf der Rechnung Zahlungsziel und Skonto; die erste legt man in den Einstellungen oder im Angebot an
  if (!quote && vorgaben.bedingungen.length === 0 && !bedingung) return null;
  return (
    <BedingungFeld
      bedingungen={vorgaben.bedingungen}
      value={bedingung}
      disabled={!editable}
      ohne={
        quote
          ? { label: "Nicht nennen", description: "Auf dem Angebot steht nichts zur Zahlung." }
          : { label: "Eigene Angaben", description: "Zahlungsziel und Skonto gelten, wie sie darunter stehen." }
      }
      {...(quote ? { hint: "Steht unter der Summe und geht in die Rechnung aus dem Angebot über." } : {})}
      onChange={waehleBedingung}
    />
  );
}

/** GiroCode und Zahlungslink für diese Rechnung weglassen; die Wahl merkt sich der Kunde */
export function ZahlungscodesFelder({ editor }: { editor: InvoiceEditorModel }) {
  const { alreadyPaid, angaben, contact, factoring, foreign, kind, lastschrift, letterheadProfileId, markenprofile, seller, setAngaben, touch, vorgaben } =
    editor;
  if (kind !== "rechnung" || alreadyPaid || lastschrift) return null;
  const gestaltung = markenprofile.find((p) => (letterheadProfileId ? p.id === letterheadProfileId : p.isDefault))?.design ?? seller.design;
  const girocode = !foreign && gestaltung?.giroCode !== false;
  const link = vorgaben.zahlungslink && !factoring;
  if (!girocode && !link) return null;
  const setze = touch(setAngaben);
  return (
    <FieldGroup
      label="Bezahlen per QR-Code"
      hint={contact?.systemkontakt ? undefined : "Vorgabe ist die letzte Wahl für diesen Kunden."}
      style={{ gridColumn: "1 / -1" }}
    >
      <div className="stack" style={{ gap: 0 }}>
        {girocode && (
          <label className="checkbox">
            <input type="checkbox" checked={!angaben.noGiroCode} onChange={(e) => setze({ ...angaben, noGiroCode: !e.target.checked })} />
            GiroCode für die Banking-App
          </label>
        )}
        {link && (
          <label className="checkbox">
            <input type="checkbox" checked={!angaben.noPaymentLink} onChange={(e) => setze({ ...angaben, noPaymentLink: !e.target.checked })} />
            Zahlungslink aus den Firmendaten
          </label>
        )}
      </div>
    </FieldGroup>
  );
}

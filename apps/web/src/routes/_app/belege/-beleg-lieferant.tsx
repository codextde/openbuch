import { LIEFERANT_MERKMAL } from "@haben/core";
import type { ReactNode } from "react";
import type { DocumentFormState } from "./-beleg-zustand.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/** Unter dem Lieferanten: woran das Auslesen ihn erkannt hat, mit Rückweg, oder welche Kontakte in Frage kommen (BE-051) */
export function lieferantHinweis(f: DocumentFormState, data: Detail): ReactNode {
  const { supplierContactId, supplierName, fieldsDisabled, pickSupplier, touch } = f;
  const { erkannt = null, zurWahl = [] } = data.lieferantHinweis ?? {};
  if (supplierContactId) {
    if (erkannt?.contactId !== supplierContactId) return "Aus den Kontakten gewählt.";
    const kontakt = data.suppliers.find((s) => s.id === supplierContactId)?.name;
    return (
      <>
        Automatisch erkannt{kontakt && kontakt !== supplierName ? `: ${kontakt}` : ""} (
        {erkannt.merkmale.map((merkmal) => LIEFERANT_MERKMAL[merkmal]).join(", ")}).{" "}
        {!fieldsDisabled && (
          <button type="button" className="link-button" onClick={() => touch(pickSupplier)(null)}>
            Verknüpfung lösen
          </button>
        )}
      </>
    );
  }
  const waehlbar = fieldsDisabled ? [] : data.suppliers.filter((s) => zurWahl.some((k) => k.id === s.id));
  if (waehlbar.length === 0) return undefined;
  return (
    <>
      In den Kontakten:{" "}
      {waehlbar.map((kontakt, i) => (
        <span key={kontakt.id}>
          {i > 0 && ", "}
          <button type="button" className="link-button" onClick={() => touch(pickSupplier)(kontakt)}>
            {kontakt.name}
            {kontakt.ort && waehlbar.some((k) => k.id !== kontakt.id && k.name === kontakt.name) ? ` (${kontakt.ort})` : ""}
          </button>
        </span>
      ))}
    </>
  );
}

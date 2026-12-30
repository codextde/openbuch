import { useState } from "react";
import type { InvoiceEditorProps } from "../../components/invoice-editor-types.ts";
import { einbehaltEingabe } from "./einbehalt.ts";
import { angabenFuerKunden, type Belegangaben, OHNE_VORGABEN } from "./vorgaben.ts";

/** Zahlungsbedingung, Titel, Datumsart und QR-Codes im Editor; ein neuer Beleg beginnt mit den Vorgaben des Kunden */
export function useBelegangaben({ initial, kontext }: Pick<InvoiceEditorProps, "initial" | "kontext">) {
  const vorgaben = kontext.vorgaben ?? OHNE_VORGABEN;
  const [angaben, setAngaben] = useState<Belegangaben>(
    () =>
      initial.extras ??
      angabenFuerKunden(
        vorgaben,
        initial.contactId ?? "",
        kontext.contacts.find((c) => c.id === initial.contactId),
      ),
  );
  const [einbehalt, setEinbehalt] = useState(() => einbehaltEingabe(angaben));
  return { vorgaben, angaben, setAngaben, einbehalt, setEinbehalt };
}

import type { BelegEmpfaenger } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { land } from "../../lib/land.ts";
import { holeLaufkundschaft } from "../../server/functions/kontakte.ts";
import type { InvoiceEditorFigures } from "../use-invoice-editor-figures.ts";
import { LEERER_EMPFAENGER } from "./EmpfaengerFelder.tsx";

/** Empfänger statt der Anschrift am Kontakt; null = wie am Kontakt */
export function useEmpfaenger(gespeichert: Partial<BelegEmpfaenger> | null | undefined) {
  const [empfaenger, setEmpfaenger] = useState<BelegEmpfaenger | null>(gespeichert ? { ...LEERER_EMPFAENGER, ...gespeichert } : null);
  return { empfaenger, setEmpfaenger };
}

/** Beleg an jemanden, den man nicht als Kontakt speichert: Er zählt für die Laufkundschaft, Name und Anschrift stehen nur an ihm */
export function useEinmalkunde({ chooseContact, contactId, contacts, run, setEmpfaenger }: InvoiceEditorFigures) {
  const router = useRouter();
  const laden = useServerFn(holeLaufkundschaft);
  return (name: string) =>
    void run(async () => {
      const { id, name: laufkundschaft } = await laden();
      // Beim ersten Mal steht der Kontakt noch nicht in der Auswahl
      if (!contacts.some((c) => c.id === id)) await router.invalidate({ sync: true });
      if (id !== contactId) {
        const neu = {
          kundennummer: "",
          name: laufkundschaft,
          strasse: "",
          plz: "",
          ort: "",
          land: land.inland,
          ustId: "",
          iban: "",
          leitwegId: "",
          defaultFormat: null,
        };
        chooseContact(id, { ...neu, id });
      }
      setEmpfaenger({ ...LEERER_EMPFAENGER, name });
    });
}

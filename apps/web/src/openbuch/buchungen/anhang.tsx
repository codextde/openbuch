import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FilePicker } from "../../components/FilePicker.tsx";
import { createManualEntryFn } from "../../server/functions/journal.ts";
import { bucheMitDateien } from "../../server/functions/openbuch-buchungen.ts";
import { ANHANGTYPEN } from "./BuchungDateien.tsx";

type Buchung = Parameters<typeof createManualEntryFn>[0]["data"];

/** Dateien im Formular einer Buchung von Hand; Buchung und Dateien entstehen zusammen */
export function useBuchungsanhang() {
  const ohneDateien = useServerFn(createManualEntryFn);
  const mitDateien = useServerFn(bucheMitDateien);
  const [dateien, setDateien] = useState<File[]>([]);
  return {
    feld: (
      <Field label="Dateien (optional)" hint="Etwa ein Vertrag oder eine Berechnung, PDF oder Foto bis 20 MB">
        {(control) => <FilePicker {...control} multiple accept={ANHANGTYPEN} onChange={(event) => setDateien([...(event.target.files ?? [])])} />}
      </Field>
    ),
    async buchen(buchung: Buchung) {
      if (dateien.length === 0) return void (await ohneDateien({ data: buchung }));
      const form = new FormData();
      form.set("buchung", JSON.stringify(buchung));
      for (const datei of dateien) form.append("files", datei);
      await mitDateien({ data: form });
    },
  };
}

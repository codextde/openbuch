import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { setzeAuftragFortFn } from "../../server/functions/zahlungsauftraege.ts";
import type { Dauerauftragsliste, Zahlungsschritt } from "../../server/modules/zahlungen/index.ts";

export type Antwort = Zahlungsschritt | Dauerauftragsliste;
export type Ende = Extract<Antwort, { art: "fertig" | "liste" }>;
export type OffenerSchritt = Exclude<Antwort, { art: "fertig" | "liste" }>;

/** Die Schritte eines Dialogs mit der Bank, von der PIN bis zum Ergebnis. Er beginnt nur auf einen Klick, nie beim Anzeigen */
export function useBankdialog(onEnde: (ende: Ende) => void | Promise<void>) {
  const fortsetzen = useServerFn(setzeAuftragFortFn);
  const { busy, notice, setNotice, run } = useAction();
  const [schritt, setSchritt] = useState<OffenerSchritt | null>(null);

  async function nehmen(antwort: Antwort) {
    if (antwort.art !== "fertig" && antwort.art !== "liste") return setSchritt(antwort);
    setSchritt(null);
    await onEnde(antwort);
  }

  return {
    schritt,
    busy,
    notice,
    setNotice,
    run,
    starten: (beginnen: () => Promise<Antwort>) => run(async () => nehmen(await beginnen())),
    weiter: (eingabe: { pin?: string; tan?: string; bestaetigt?: boolean }) =>
      run(async () => {
        if (schritt) await nehmen(await fortsetzen({ data: { vorgang: schritt.vorgang, ...eingabe } }));
      }),
    /** Vergisst den Schritt im Browser; was die Bank noch weiß, regelt der Aufrufer */
    vergessen: () => setSchritt(null),
  };
}

export type Bankdialog = ReturnType<typeof useBankdialog>;

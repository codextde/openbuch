import { useRouter } from "@tanstack/react-router";
import type { Bestaetigen } from "../../components/BankBestaetigen.tsx";
import type { Data } from "./-bank-daten.ts";
import { type Sammelergebnis, sammelMeldung } from "./-bank-sammel.ts";

export type Auswahl = Bestaetigen<Data["transactions"][number]>;

/** Führt eine Sammelaktion aus, lädt die Liste neu und meldet das Ergebnis über der Liste */
export function useSammelaktion(b: Auswahl) {
  const router = useRouter();
  return (aktion: () => Promise<Sammelergebnis>, getan: string) =>
    b.action.run(async () => {
      const ergebnis = await aktion();
      b.setAlle(false);
      await router.invalidate();
      b.action.setNotice(sammelMeldung(ergebnis, getan));
    });
}

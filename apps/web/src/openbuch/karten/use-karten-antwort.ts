import { useServerFn } from "@tanstack/react-start";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { useAction } from "../../lib/use-action.ts";
import { entscheideKartenBuchungenFn, trageKartenBetragEinFn } from "../../server/functions/karten.ts";
import type { AbrufErgebnis, KartenEntscheidung } from "../../server/modules/zahlungsdienstleister/index.ts";

type Umsatz = Parameters<typeof trageKartenBetragEinFn>[0]["data"]["umsatz"];

/** Schickt Entscheidungen oder einen fehlenden Betrag; der Server ruft danach gleich ab */
export function useKartenAntwort({ id }: PspVerbindung, onAbgerufen: (ergebnis: AbrufErgebnis) => Promise<unknown>) {
  const entscheiden = useServerFn(entscheideKartenBuchungenFn);
  const eintragen = useServerFn(trageKartenBetragEinFn);
  const { busy, notice, run } = useAction();
  return {
    ...{ busy, notice },
    entscheide: (entscheidungen: KartenEntscheidung[]) => run(async () => onAbgerufen(await entscheiden({ data: { id, entscheidungen } }))),
    trageEin: (umsatz: Umsatz) => run(async () => onAbgerufen(await eintragen({ data: { id, umsatz } }))),
  };
}
export type KartenAntworten = ReturnType<typeof useKartenAntwort>;

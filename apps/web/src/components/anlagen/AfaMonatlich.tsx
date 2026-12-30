import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { setMonthlyDepreciationFn } from "../../server/functions/anlagen.ts";
import { ConfirmDialog } from "../ConfirmDialog.tsx";

/** „AfA monatlich buchen“ im Menü der Anlagen: Einschalten fragt nach, weil danach von selbst gebucht wird */
export function useAfaMonatlich(monatlich: boolean) {
  const router = useRouter();
  const stellen = useServerFn(setMonthlyDepreciationFn);
  const { busy, notice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const setzen = (an: boolean) =>
    void run(
      async () => {
        await stellen({ data: an });
        await router.invalidate({ sync: true });
      },
      an
        ? "Eingeschaltet. Die erste Buchung kommt am letzten Tag dieses Monats."
        : "Ausgeschaltet. Gebuchte Monate bleiben, der Rest kommt mit der AfA des Jahres.",
    );
  return {
    busy,
    notice,
    umschalten: () => (monatlich ? setzen(false) : setOffen(true)),
    rueckfrage: (
      <ConfirmDialog open={offen} title="AfA monatlich buchen?" confirmLabel="Einschalten" onConfirm={() => setzen(true)} onClose={() => setOffen(false)}>
        <p>
          OpenBuch bucht dann an jedem Monatsletzten die AfA des Monats. Journal, Saldenliste und DATEV-Export enthalten sie damit schon unter dem Jahr. Die
          erste Buchung holt nach, was seit Jahresbeginn aufgelaufen ist.
        </p>
        <p>„AfA … buchen“ bleibt für den Jahresabschluss: Es bucht den Rest, Sonder-AfA, Abgänge und Privatnutzung.</p>
      </ConfirmDialog>
    ),
  };
}

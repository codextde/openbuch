import { useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { fehlerFelder } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { ZAHLUNG_FRAGE } from "../../lib/zahlung-frage.ts";
import type { Detail } from "./-bank-daten.ts";

/**
 * Ausführen mit Neuladen; ist der Umsatz danach ganz zugeordnet, weiter zum nächsten offenen, wie bei den Belegen.
 * `busy` bleibt danach wahr, bis neue Details im Panel stehen: Bis dahin zeigt es den alten Rest, und ein zweiter Klick
 * buchte noch einmal. Auf das Neuladen zu warten (`invalidate({ sync: true })`) reicht nicht, ein Klick in die Liste
 * beendet es vorher.
 */
export function useAusfuehren(detail: Detail, nextOpenId: string | undefined) {
  const router = useRouter();
  const navigate = useNavigate({ from: "/bank" });
  const action = useAction();
  const [stand, setStand] = useState({ detail, erledigt: false });
  // Die Buchung wartet auf die Antwort, ob die Zahlung zu einem Beleg gehört (openbuch/bank/ZahlungFuer.tsx)
  const [frage, setFrage] = useState<{ work: () => Promise<unknown>; completes: boolean } | null>(null);
  if (stand.detail !== detail) setStand({ detail, erledigt: false });
  const runAndAdvance = async (work: () => Promise<unknown>, completes: boolean) => {
    const gelungen = await action.run(async () => {
      await work().catch((error: unknown) => {
        if (detail.zahlungFuer?.stand === "fragt" && fehlerFelder(error).includes(ZAHLUNG_FRAGE)) setFrage({ work, completes });
        throw error;
      });
      setStand((bisher) => ({ ...bisher, erledigt: true }));
      if (completes && nextOpenId) await navigate({ search: (prev) => ({ ...prev, umsatz: nextOpenId }), replace: true });
      // Der Wechsel allein lädt die Liste nicht neu (bank.tsx, loaderDeps); nach der Buchung braucht sie den neuen Stand
      await router.invalidate();
    });
    // Ohne neue Details bliebe das Panel sonst für immer gesperrt; einen veralteten Rest weist der Server ab
    if (!gelungen) setStand((bisher) => ({ ...bisher, erledigt: false }));
    return gelungen;
  };
  const run = (work: () => Promise<unknown>) => runAndAdvance(work, false);
  return { busy: action.busy || stand.erledigt, notice: frage ? null : action.notice, run, runAndAdvance, frage, setFrage };
}

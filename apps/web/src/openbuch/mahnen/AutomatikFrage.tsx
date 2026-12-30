import type { Mahnplan } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { getMahnlaufVorschau } from "../../server/functions/openbuch-mahnlauf.ts";
import { automatikText, istAutomatisch } from "./mahnplan-form.ts";

type Vorschau = Awaited<ReturnType<typeof getMahnlaufVorschau>>;

/**
 * Vor dem Speichern eines Plans mit automatischen Stufen: wie viele E-Mails damit von selbst hinausgehen. `fragen` meldet, ob der
 * Dialog offen ist; dann speichert erst seine Bestätigung. `kontaktId` für den Plan eines Kunden
 */
export function useAutomatikFrage(kontaktId: string | null, speichern: (plan: Mahnplan) => void) {
  const vorschau = useServerFn(getMahnlaufVorschau);
  const [frage, setFrage] = useState<{ plan: Mahnplan; stand: Vorschau } | null>(null);
  return {
    fragen: async (plan: Mahnplan): Promise<boolean> => {
      const stand = istAutomatisch(plan) ? await vorschau({ data: { plan, kontaktId } }) : null;
      if (!stand || stand.mails === 0) return false;
      setFrage({ plan, stand });
      return true;
    },
    dialog: (
      <ConfirmDialog
        open={frage !== null}
        title="Mahnungen automatisch senden?"
        confirmLabel="Speichern und senden lassen"
        onClose={() => setFrage(null)}
        onConfirm={() => frage && speichern(frage.plan)}
      >
        {frage && <p>{automatikText(frage.stand)}</p>}
        <p>
          Gesendet wird werktags zwischen 8 und 18 Uhr, ohne dass jemand die einzelnen Mahnungen freigibt. Eine gesendete E-Mail lässt sich nicht zurückholen.
        </p>
      </ConfirmDialog>
    ),
  };
}

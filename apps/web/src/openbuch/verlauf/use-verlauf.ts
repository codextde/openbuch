import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { holeVerlauf } from "../../server/functions/kontaktpflege.ts";
import type { Verlauf } from "../../server/modules/kontaktpflege/index.ts";
import type { VerlaufGruppe } from "./arten.ts";

export interface Auswahl {
  gruppe: VerlaufGruppe | null;
  /** IDs der Tags */
  tags: string[];
}

/**
 * Zeitleiste eines Kontakts im Browser: Filter und „Mehr anzeigen“ holen nur die Zeitleiste, nicht die ganze Seite. `start` ist
 * die erste Seite aus dem Loader; ohne sie (Seitenblatt im Editor) lädt der Hook sie selbst. Kommt vom Loader ein neuer Stand,
 * etwa nach dem Speichern einer Notiz, gilt er; mit Filter wird neu gefragt.
 */
export function useVerlauf(contactId: string, start: Verlauf | null) {
  const hole = useServerFn(holeVerlauf);
  const { busy, notice, run } = useAction();
  const [auswahl, setAuswahl] = useState<Auswahl>({ gruppe: null, tags: [] });
  const [verlauf, setVerlauf] = useState(start);
  // Nur die Antwort auf die letzte Anfrage gilt, auch wenn eine frühere später kommt
  const lauf = useRef(0);

  const lade = useCallback(
    async (neu: Auswahl) => {
      lauf.current += 1;
      const eigener = lauf.current;
      await run(async () => {
        const antwort = await hole({ data: { contactId, ...neu, nach: null } });
        if (lauf.current === eigener) setVerlauf(antwort);
      });
    },
    [contactId, hole, run],
  );

  async function mehr() {
    const nach = verlauf?.weiter;
    if (!verlauf || !nach) return;
    lauf.current += 1;
    const eigener = lauf.current;
    await run(async () => {
      const seite = await hole({ data: { contactId, ...auswahl, nach } });
      if (lauf.current === eigener) setVerlauf({ ...verlauf, eintraege: [...verlauf.eintraege, ...seite.eintraege], weiter: seite.weiter });
    });
  }

  function waehle(neu: Auswahl) {
    setAuswahl(neu);
    void lade(neu);
  }

  const gefiltert = auswahl.gruppe !== null || auswahl.tags.length > 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur ein neuer Stand vom Loader lädt neu, eine neue Auswahl lädt `waehle`
  useEffect(() => {
    if (start && !gefiltert) {
      lauf.current += 1;
      setVerlauf(start);
    } else void lade(auswahl);
  }, [start, contactId]);

  return { verlauf, auswahl, waehle, mehr, neuLaden: () => lade(auswahl), laedt: busy, notice, gefiltert };
}

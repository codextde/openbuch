import { frageVoranmeldung, meldeGebucht } from "../../lib/voranmeldung-rueckfrage.ts";
import type { Sammelergebnis } from "../../server/modules/bank/index.ts";

/**
 * Umhüllt eine Sammelbuchung, bei der jeder Umsatz für sich bucht (#4413): Was eine abgegebene Voranmeldung ändert, ist nach dem
 * ersten Aufruf noch offen. Dann fragt OpenBuch einmal für alle und bucht nach „Trotzdem buchen“ nur diese Umsätze. Beim Abbrechen
 * stehen sie mit ihrem Grund im Ergebnis, die übrigen bleiben gebucht.
 */
export function mitSammelRueckfrage<D extends { transactionIds: string[] }>(
  aufruf: (optionen: { data: D & { voranmeldungen?: string[] } }) => Promise<Sammelergebnis>,
) {
  return async ({ data }: { data: D }): Promise<Sammelergebnis> => {
    const ausloeser = globalThis.document?.activeElement ?? null;
    const erste = await aufruf({ data });
    const wartend = erste.fehler.filter((f) => f.voranmeldungen);
    if (wartend.length === 0) return erste;
    const betroffen = wartend.flatMap((f) => f.voranmeldungen ?? []);
    const voranmeldungen = await frageVoranmeldung(betroffen, "buchen", ausloeser);
    if (!voranmeldungen) return erste;
    const zweite = await aufruf({ data: { ...data, transactionIds: wartend.map((f) => f.id), voranmeldungen } });
    const offen = new Set(zweite.fehler.map((f) => f.id));
    const geaendert = wartend.filter((f) => !offen.has(f.id)).flatMap((f) => f.voranmeldungen ?? []);
    if (geaendert.length > 0) meldeGebucht(geaendert, "buchen");
    return { erledigt: erste.erledigt + zweite.erledigt, fehler: [...erste.fehler.filter((f) => !f.voranmeldungen), ...zweite.fehler] };
  };
}

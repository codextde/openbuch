import { SCHLUESSEL_KOPF } from "./wiederholung.ts";

/* Kopf Idempotency-Key in der OpenAPI-Beschreibung, damit ihn auch erzeugte Clients schicken und lesen können (wiederholung.ts) */

const RETRY_AFTER = { "Retry-After": { description: "Nach so vielen Sekunden noch einmal versuchen", schema: { type: "integer" } } };
const WIEDERHOLT = {
  "Idempotency-Replayed": {
    description: "true: Die Antwort des ersten Aufrufs mit diesem Idempotency-Key, es ist nichts neu entstanden",
    schema: { type: "string", enum: ["true"] },
  },
};
const LAEUFT =
  "Zum Idempotency-Key: Der erste Aufruf läuft noch (dann mit Retry-After), oder sein Ergebnis ist unbekannt und du siehst nach, bevor du einen neuen Schlüssel nimmst";

export const kopfParameter = (method: string) =>
  method === "POST"
    ? [
        {
          name: SCHLUESSEL_KOPF,
          in: "header",
          required: false,
          description:
            "Eigene, eindeutige Kennung je Vorgang. Mit demselben Schlüssel und Body kommt einen Tag lang die Antwort des ersten Aufrufs, statt dass etwas doppelt entsteht",
          schema: { type: "string", minLength: 1, maxLength: 200, pattern: "^[\\x21-\\x7e]+$" },
        },
      ]
    : [];

interface Antwort {
  description: string;
  [feld: string]: unknown;
}

/** Ergänzt die Antworten eines Endpunkts um die Köpfe, bei POST auch um 409 */
export function kopfAntworten(method: string, antworten: Record<string, unknown>): Record<string, unknown> {
  const alle = antworten as Record<string, Antwort>;
  const mitWarten = { ...alle, 429: { ...alle[429], headers: RETRY_AFTER } };
  if (method !== "POST") return mitWarten;
  const erfolg = Object.entries(alle).flatMap(([status, antwort]) => (status.startsWith("2") ? [[status, { ...antwort, headers: WIEDERHOLT }]] : []));
  return {
    ...mitWarten,
    ...Object.fromEntries(erfolg),
    409: {
      ...(alle[409] ?? { content: alle[401]?.content }),
      description: alle[409] ? `${alle[409].description}. ${LAEUFT}` : LAEUFT,
      headers: RETRY_AFTER,
    },
  };
}

import { compactIban } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ibanAnzeige } from "../../components/IbanInput.tsx";
import { getIbanVorschlaege } from "../../server/functions/beleg-zahlung.ts";

/** IBAN aus dem Text des Belegs, solange das Feld leer ist; ein Lesefehler lässt den Vorschlag nur weg */
export function IbanVorschlag({ documentId, iban, onWaehlen }: { documentId: string; iban: string; onWaehlen: (iban: string) => void }) {
  const laden = useServerFn(getIbanVorschlaege);
  const [ibans, setIbans] = useState<string[]>([]);
  useEffect(() => {
    const ende = new AbortController();
    void laden({ data: documentId })
      .then((gefunden) => ende.signal.aborted || setIbans(gefunden))
      .catch(() => {});
    return () => ende.abort();
  }, [laden, documentId]);
  if (ibans.length === 0 || compactIban(iban) !== "") return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Auf dem Beleg {ibans.length === 1 ? "steht" : "stehen"}{" "}
      {ibans.map((gefunden, i) => (
        <span key={gefunden}>
          {i > 0 && ", "}
          <button
            type="button"
            className="link-button mono nowrap"
            aria-label={`IBAN ${ibanAnzeige(gefunden)} übernehmen`}
            onClick={() => onWaehlen(ibanAnzeige(gefunden))}
          >
            {ibanAnzeige(gefunden)}
          </button>
        </span>
      ))}
    </p>
  );
}

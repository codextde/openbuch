import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useState } from "react";
import { useVertrieb } from "../../lib/use-rolle.tsx";
import { getKontaktaenderungen } from "../../server/functions/openbuch-belegstand.ts";

type Stand = Awaited<ReturnType<typeof getKontaktaenderungen>>;

/**
 * Hinweis im geöffneten Entwurf, wenn sich Angaben des Kunden seit dem letzten Speichern geändert haben. Name und Anschrift
 * nimmt der Beleg ohnehin vom Kontakt; das Zahlungsziel steht im Entwurf fest und wechselt nur auf Wunsch
 */
export function KontaktAenderungen(props: {
  art: "rechnung" | "angebot" | "vorlage";
  id: string;
  contactId: string;
  /** Neues Zahlungsziel in Tagen übernehmen; fehlt, wo der Beleg keins hat */
  onZahlungsziel?: ((tage: string) => void) | undefined;
}) {
  const { art, id, contactId, onZahlungsziel } = props;
  const laden = useServerFn(getKontaktaenderungen);
  const vertrieb = useVertrieb();
  const titel = useId();
  const [stand, setStand] = useState<Stand>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Gelesen wird der Stand beim Öffnen; ohne Antwort fehlt nur der Hinweis
  useEffect(() => {
    if (!vertrieb) laden({ data: { art, id } }).then(setStand, () => setStand(null));
  }, [art, id]);
  const aenderungen = stand?.contactId === contactId ? stand.aenderungen : [];
  if (aenderungen.length === 0) return null;
  const ziel = aenderungen.find(({ feld }) => feld === "payment_term_days" && onZahlungsziel);
  return (
    <section className="banner banner-info artikel-aenderungen" aria-labelledby={titel}>
      <p id={titel}>
        <strong>Die Daten des Kunden haben sich seit dem letzten Speichern geändert.</strong> Name, Anschrift und Kennungen gelten hier schon in der neuen
        Fassung.
      </p>
      <ul>
        {aenderungen.map(({ feld, name, alt, neu }) => (
          <li key={feld}>
            <span>
              {name} {alt && <s className="muted">{alt}</s>} <strong>{neu || "leer"}</strong>
            </span>
          </li>
        ))}
      </ul>
      <div className="actions">
        {ziel?.neu && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onZahlungsziel?.(ziel.neu);
              setStand(null);
            }}
          >
            Zahlungsziel {ziel.neu} Tage übernehmen
          </button>
        )}
        <button type="button" className="btn btn-sm" onClick={() => setStand(null)}>
          Ausblenden
        </button>
      </div>
    </section>
  );
}

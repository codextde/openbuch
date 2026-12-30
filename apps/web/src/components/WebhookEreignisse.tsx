import { useState } from "react";
import type { getWebhookSettings } from "../server/functions/webhooks.ts";
import { Accordion } from "./Accordion.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import "./webhook-ereignisse.css";

type Ereignisse = Awaited<ReturnType<typeof getWebhookSettings>>["ereignisse"];

/** Wählbare Ereignisse, je Bereich ein aufklappbarer Abschnitt; die Haken liest das Formular (name="events"), auch zugeklappt */
export function WebhookEreignisse({ ereignisse }: { ereignisse: Ereignisse }) {
  const gruppen = [...new Set(ereignisse.map((e) => e.gruppe))];
  const [offen, setOffen] = useState<ReadonlySet<string>>(() => new Set(gruppen.slice(0, 1)));
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set());
  const setze = (ids: readonly string[], an: boolean) => setGewaehlt((bisher) => new Set([...bisher].filter((id) => !ids.includes(id)).concat(an ? ids : [])));
  return (
    <fieldset className="webhook-ereignisse fieldset-plain">
      <legend className="small">Ereignisse</legend>
      <Accordion inKarte>
        {gruppen.map((gruppe, nummer) => {
          const arten = ereignisse.filter((e) => e.gruppe === gruppe);
          const ids = arten.map((e) => e.id);
          const anzahl = ids.filter((id) => gewaehlt.has(id)).length;
          return (
            <EinklappAbschnitt
              key={gruppe}
              id={`webhook-gruppe-${nummer}`}
              titel={gruppe}
              kurz={anzahl > 0 ? `${anzahl} von ${ids.length} gewählt` : undefined}
              offen={offen.has(gruppe)}
              onOffen={(auf) => setOffen((bisher) => new Set([...bisher].filter((g) => g !== gruppe).concat(auf ? [gruppe] : [])))}
            >
              <div className="webhook-ereignisse-liste">
                {arten.map((e) => (
                  <label key={e.id} className="checkbox">
                    <input
                      type="checkbox"
                      name="events"
                      value={e.id}
                      checked={gewaehlt.has(e.id)}
                      onChange={(event) => setze([e.id], event.currentTarget.checked)}
                    />
                    <span>
                      {e.label} <span className="mono small muted">{e.id}</span>
                    </span>
                  </label>
                ))}
              </div>
              {ids.length > 1 && (
                <div>
                  <button type="button" className="link-button small" onClick={() => setze(ids, anzahl < ids.length)}>
                    {anzahl < ids.length ? "Alle wählen" : "Keins wählen"}
                  </button>
                </div>
              )}
            </EinklappAbschnitt>
          );
        })}
      </Accordion>
    </fieldset>
  );
}

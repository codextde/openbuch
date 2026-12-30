import { useId, useState } from "react";
import { UploadButton } from "../../components/UploadButton.tsx";
import { formatDate, formatSize } from "../../lib/format.ts";
import type { MailZusatzStand } from "./use-mail-zusatz.ts";

export const NUR_SOFORT = "Dateien nur für diese E-Mail gehen nicht mit, wenn du den Versand planst. Leg sie als Unterlage am Kontakt ab oder sende jetzt.";

interface MailZusatzProps {
  zusatz: MailZusatzStand;
  busy: boolean;
  /** Ein Termin ist gewählt */
  geplant: boolean;
}

/** Im Versandformular: Unterlagen des Kontakts dazuwählen und Dateien anhängen, die OpenBuch danach nicht aufhebt */
export function MailZusatz({ zusatz, busy, geplant }: MailZusatzProps) {
  const { darf, gestoert, unterlagen, gewaehlt, setGewaehlt, dateien, hinzufuegen, entfernen } = zusatz;
  const listenId = useId();
  const [offen, setOffen] = useState(false);
  if (gestoert) return <p className="small muted">Die Unterlagen des Kontakts ließen sich nicht laden. Sind schon welche geplant, gehen sie mit.</p>;
  if (!darf) return null;
  const ausgesucht = unterlagen.filter(({ id }) => gewaehlt.includes(id));
  const summe = [...ausgesucht, ...dateien].reduce((bisher, { size }) => bisher + size, 0);
  return (
    <fieldset className="fieldset-plain stack-klein mail-zusatz" disabled={busy}>
      <legend className="small">Weitere Dateien</legend>
      {!offen && ausgesucht.length > 0 && (
        <ul className="mail-dateien">
          {ausgesucht.map(({ id, label, size }) => (
            <Zeile key={id} name={label} angabe={formatSize(size)} onEntfernen={() => setGewaehlt(gewaehlt.filter((andere) => andere !== id))} />
          ))}
        </ul>
      )}
      {offen && (
        <div id={listenId} className="mail-auswahl" role="group" aria-label="Unterlagen des Kontakts">
          {unterlagen.map(({ id, label, date, size }) => (
            <label key={id} className="checkbox">
              <input
                type="checkbox"
                checked={gewaehlt.includes(id)}
                onChange={(e) => setGewaehlt(e.target.checked ? [...gewaehlt, id] : gewaehlt.filter((andere) => andere !== id))}
              />
              <span>
                {label} <span className="small muted">{`${formatDate(date)}, ${formatSize(size)}`}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {dateien.length > 0 && (
        <ul className="mail-dateien" aria-label="Nur für diese E-Mail">
          {dateien.map((datei) => (
            <Zeile
              key={`${datei.name}-${datei.size}-${datei.lastModified}`}
              name={datei.name}
              angabe={`${formatSize(datei.size)}, nur für diese E-Mail`}
              onEntfernen={() => entfernen(datei)}
            />
          ))}
        </ul>
      )}
      <div className="actions">
        {unterlagen.length > 0 && (
          <button type="button" className="btn" aria-expanded={offen} aria-controls={offen ? listenId : undefined} onClick={() => setOffen(!offen)}>
            {offen ? "Fertig" : "Aus Unterlagen wählen"}
          </button>
        )}
        <UploadButton multiple accept="application/pdf,image/jpeg,image/png" inputLabel="Dateien nur für diese E-Mail" onFiles={hinzufuegen}>
          Nur für diese E-Mail …
        </UploadButton>
      </div>
      <p className="small muted" aria-live="polite">
        {geplant && dateien.length > 0
          ? NUR_SOFORT
          : summe > 0
            ? `Zusammen ${formatSize(summe)}. Mit dem Dokument höchstens 20 MB.`
            : "PDF, JPG oder PNG. Was nur für diese E-Mail ist, hebt OpenBuch danach nicht auf."}
      </p>
    </fieldset>
  );
}

function Zeile({ name, angabe, onEntfernen }: { name: string; angabe: string; onEntfernen: () => void }) {
  return (
    <li>
      <span>
        {name} <span className="small muted">{angabe}</span>
      </span>
      <button type="button" className="link-button" onClick={onEntfernen} aria-label={`${name} nicht mitsenden`}>
        Entfernen
      </button>
    </li>
  );
}

import type { Rechtsform } from "@haben/core";
import { useId, useState } from "react";
import type { Antworten, Stand } from "../../lib/einrichtung.ts";
import { angekreuzt, menueGruppen, umgeschaltet, vorgabeAusgeblendet } from "./menue.ts";

/** Was im Menü fehlen soll. Bis zur ersten eigenen Wahl folgt es beim ersten Mal der Rechtsform, danach dem gespeicherten Stand */
export function useMenue({
  erneut,
  stand,
  genutzt,
  antworten,
  rechtsform,
  wechsel,
}: {
  erneut: boolean;
  stand: Stand;
  genutzt: readonly string[];
  antworten: Antworten;
  rechtsform: Rechtsform;
  wechsel: boolean | null;
}) {
  const [gewaehlt, setzen] = useState<string[] | null>(null);
  const freiberuflich = antworten.selbstaendig === "freiberufler";
  const vorgabe = erneut ? [...stand.ausgeblendet] : vorgabeAusgeblendet({ rechtsform, freiberuflich, wechsel, genutzt, ausgeblendet: stand.ausgeblendet });
  const ausgeblendet = gewaehlt ?? vorgabe;
  return {
    ausgeblendet,
    setzen,
    gewaehlt,
    /** Der Teil der Antworten zum Speichern; wer die Meldungen abgibt, fragt der Schritt „Dein Unternehmen“ */
    antwort: {
      ausgeblendet,
      bereiche: { elsterhinweise: antworten.bereiche.elsterhinweise ?? !stand.ausgeblendet.includes("elsterhinweise") },
    },
  };
}

/** Ankreuzen, was im Menü steht; ein Haken wirkt erst mit „Fertig“ */
export function MenueSchritt({
  rechtsform,
  ausgeblendet,
  setzen,
}: {
  rechtsform: Rechtsform;
  ausgeblendet: readonly string[];
  setzen: (ausgeblendet: string[]) => void;
}) {
  const id = useId();
  return (
    <section className="form-section menue-schritt" aria-labelledby="einrichtung-schritt">
      {menueGruppen(rechtsform).map(({ titel, eintraege }) => (
        <fieldset key={titel} className="choice-group">
          <legend>{titel}</legend>
          {eintraege.map((eintrag) => {
            const an = angekreuzt(eintrag, ausgeblendet);
            const hinweis = eintrag.hinweis && `${id}-${eintrag.zeigt[0]}`;
            return (
              <div key={eintrag.label} className={hinweis ? "checkbox-hinted" : undefined}>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={an !== false}
                    ref={(feld) => {
                      if (feld) feld.indeterminate = an === null;
                    }}
                    aria-describedby={hinweis}
                    onChange={(e) => setzen(umgeschaltet(eintrag, ausgeblendet, e.target.checked))}
                  />
                  {eintrag.label}
                </label>
                {hinweis && (
                  <span id={hinweis} className="field-hint">
                    {eintrag.hinweis}
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
    </section>
  );
}

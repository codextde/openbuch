import { useId } from "react";
import { type Blatt, stehtImFenster } from "@haben/core";
import { type BlattFelderProps, BlattZahlFeld } from "./BlattZahlFeld.tsx";
import { Gruppe, vorgabeFuer, weichtAb } from "./Gruppe.tsx";

const FELDER = ["absenderzeile", "firmenanschrift", "anschriftLinks", "anschriftOben"] as const satisfies readonly (keyof Blatt)[];

/** Absender und Stelle der Anschrift; ein Fensterumschlag nach DIN 5008 soll weiter passen */
export function AnschriftFelder({ eigeneFusszeile, ...felder }: BlattFelderProps & { eigeneFusszeile: boolean }) {
  const { blatt, onChange, disabled } = felder;
  const id = useId();
  const imFenster = stehtImFenster(blatt);
  const ohneAbsender = !blatt.absenderzeile || (!blatt.firmenanschrift && !eigeneFusszeile);
  return (
    <Gruppe titel="Absender und Anschrift" geaendert={weichtAb(blatt, FELDER)} onReset={() => onChange(vorgabeFuer(FELDER))} disabled={disabled}>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={blatt.absenderzeile}
          disabled={disabled}
          aria-describedby={`${id}-pflicht`}
          onChange={(event) => onChange({ absenderzeile: event.target.checked })}
        />
        Kleine Absenderzeile über der Anschrift
      </label>
      <div className={eigeneFusszeile ? "checkbox-hinted" : undefined}>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={blatt.firmenanschrift}
            disabled={disabled || eigeneFusszeile}
            aria-describedby={eigeneFusszeile ? `${id}-fuss` : `${id}-pflicht`}
            onChange={(event) => onChange({ firmenanschrift: event.target.checked })}
          />
          Anschrift der Firma in der Fußzeile
        </label>
        {eigeneFusszeile && (
          <span id={`${id}-fuss`} className="field-hint">
            Was in deiner eigenen Fußzeile steht, bestimmst du dort. Fehlt darin der Name, die Straße oder der Ort, bleibt die Absenderzeile.
          </span>
        )}
      </div>
      <div id={`${id}-pflicht`} aria-live="polite">
        {ohneAbsender && (
          <p className="banner banner-info">
            Name und Anschrift gehören auf jede Rechnung (§ 14 Abs. 4 Nr. 1 UStG). Ohne Briefpapier bleibt darum eine der beiden Stellen auf dem Blatt; mit
            Briefpapier muss die Anschrift darauf stehen.
          </p>
        )}
      </div>
      <div className="rand-felder-paar">
        <BlattZahlFeld {...felder} feld="anschriftLinks" label="Anschrift von links" describedBy={`${id}-fenster`} />
        <BlattZahlFeld {...felder} feld="anschriftOben" label="Anschrift von oben" describedBy={`${id}-fenster`} />
      </div>
      <div id={`${id}-fenster`} aria-live="polite">
        {!imFenster && <p className="banner banner-warn">So steht die Anschrift nicht mehr ganz im Fenster eines Umschlags nach DIN 5008, Form B.</p>}
      </div>
    </Gruppe>
  );
}

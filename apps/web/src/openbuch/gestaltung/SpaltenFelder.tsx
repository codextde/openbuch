import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Blatt, FESTE_SPALTEN, SPALTEN_NAMEN, TABELLEN_SPALTEN, type TabellenSpalte } from "@haben/core";
import { ButtonTip } from "../../components/ButtonTip.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Gruppe, vorgabeFuer, weichtAb } from "./Gruppe.tsx";

const RICHTUNGEN = [
  { richtung: -1, wohin: "weiter nach links", tip: "Nach links auf dem Blatt", icon: "arrow-up" },
  { richtung: 1, wohin: "weiter nach rechts", tip: "Nach rechts auf dem Blatt", icon: "arrow-down" },
] as const;

const SCHALTER = [
  { key: "einzelpreis", label: "Einzelpreis zeigen", hinweis: "In der E-Rechnung steht er weiter." },
  { key: "gtin", label: "GTIN zeigen", hinweis: "Sobald eine Position auf der Rechnung eine hat." },
  { key: "rabattSpalte", label: "Rabatt in eigener Spalte", hinweis: "Sonst steht er unter der Bezeichnung." },
] as const;

/** Tauscht eine Spalte mit ihrer Nachbarin */
function verschoben(folge: readonly TabellenSpalte[], key: TabellenSpalte, richtung: -1 | 1): TabellenSpalte[] {
  const neu = [...folge];
  const stelle = neu.indexOf(key);
  [neu[stelle], neu[stelle + richtung]] = [neu[stelle + richtung]!, neu[stelle]!];
  return neu;
}

const FELDER = ["spaltenFolge", "spaltenNamen", "einzelpreis", "gtin", "rabattSpalte"] as const satisfies readonly (keyof Blatt)[];

/** Ein geleertes Feld nimmt den eigenen Namen ganz heraus: Es gilt der übliche, und die Karte hat nichts zu speichern */
function umbenannt(namen: Blatt["spaltenNamen"], key: TabellenSpalte, name: string): Blatt["spaltenNamen"] {
  const { [key]: _bisher, ...andere } = namen;
  return name ? { ...andere, [key]: name } : andere;
}

/** Reihenfolge und Namen der Spalten; von oben nach unten in der Liste heißt von links nach rechts auf dem Blatt */
export function SpaltenFelder({ blatt, onChange }: { blatt: Blatt; onChange: (teil: Partial<Blatt>) => void }) {
  const id = useId();
  const [ansage, setAnsage] = useState("");
  const pfeile = useRef(new Map<string, HTMLButtonElement>());
  const folge = blatt.spaltenFolge.filter((key) => !FESTE_SPALTEN.has(key));
  const alle: TabellenSpalte[] = [TABELLEN_SPALTEN[0], ...folge, "net"];

  function verschieben(key: TabellenSpalte, richtung: -1 | 1) {
    const neu = verschoben(folge, key, richtung);
    flushSync(() => {
      onChange({ spaltenFolge: neu });
      setAnsage(`${SPALTEN_NAMEN[key]}: jetzt an Stelle ${neu.indexOf(key) + 2} von ${alle.length}`);
    });
    // Am Rand fehlt der gedrückte Pfeil, dann geht der Fokus an den anderen
    (pfeile.current.get(`${key}${richtung}`) ?? pfeile.current.get(`${key}${-richtung}`))?.focus();
  }

  return (
    <Gruppe titel="Spalten der Positionen" className="spalten-felder" geaendert={weichtAb(blatt, FELDER)} onReset={() => onChange(vorgabeFuer(FELDER))}>
      <p className="small muted" id={`${id}-zweck`}>
        Von links nach rechts. Eigene Namen gelten auf deutschen Belegen; „Pos.“ und der Betrag bleiben außen.
      </p>
      <ol className="spalten-liste" aria-label="Spalten der Positionen">
        {alle.map((key) => (
          <li key={key}>
            <label htmlFor={`${id}-${key}`}>{SPALTEN_NAMEN[key]}</label>
            <input
              id={`${id}-${key}`}
              className="zeilen-feld"
              autoComplete="off"
              maxLength={24}
              placeholder="Eigener Name"
              value={blatt.spaltenNamen[key] ?? ""}
              onChange={(event) => onChange({ spaltenNamen: umbenannt(blatt.spaltenNamen, key, event.target.value) })}
            />
            {RICHTUNGEN.map(({ richtung, wohin, tip, icon }) => {
              const stelle = folge.indexOf(key);
              const geht = stelle >= 0 && folge[stelle + richtung] !== undefined;
              return geht ? (
                <button
                  key={richtung}
                  ref={(knopf) => {
                    if (knopf) pfeile.current.set(`${key}${richtung}`, knopf);
                    else pfeile.current.delete(`${key}${richtung}`);
                  }}
                  type="button"
                  className="btn btn-ghost btn-icon"
                  aria-label={`${SPALTEN_NAMEN[key]} ${wohin}`}
                  onClick={() => verschieben(key, richtung)}
                >
                  <Icon name={icon} />
                  <ButtonTip>{tip}</ButtonTip>
                </button>
              ) : (
                <span key={richtung} className="btn-icon" aria-hidden="true" />
              );
            })}
          </li>
        ))}
      </ol>
      <p className="visually-hidden" aria-live="polite">
        {ansage}
      </p>
      {SCHALTER.map(({ key, label, hinweis }) => (
        <div key={key} className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={blatt[key]}
              aria-describedby={`${id}-${key}-hinweis`}
              onChange={(event) => onChange({ [key]: event.target.checked })}
            />
            {label}
          </label>
          <span className="field-hint" id={`${id}-${key}-hinweis`}>
            {hinweis}
          </span>
        </div>
      ))}
    </Gruppe>
  );
}

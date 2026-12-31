import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FilterLeiste, FilterSuche, zaehlerText } from "../../components/ListenFilter.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { getErweiterungen } from "../../server/functions/erweiterungen.ts";
import { ErweiterungZeile, type Verbindung } from "./ErweiterungZeile.tsx";
import { ERWEITERUNGEN, erweiterungPasst, KATEGORIEN, type Kategorie } from "./katalog.ts";

const ALLE_KATEGORIEN = Object.keys(KATEGORIEN) as Kategorie[];

/** Einstellungen › Erweiterungen: alles, womit sich OpenBuch verbindet, mit dem Stand jeder Verbindung */
export function ErweiterungenBereich() {
  const laden = useServerFn(getErweiterungen);
  const [stand, setStand] = useState<Verbindung[] | null>(null);
  const [fehler, setFehler] = useState(false);
  const [suche, setSuche] = useState("");
  const [nurMeine, setNurMeine] = useState(false);
  const [kategorie, setKategorie] = useState<Kategorie | "">("");
  useEffect(() => {
    void laden().then(setStand, () => setFehler(true));
  }, [laden]);
  if (fehler) return <NoticeBanner notice={{ tone: "danger", text: "Die Verbindungen ließen sich nicht laden. Lade die Seite neu." }} />;
  if (!stand) return null;

  const verbunden = new Set(stand.map((v) => v.erweiterung));
  const sichtbar = ERWEITERUNGEN.filter((e) => (!nurMeine || verbunden.has(e.id)) && (!kategorie || e.kategorie === kategorie) && erweiterungPasst(e, suche));
  const zuruecksetzen = () => {
    setSuche("");
    setNurMeine(false);
    setKategorie("");
  };
  return (
    <>
      <FilterLeiste label="Erweiterungen filtern" zaehler={zaehlerText(sichtbar.length, ERWEITERUNGEN.length, ["Erweiterung", "Erweiterungen"])}>
        <FilterSuche label="Suche" placeholder="Suchen: Name, Zweck" value={suche} onChange={setSuche} maxLength={100} />
        <div className="chip-row" role="group" aria-label="Verbunden">
          {[false, true].map((meine) => (
            <button
              key={String(meine)}
              type="button"
              className={nurMeine === meine ? "chip active" : "chip"}
              aria-pressed={nurMeine === meine}
              onClick={() => setNurMeine(meine)}
            >
              {meine ? "Nur meine" : "Alle"}
            </button>
          ))}
        </div>
        <Field label="Kategorie" hideLabel>
          {(control) => (
            <select {...control} value={kategorie} onChange={(event) => setKategorie(event.target.value as Kategorie | "")}>
              <option value="">Alle Kategorien</option>
              {ALLE_KATEGORIEN.map((k) => (
                <option key={k} value={k}>
                  {KATEGORIEN[k]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </FilterLeiste>
      {ALLE_KATEGORIEN.map((k) => {
        const zeilen = sichtbar.filter((e) => e.kategorie === k);
        return (
          zeilen.length > 0 && (
            <section key={k} className="card erweiterungen" aria-labelledby={`erweiterungen-${k}`}>
              <h2 id={`erweiterungen-${k}`}>{KATEGORIEN[k]}</h2>
              <ul>
                {zeilen.map((e) => (
                  <ErweiterungZeile key={e.id} erweiterung={e} verbindungen={stand.filter((v) => v.erweiterung === e.id)} onGetrennt={setStand} />
                ))}
              </ul>
            </section>
          )
        );
      })}
      {sichtbar.length === 0 && (
        <p className="muted" style={{ margin: 0 }}>
          {nurMeine && stand.length === 0 ? "Noch ist nichts verbunden." : "Dazu gibt es keine Erweiterung."}{" "}
          <button type="button" className="link-button" onClick={zuruecksetzen}>
            Filter zurücksetzen
          </button>
        </p>
      )}
    </>
  );
}

import { formatEuro } from "@haben/core";
import { Link, useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { ansichtErklaerung, ansichtText, ENTWICKLUNG_ANSICHTEN, type EntwicklungAnsicht } from "../../lib/geschaeftsentwicklung.ts";
import { jahrText, monateImJahr } from "../../lib/jahre.ts";
import { MonthlyChart } from "../../routes/_app/-auswertungen-teile.tsx";
import { getGeschaeftsentwicklung, saveEntwicklungAnsichtFn } from "../../server/functions/uebersicht.ts";
import { Field } from "../Field.tsx";

type Entwicklung = Awaited<ReturnType<typeof getGeschaeftsentwicklung>>;
type Versatz = 0 | 1;

const summe = (werte: readonly number[]) => werte.reduce((s, wert) => s + wert, 0);

/**
 * Einnahmen, Ausgaben und Ergebnis des Jahres mit Diagramm je Monat. Die Zahlen kommen nach der Seite: Das ganze Journal eines Jahres
 * auszuwerten dauert länger als der Rest der Übersicht. Bis die nächsten da sind, bleiben die alten stehen.
 */
export function Geschaeftsentwicklung({ gespeichert }: { gespeichert: EntwicklungAnsicht }) {
  const laden = useServerFn(getGeschaeftsentwicklung);
  const merken = useServerFn(saveEntwicklungAnsichtFn);
  // Vor heute liegt der Berichtstag nur, solange das neue Jahr noch keine Buchung hat
  const { berichtsTag, heute } = useRouteContext({ from: "/_app" });
  const [wahl, setWahl] = useState<{ ansicht: EntwicklungAnsicht; versatz: Versatz }>({
    ansicht: gespeichert,
    versatz: berichtsTag < heute ? 1 : 0,
  });
  const [daten, setDaten] = useState<Entwicklung | null>(null);
  const [fehler, setFehler] = useState("");
  const juengste = useRef(0);

  useEffect(() => {
    juengste.current += 1;
    const lauf = juengste.current;
    setFehler("");
    laden({ data: wahl }).then(
      (neu) => lauf === juengste.current && setDaten(neu),
      (error: unknown) => lauf === juengste.current && setFehler(errorMessage(error)),
    );
  }, [laden, wahl]);

  function waehle(ansicht: EntwicklungAnsicht) {
    setWahl({ ...wahl, ansicht });
    // Scheitert das Merken, gilt die Wahl bis zum nächsten Laden der Seite
    merken({ data: ansicht }).catch(() => undefined);
  }

  const aktuell = daten !== null && daten.ansicht === wahl.ansicht;
  return (
    <section className="card entwicklung" aria-labelledby="entwicklung-heading" aria-busy={!aktuell && !fehler}>
      <div className="chart-head">
        <h2 id="entwicklung-heading">Geschäftsentwicklung</h2>
        <fieldset className="fieldset-plain chip-row">
          <legend className="visually-hidden">Jahr</legend>
          {([0, 1] as const).map((versatz) => (
            <button
              key={versatz}
              type="button"
              className={wahl.versatz === versatz ? "chip active" : "chip"}
              aria-pressed={wahl.versatz === versatz}
              onClick={() => setWahl({ ...wahl, versatz })}
            >
              {versatz === 0 ? "Dieses Jahr" : "Letztes Jahr"}
            </button>
          ))}
        </fieldset>
      </div>
      {fehler ? (
        <div className="entwicklung-leer" role="alert">
          <p className="muted">{fehler}</p>
          <button type="button" className="btn btn-sm" onClick={() => setWahl({ ...wahl })}>
            Erneut laden
          </button>
        </div>
      ) : daten ? (
        <Zahlen daten={daten} />
      ) : (
        <p className="entwicklung-leer muted">Zahlen werden geladen …</p>
      )}
      <div className="entwicklung-fuss">
        <Field label="Berechnung">
          {(control) => (
            <select {...control} value={wahl.ansicht} onChange={(e) => waehle(e.target.value as EntwicklungAnsicht)}>
              {ENTWICKLUNG_ANSICHTEN.map((ansicht) => (
                <option key={ansicht} value={ansicht}>
                  {daten || ansicht !== "bwa" ? ansichtText(ansicht, daten?.form ?? "form43") : "Wie die Gewinnermittlung"}
                </option>
              ))}
            </select>
          )}
        </Field>
        <p className="small muted">{daten && ansichtErklaerung(wahl.ansicht, daten.form)}</p>
        <Link to="/auswertungen/bwa" search={{ zeitraum: "jahr", ...(daten ? { jahr: daten.jahr } : {}) }} className="btn">
          BWA öffnen
        </Link>
      </div>
    </section>
  );
}

function Zahlen({ daten }: { daten: Entwicklung }) {
  const { jahr, beginnMonat, einnahmen, ausgaben, ansicht, form, bis } = daten;
  const ein = summe(einnahmen);
  const aus = summe(ausgaben);
  const wj = { beginnMonat };
  const text = jahrText(jahr, wj);
  const brutto = ansicht.endsWith("brutto") || (ansicht === "bwa" && form === "form43");
  return (
    <>
      <dl className="entwicklung-summen">
        <div>
          <dt>
            <span className="swatch swatch-in" aria-hidden="true" /> Einnahmen
          </dt>
          <dd>{formatEuro(ein)}</dd>
        </div>
        <div>
          <dt>
            <span className="swatch swatch-out" aria-hidden="true" /> Ausgaben
          </dt>
          <dd>{formatEuro(aus)}</dd>
        </div>
        <div>
          <dt>{ein >= aus ? "Überschuss" : "Verlust"}</dt>
          <dd className={ein >= aus ? undefined : "betrag-negativ"}>{formatEuro(ein - aus)}</dd>
        </div>
        <div className="entwicklung-stand small muted">
          <dt className="visually-hidden">Zeitraum</dt>
          <dd>
            {text}, bis {formatDate(bis)}
          </dd>
        </div>
      </dl>
      <MonthlyChart
        jahr={text}
        monate={monateImJahr(jahr, beginnMonat)}
        einnahmen={einnahmen}
        ausgaben={ausgaben}
        art={brutto ? "brutto" : "ohne Umsatzsteuer"}
      />
    </>
  );
}

import { formatEuro, formatPercent, PLAN_KOSTENARTEN, planKostenartText, type BasisPoints, type PlanKostenart, type PlanZeile } from "@haben/core";
import { useState } from "react";
import type { PlanVorschlag } from "../server/modules/auswertungen/index.ts";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { prozentText, reglerEingabe } from "./PlanVorgaben.tsx";
import { ScrollBox } from "./ScrollTable.tsx";

/*
 * Veränderung je Kostenart am Vorschlag (AU-055): die Entwicklung der letzten zwei Jahre übernehmen, eigene Prozente eintragen oder alles
 * mit einem Klick zurücksetzen. Ohne eigenen Wert gilt die Veränderung für alles.
 */

export type PlanRaten = Partial<Record<PlanKostenart, BasisPoints>>;

interface PlanVeraenderungProps {
  zeilen: readonly PlanZeile[];
  entwicklung: PlanVorschlag["veraenderung"];
  regler: BasisPoints;
  raten: PlanRaten;
  onRaten: (raten: PlanRaten) => void;
  /** Ob ein Feld getippt und noch nicht übernommen ist */
  onOffen: (offen: boolean) => void;
}

export function PlanVeraenderung({ zeilen, entwicklung = [], regler, raten, onRaten, onOffen }: PlanVeraenderungProps) {
  const [offen, setOffen] = useState(Object.keys(raten).length > 0);
  const kostenarten = PLAN_KOSTENARTEN.filter((k) => zeilen.some((z) => z.kostenart === k && z.basis !== null && z.ausgenommen === null));
  if (kostenarten.length === 0) return null;
  const je = new Map(entwicklung.map((e) => [e.kostenart, e]));
  const vorgeschlagen = Object.fromEntries(entwicklung.flatMap((e) => (e.rate === null ? [] : [[e.kostenart, e.rate]]))) as PlanRaten;
  const setzen = (kostenart: PlanKostenart, rate: BasisPoints | null) => {
    const { [kostenart]: _, ...uebrige } = raten;
    onRaten(rate === null ? uebrige : { ...uebrige, [kostenart]: rate });
  };
  return (
    <EinklappAbschnitt id="plan-raten" titel="Veränderung je Kostenart" kurz="Eigene Prozente statt einer für alles" offen={offen} onOffen={setOffen}>
      <ScrollBox label="Veränderung je Kostenart">
        <table className="report-table">
          <caption className="visually-hidden">Veränderung je Kostenart</caption>
          <thead>
            <tr>
              <th scope="col">Kostenart</th>
              {entwicklung.length > 0 && (
                <>
                  <th scope="col" className="num plan-monat">
                    Jahr davor
                  </th>
                  <th scope="col" className="num plan-monat">
                    Zuletzt
                  </th>
                  <th scope="col" className="num">
                    Entwicklung
                  </th>
                </>
              )}
              <th scope="col" className="num">
                Veränderung in %
              </th>
            </tr>
          </thead>
          <tbody>
            {kostenarten.map((k) => {
              const e = je.get(k);
              const name = planKostenartText(k);
              return (
                <tr key={k}>
                  <th scope="row">{name}</th>
                  {entwicklung.length > 0 && (
                    <>
                      <td className="num plan-monat">{e ? formatEuro(e.davor) : ""}</td>
                      <td className="num plan-monat">{e ? formatEuro(e.zuletzt) : ""}</td>
                      <td className="num">{e?.rate == null ? "–" : `${e.rate > 0 ? "+" : ""}${formatPercent(e.rate)}`}</td>
                    </>
                  )}
                  <td className="num">
                    <RatenFeld key={raten[k] ?? "ohne"} name={name} rate={raten[k]} regler={regler} onRate={(rate) => setzen(k, rate)} onOffen={onOffen} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollBox>
      <div className="actions">
        {Object.keys(vorgeschlagen).length > 0 && (
          <button type="button" className="btn" onClick={() => onRaten(vorgeschlagen)}>
            Entwicklung übernehmen
          </button>
        )}
        {Object.keys(raten).length > 0 && (
          <button type="button" className="btn btn-ghost" onClick={() => onRaten({})}>
            Zurücksetzen
          </button>
        )}
      </div>
    </EinklappAbschnitt>
  );
}

interface RatenFeldProps {
  name: string;
  rate: BasisPoints | undefined;
  regler: BasisPoints;
  onRate: (rate: BasisPoints | null) => void;
  onOffen: (offen: boolean) => void;
}

/** Gilt mit Enter und beim Verlassen; leer heißt: die Veränderung für alles */
function RatenFeld({ name, rate, regler, onRate, onOffen }: RatenFeldProps) {
  const stand = rate === undefined ? "" : prozentText(rate);
  const [text, setText] = useState(stand);
  const eingabe = reglerEingabe(text);
  const uebernehmen = () => {
    if (eingabe.fehler) return;
    onOffen(false);
    if (text.trim() !== stand) onRate(text.trim() === "" ? null : eingabe.regler);
  };
  return (
    <input
      className="num plan-rate"
      aria-label={`Veränderung ${name} in %`}
      aria-invalid={eingabe.fehler ? true : undefined}
      title={eingabe.fehler ?? undefined}
      inputMode="text"
      autoComplete="off"
      placeholder={prozentText(regler)}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onOffen(e.target.value.trim() !== stand);
      }}
      onBlur={uebernehmen}
      onKeyDown={(e) => e.key === "Enter" && uebernehmen()}
    />
  );
}

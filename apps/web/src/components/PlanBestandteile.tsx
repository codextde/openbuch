import {
  einzelnUebernommen,
  formatEuro,
  formatTaxRate,
  planBestandteile,
  planKostenartText,
  planSteuersatz,
  planSteuersatzWaehlbar,
  planZeileSchluessel,
  TAX_RATES,
  type BwaForm,
  type PlanAnsichtZeile,
  type PlanSteuerregeln,
  type PlanZeile,
  type TaxRate,
} from "@haben/core";
import { HERKUNFT_TEXT, postenName } from "../lib/plan-posten.ts";
import { PlanPostenKnopf } from "./PlanPostenKnopf.tsx";
import type { PlanWerteZiel } from "./PlanWerteDialog.tsx";
import { ScrollBox } from "./ScrollTable.tsx";
import { Select } from "./Select.tsx";

/*
 * Woraus eine geöffnete Position des Plans besteht (#1611), am gespeicherten Plan mit dem Steuersatz, mit dem die
 * Liquiditätsvorschau den Rest rechnet (#3933).
 */

export interface PlanSteuer {
  regeln: PlanSteuerregeln;
  /** Erster Monat des Plans: Nach ihm richtet sich der Regelsatz */
  ab: string;
  /** Fehlt, wo man nur liest */
  onWahl: ((zeile: PlanZeile, satz: TaxRate) => void) | undefined;
}

interface PlanBestandteileProps {
  form: BwaForm;
  zeilen: readonly PlanZeile[];
  zeile: PlanAnsichtZeile;
  onAusnehmen: ((zeile: PlanZeile, knopf: HTMLElement) => void) | undefined;
  onAendern?: ((ziel: PlanWerteZiel) => void) | undefined;
  onVerwerfen?: ((zeile: PlanZeile) => void) | undefined;
  steuer: PlanSteuer | undefined;
  busy: boolean;
}

const SAETZE = TAX_RATES.map((satz) => ({ value: String(satz), label: formatTaxRate(satz) }));

/**
 * Der Satz einer Zeile: wählbar, nur zu lesen oder, wo er nichts bewirkt, leer. Beim Speichern bleibt die Auswahl frei: Gesperrt
 * bekäme sie am Handy den Fokus aus dem Blatt nicht zurück.
 */
function Steuersatz({ zeile, name, steuer: { regeln, ab, onWahl } }: { zeile: PlanZeile; name: string; steuer: PlanSteuer }) {
  if (!planSteuersatzWaehlbar(zeile, regeln)) return null;
  const satz = planSteuersatz(zeile, ab, regeln);
  if (!onWahl) return formatTaxRate(satz);
  return (
    <Select
      className="plan-satz"
      label={`Steuersatz ${name}`}
      value={String(satz)}
      options={SAETZE}
      onChange={(wert) => onWahl(zeile, Number(wert) as TaxRate)}
    />
  );
}

export function PlanBestandteile({ form, zeilen, zeile: { key, label }, onAusnehmen, onAendern, onVerwerfen, steuer, busy }: PlanBestandteileProps) {
  const bestandteile = planBestandteile(form, zeilen, key);
  const mehrereKostenarten = new Set(bestandteile.map((b) => b.zeile.kostenart)).size > 1;
  const mitAktion =
    (onAusnehmen !== undefined && bestandteile.some((b) => einzelnUebernommen(b.zeile))) ||
    (onAendern !== undefined && bestandteile.some((b) => b.zeile.herkunft === "position" || b.zeile.herkunft === "hand"));
  const mitSteuer = steuer && bestandteile.some((b) => planSteuersatzWaehlbar(b.zeile, steuer.regeln)) ? steuer : undefined;
  if (bestandteile.length === 0) return <p className="muted">Hier ist noch nichts geplant.</p>;
  return (
    <>
      <ScrollBox label={`Woraus ${label} besteht`}>
        <table className="report-table">
          <caption className="visually-hidden">Woraus {label} besteht</caption>
          <thead>
            <tr>
              <th scope="col">Bezeichnung</th>
              {mitSteuer && <th scope="col">Steuersatz</th>}
              <th scope="col" className="num">
                Jahr
              </th>
              {mitAktion && (
                <th scope="col">
                  <span className="visually-hidden">Aktion</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {bestandteile.map(({ zeile, jahr: betrag }) => {
              const { bezeichnung } = zeile;
              const kostenart = planKostenartText(zeile.kostenart);
              const mitArt = bezeichnung !== "" && mehrereKostenarten;
              const name = mitArt ? `${postenName(zeile)}, ${kostenart}` : postenName(zeile);
              return (
                <tr key={planZeileSchluessel(zeile)}>
                  <th scope="row">
                    {postenName(zeile)}
                    <div className="small muted">
                      {HERKUNFT_TEXT[zeile.herkunft]}
                      {mitArt && ` · ${kostenart}`}
                    </div>
                  </th>
                  {mitSteuer && (
                    <td>
                      <Steuersatz zeile={zeile} name={name} steuer={mitSteuer} />
                    </td>
                  )}
                  <td className="num">{formatEuro(betrag)}</td>
                  {mitAktion && (
                    <td className="num">
                      {zeile.herkunft === "position" && onAendern && (
                        <PlanPostenKnopf
                          name={`${name} ändern`}
                          text="Ändern"
                          busy={busy}
                          onClick={() => onAendern({ art: "position", kostenart: zeile.kostenart, zeile })}
                        />
                      )}
                      {zeile.herkunft === "hand" && onVerwerfen && (
                        <PlanPostenKnopf name={`${name} von Hand verwerfen`} text="Verwerfen" busy={busy} onClick={() => onVerwerfen(zeile)} />
                      )}
                      {onAusnehmen && einzelnUebernommen(zeile) && (
                        <PlanPostenKnopf
                          name={`${name}${mitArt ? "," : ""} nicht einplanen`}
                          text="Nicht einplanen"
                          busy={busy}
                          onClick={(knopf) => onAusnehmen(zeile, knopf)}
                        />
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollBox>
      {mitSteuer && (
        <p className="small muted">
          Die Liquiditätsvorschau schlägt den Steuersatz auf den Teil des Plans auf, den Rechnungen, Belege und Vorlagen noch nicht decken.
        </p>
      )}
    </>
  );
}

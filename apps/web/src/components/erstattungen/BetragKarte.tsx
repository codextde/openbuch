import {
  ARBEITGEBERANTEIL,
  type ArbeitgeberanteilRegel,
  type Erstattung,
  type ErstattungVorgabe,
  formatEuro,
  formatHundredths,
  MUTTERSCHAFTSGELD_JE_TAG,
  tageVon,
  U1_HOECHSTSATZ,
} from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { BetragFeld } from "../lohn/BetragFeld.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { ScrollTable } from "../ScrollTable.tsx";
import type { ErstattungDetail } from "./typen.ts";

/* Wie sich die Erstattung zusammensetzt; solange kein Antrag vermerkt ist, lassen sich Lohn und Regeln der Kasse anpassen */

const REGELN = (Object.entries(ARBEITGEBERANTEIL) as [ArbeitgeberanteilRegel, string][]).map(([value, label]) => ({ value, label }));

function Zeile({ name, wert, stark = false }: { name: string; wert: string; stark?: boolean }) {
  return (
    <tr>
      <th scope="row">{stark ? <strong>{name}</strong> : name}</th>
      <td className="num">{stark ? <strong>{wert}</strong> : wert}</td>
    </tr>
  );
}

function ZuschussZeilen({ stand }: { stand: ErstattungDetail }) {
  const z = stand.zuschuss;
  if (!z?.nettoJeTag || z.jeTag === null) return null;
  return (
    <>
      {z.monate.map((m) => (
        <Zeile key={m.name} name={`Netto ${m.name}`} wert={formatEuro(m.netto)} />
      ))}
      <Zeile name="Netto je Kalendertag" wert={formatEuro(z.nettoJeTag)} />
      <Zeile name="Mutterschaftsgeld der Kasse je Tag" wert={formatEuro(-MUTTERSCHAFTSGELD_JE_TAG)} />
      <Zeile name="Zuschuss je Kalendertag" wert={formatEuro(z.jeTag)} />
      <Zeile name="Kalendertage" wert={String(tageVon(stand.von, stand.bis).length)} />
    </>
  );
}

function Regeln({ stand, vorgabe, setVorgabe }: { stand: ErstattungDetail; vorgabe: ErstattungVorgabe; setVorgabe: (v: ErstattungVorgabe) => void }) {
  const u1 = stand.art === "krank";
  const { regel, pauschalsatz, satz, begrenzt } = vorgabe;
  const setze = (teil: Partial<ErstattungVorgabe>) => setVorgabe({ regel, pauschalsatz, satz, begrenzt, ...teil });
  return (
    <>
      <Optionsfelder
        label="Deine Beiträge zur Sozialversicherung"
        options={REGELN}
        value={vorgabe.regel}
        onChange={(regel) => setze({ regel })}
        describedBy="regel-hinweis"
      />
      <p id="regel-hinweis" className="field-hint" style={{ margin: 0 }}>
        Ob die Kasse deine Beiträge mit erstattet, steht in ihrer Satzung. OpenBuch merkt sich deine Wahl für {stand.kasse.name}.
      </p>
      {(u1 || vorgabe.regel === "pauschal") && (
        <div className="form-row cols-2">
          {u1 && (
            <BetragFeld
              label="Erstattungssatz in Prozent"
              value={vorgabe.satz}
              onChange={(satz) => setze({ satz })}
              hint={`Dein Tarif der Umlage U1, höchstens ${formatHundredths(U1_HOECHSTSATZ)} %`}
            />
          )}
          {vorgabe.regel === "pauschal" && (
            <BetragFeld label="Fester Satz in Prozent" value={vorgabe.pauschalsatz} onChange={(pauschalsatz) => setze({ pauschalsatz })} />
          )}
        </div>
      )}
      {u1 && stand.grenze !== null && stand.monatslohn > stand.grenze && (
        <div>
          <label className="checkbox">
            <input type="checkbox" checked={begrenzt} aria-describedby="grenze-hinweis" onChange={(e) => setze({ begrenzt: e.target.checked })} />
            Nur bis zur Beitragsbemessungsgrenze
          </label>
          <p id="grenze-hinweis" className="field-hint" style={{ margin: 0 }}>
            Der Lohn des Monats liegt über {formatEuro(stand.grenze)}. Manche Kassen erstatten nur bis dahin, auch das steht in der Satzung.
          </p>
        </div>
      )}
    </>
  );
}

export function BetragKarte({
  stand,
  fortgezahlt,
  vorgabe,
  rechnung,
  setFortgezahlt,
  setVorgabe,
}: {
  stand: ErstattungDetail;
  fortgezahlt: number;
  vorgabe: ErstattungVorgabe;
  rechnung: Erstattung;
  setFortgezahlt: (cents: number) => void;
  setVorgabe: (v: ErstattungVorgabe) => void;
}) {
  const aendern = useRecht("lohn") && !stand.antrag;
  const mutterschutz = stand.art === "mutterschutz";
  const gekuerzt = rechnung.beruecksichtigt < fortgezahlt;
  return (
    <section className="card stack" aria-labelledby="betrag-heading">
      <h2 id="betrag-heading" style={{ margin: 0 }}>
        Was du zurückbekommst
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        {formatDate(stand.von)} bis {formatDate(stand.bis)}, {stand.kasse.name}. Gerechnet aus der festgeschriebenen Abrechnung {stand.monatName}.
      </p>
      {stand.fortgezahlt === null && !stand.antrag && (
        <p className="banner" style={{ margin: 0 }}>
          Wie viel Lohn auf diese Zeit entfällt, lässt sich nicht ableiten. Trag ihn ein.
        </p>
      )}
      {aendern && !mutterschutz && (
        <>
          <BetragFeld
            label="Weitergezahlter Lohn (brutto)"
            value={fortgezahlt}
            onChange={setFortgezahlt}
            hint="Laufender Lohn für diese Zeit, ohne Einmalzahlungen und Überstunden"
          />
          <Regeln stand={stand} vorgabe={vorgabe} setVorgabe={setVorgabe} />
        </>
      )}
      <ScrollTable className="report-table">
        <tbody>
          {mutterschutz ? <ZuschussZeilen stand={stand} /> : <Zeile name="Weitergezahlter Lohn" wert={formatEuro(fortgezahlt)} />}
          {gekuerzt && <Zeile name="Davon bis zur Beitragsbemessungsgrenze" wert={formatEuro(rechnung.beruecksichtigt)} />}
          {rechnung.arbeitgeberanteil > 0 && <Zeile name="Deine Beiträge darauf" wert={formatEuro(rechnung.arbeitgeberanteil)} />}
          <Zeile name={mutterschutz ? "Erstattung" : `Erstattung ${formatHundredths(vorgabe.satz)} %`} wert={formatEuro(rechnung.betrag)} stark />
        </tbody>
      </ScrollTable>
    </section>
  );
}

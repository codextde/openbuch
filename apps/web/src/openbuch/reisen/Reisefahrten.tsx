import { formatEuro, formatQuantity } from "@haben/core";
import { useId } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { formatDate } from "../../lib/format.ts";
import { land } from "../../lib/land.ts";
import type { ReiseZustand } from "./use-reise.ts";
import { type FormFahrt, neuerSchluessel } from "./zustand.ts";

/* Fahrten mit dem privaten Fahrzeug, auch aus dem Fahrtenbuch */

export type Zeilenfehler = (feld: string) => string | undefined;

const neueFahrt = (datum: string): FormFahrt => ({ key: neuerSchluessel(), datum, strecke: "", km: "", fahrzeug: land.kilometergeld.fahrzeuge[0]!.id });

function Zeile(props: {
  x: FormFahrt;
  nummer: number;
  betrag: number;
  aendern: (teil: Partial<FormFahrt>) => void;
  entfernen: () => void;
  fehler: Zeilenfehler;
}) {
  const { x, nummer, betrag, aendern, entfernen, fehler } = props;
  return (
    <div role="group" aria-label={`Fahrt ${nummer}`} className="reisezeile reisezeile-fahrt">
      <Field label="Tag" error={fehler("datum")}>
        {(control) => <DatumFeld {...control} value={x.datum} onChange={(datum) => aendern({ datum })} required />}
      </Field>
      <Field label="Strecke" error={fehler("strecke")} className="reisezeile-text">
        {(control) => (
          <input
            {...control}
            value={x.strecke}
            maxLength={300}
            placeholder="Regensburg – Berlin und zurück"
            onChange={(e) => aendern({ strecke: e.target.value })}
            required
          />
        )}
      </Field>
      <Field label="Fahrzeug">
        {(control) => (
          <select {...control} value={x.fahrzeug} onChange={(e) => aendern({ fahrzeug: e.target.value })}>
            {land.kilometergeld.fahrzeuge.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Kilometer" error={fehler("km")} hint={betrag > 0 ? formatEuro(betrag) : undefined}>
        {(control) => (
          <input
            {...control}
            className="num"
            inputMode="decimal"
            value={x.km}
            onChange={(e) => aendern({ km: e.target.value.replace(/[^\d,.]/g, "") })}
            required
          />
        )}
      </Field>
      <button type="button" className="btn btn-ghost btn-icon btn-danger" aria-label={`Fahrt ${nummer} entfernen`} onClick={entfernen}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  );
}

/** Betriebliche Fahrten aus dem Fahrtenbuch, die in den Zeitraum fallen und noch nicht in der Reise stehen */
function AusDemFahrtenbuch({ z }: { z: ReiseZustand }) {
  const { f, aendern, umfeld } = z;
  const offene = (umfeld?.fahrten ?? []).filter((x) => x.privat && !x.schonIn && !f.fahrten.some((da) => da.tripId === x.tripId));
  if (offene.length === 0) return null;
  const uebernehmen = () =>
    aendern({
      fahrten: [
        ...f.fahrten.filter((x) => x.strecke !== "" || x.km !== ""),
        ...offene.map((x) => ({ ...neueFahrt(x.datum), strecke: x.strecke, km: formatQuantity(x.km).replaceAll(".", ""), tripId: x.tripId })),
      ],
      ...(f.anlass === "" && { anlass: offene[0]!.anlass }),
    });
  return (
    <div className="banner banner-info banner-aktion" role="note">
      <span>
        Im Fahrtenbuch {offene.length === 1 ? "steht eine Fahrt" : `stehen ${offene.length} Fahrten`} aus dieser Zeit:{" "}
        {offene
          .slice(0, 3)
          .map((x) => `${formatDate(x.datum)} ${x.strecke}`)
          .join(", ")}
        {offene.length > 3 && " …"}
      </span>
      <button type="button" className="btn btn-sm" onClick={uebernehmen}>
        Übernehmen
      </button>
    </div>
  );
}

export function Reisefahrten({ z, fehler }: { z: ReiseZustand; fehler: (key: string) => Zeilenfehler }) {
  const titel = useId();
  const { f, aendern, abrechnung } = z;
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Fahrten mit dem privaten Fahrzeug</h2>
      <AusDemFahrtenbuch z={z} />
      {f.fahrten.length > 0 && (
        <div className="reisezeilen">
          {f.fahrten.map((x, i) => (
            <Zeile
              key={x.key}
              x={x}
              nummer={i + 1}
              betrag={abrechnung.fahrten[i]?.betrag ?? 0}
              aendern={(teil) => aendern({ fahrten: f.fahrten.map((da) => (da.key === x.key ? { ...da, ...teil } : da)) })}
              entfernen={() => aendern({ fahrten: f.fahrten.filter((da) => da.key !== x.key) })}
              fehler={fehler(x.key)}
            />
          ))}
        </div>
      )}
      <div className="reise-fuss">
        <AddButton flush onClick={() => aendern({ fahrten: [...f.fahrten, neueFahrt(f.beginn)] })}>
          Fahrt hinzufügen
        </AddButton>
        {abrechnung.summen.kilometer > 0 && (
          <p className="reise-summe">
            Kilometergeld <strong className="amount">{formatEuro(abrechnung.summen.kilometer)}</strong>
          </p>
        )}
      </div>
    </section>
  );
}

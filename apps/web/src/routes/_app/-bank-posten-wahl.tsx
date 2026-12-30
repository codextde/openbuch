import { formatEuro, formatPercent, kontaktMitEmpfaenger } from "@haben/core";
import { type KeyboardEvent, useId, useRef } from "react";
import { Field, type FieldControlProps } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { formatDate } from "../../lib/format.ts";
import { itemLabel } from "./-bank-daten.ts";
import { type GewaehlterPosten, type Posten, skontoAngeboten, skontofrist, teilbetrag, usePostenSuche } from "./-bank-posten-zustand.ts";
import type { Zuordnung } from "./-bank-zuordnung-zustand.ts";

const KAESTCHEN = ".posten-liste input[type=checkbox][data-posten]";

/** Pfeil runter und hoch gehen durch die Kästchen der Treffer, vom ersten hoch zurück ins Suchfeld */
function pfeile(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const ziel = event.target as HTMLElement;
  const amSuchfeld = ziel instanceof HTMLInputElement && ziel.type === "search";
  if (!amSuchfeld && !ziel.matches(KAESTCHEN)) return;
  const kaestchen = [...event.currentTarget.querySelectorAll<HTMLInputElement>(KAESTCHEN)];
  const stelle = kaestchen.indexOf(ziel as HTMLInputElement);
  const naechstes =
    event.key === "ArrowDown"
      ? kaestchen[stelle + 1]
      : stelle > 0
        ? kaestchen[stelle - 1]
        : event.currentTarget.querySelector<HTMLInputElement>("input[type=search]");
  if (!naechstes) return;
  event.preventDefault();
  naechstes.focus();
}

/** Offene Rechnungen, Belege und Voranmeldungen suchen und einen oder mehrere anhaken */
export function PostenAuswahl({ z }: { z: Zuordnung }) {
  const { posten: wahl, detail, busy } = z;
  const { suche, setSuche, ergebnis, fehler, laedt } = usePostenSuche(detail);
  const gewaehlt = new Map(wahl.gewaehlt.map((g) => [g.posten.id, g]));
  // Was gewählt ist, bleibt auch zu sehen, wenn die Suche es nicht findet
  const uebrige = wahl.gewaehlt.map((g) => g.posten).filter((p) => !ergebnis.treffer.some((t) => t.id === p.id));
  const zeilen = [...uebrige, ...ergebnis.treffer];
  const richtung = Math.sign(detail.transaction.amount);
  const gruppen = [
    { name: richtung > 0 ? "Einnahmen" : "Ausgaben", zeilen: zeilen.filter((p) => Math.sign(p.open) === richtung) },
    {
      name: richtung > 0 ? "Gegenrechnen: Ausgaben und Erstattungen" : "Gegenrechnen: Gutschriften und Einnahmen",
      zeilen: zeilen.filter((p) => Math.sign(p.open) !== richtung),
    },
  ].filter((g) => g.zeilen.length > 0);
  const liste = useRef<HTMLDivElement>(null);
  const nichts = detail.posten.gesamt === 0;
  return (
    <div className="posten-wahl" onKeyDown={pfeile}>
      <Field
        label="Rechnung, Beleg oder Voranmeldung"
        hideLabel
        error={z.error("candidate")}
        hint={nichts && "Keine offenen Rechnungen, gebuchten Belege oder Voranmeldungen."}
      >
        {(control) => (
          <Suchfeld
            control={control}
            value={suche}
            onChange={setSuche}
            onEnter={() => {
              const [erster] = ergebnis.treffer;
              if (suche.trim() && !laedt && erster && !gewaehlt.has(erster.id)) wahl.umschalten(erster);
            }}
          />
        )}
      </Field>
      <p className="visually-hidden" role="status">
        {suche.trim() && !laedt ? `${ergebnis.gesamt} Treffer` : ""}
      </p>
      {fehler && <p className="small field-error">Die Suche hat nicht geklappt. Tippe noch einmal.</p>}
      {!nichts && (
        <div ref={liste} className="posten-liste" aria-busy={laedt || undefined}>
          {gruppen.map((gruppe) => (
            <fieldset key={gruppe.name} className="fieldset-plain" disabled={busy}>
              <legend className={gruppen.length > 1 ? "posten-gruppe" : "visually-hidden"}>{gruppe.name}</legend>
              {gruppe.zeilen.map((p) => (
                <PostenZeile key={p.id} posten={p} gewaehlt={gewaehlt.get(p.id)} z={z} />
              ))}
            </fieldset>
          ))}
          {zeilen.length === 0 && !laedt && !fehler && <p className="small muted posten-leer">Kein offener Posten passt zu „{suche.trim()}“.</p>}
          {ergebnis.gesamt > ergebnis.treffer.length && (
            <p className="small muted posten-leer">
              {ergebnis.treffer.length} von {ergebnis.gesamt.toLocaleString("de-DE")}. Die Suche findet auch die übrigen.
            </p>
          )}
        </div>
      )}
      {wahl.mehrere && <Stand z={z} />}
    </div>
  );
}

function Suchfeld({ control, value, onChange, onEnter }: { control: FieldControlProps; value: string; onChange: (text: string) => void; onEnter: () => void }) {
  return (
    <div className="posten-suche">
      <Icon name="search" size={16} />
      <input
        {...control}
        type="search"
        autoComplete="off"
        enterKeyHint="search"
        placeholder="Nummer, Name oder Betrag"
        maxLength={100}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          onEnter();
        }}
      />
    </div>
  );
}

function PostenZeile({ posten, gewaehlt, z }: { posten: Posten; gewaehlt: GewaehlterPosten | undefined; z: Zuordnung }) {
  const id = useId();
  const tag = z.tx.bookingDate;
  const frist = skontofrist(posten, tag);
  const vorzeichen = Math.sign(posten.open) === Math.sign(z.tx.amount) ? "" : "−";
  const teilweise = posten.gesamt !== null && posten.gesamt !== posten.open;
  return (
    <div className="posten-zeile" data-gewaehlt={gewaehlt ? "" : undefined}>
      <label htmlFor={id}>
        <input id={id} type="checkbox" className="row-check" data-posten={posten.id} checked={Boolean(gewaehlt)} onChange={() => z.posten.umschalten(posten)} />
        <span className="posten-text">
          <span className="posten-kopf">
            <span className="posten-name">{posten.type === "document" ? `Beleg ${posten.number || posten.partyName}` : itemLabel(posten)}</span>
            <span className="amount">
              {vorzeichen}
              {formatEuro(Math.abs(posten.open))}
            </span>
          </span>
          <span className="posten-neben">
            <span>
              {posten.type === "document" && !posten.number ? "" : `${kontaktMitEmpfaenger(posten.partyName, posten.empfaenger)} · `}
              {formatDate(posten.date)}
            </span>
            {teilweise && <span className="amount">von {formatEuro(Math.abs(posten.gesamt!))}</span>}
          </span>
          {frist && (
            <span className="posten-neben">
              Skonto {formatEuro(frist.amount)} bis {formatDate(frist.paidBy)}
            </span>
          )}
          {posten.gruende.length > 0 && <span className="posten-gruende">{posten.gruende.join(" · ")}</span>}
        </span>
      </label>
      {gewaehlt && z.posten.mehrere && <Teil g={gewaehlt} z={z} />}
    </div>
  );
}

/** Teil der Zahlung auf einen von mehreren Posten, auf Wunsch mit dem Rest als Skonto */
function Teil({ g, z }: { g: GewaehlterPosten; z: Zuordnung }) {
  const { posten } = g;
  const teil = teilbetrag(g);
  const rest = teil === null ? 0 : Math.abs(posten.open) - Math.abs(teil);
  const name = itemLabel(posten);
  const satz = rest > 0 && posten.open !== 0 ? Math.round((rest * 10_000) / Math.abs(posten.open)) : 0;
  return (
    <div className="posten-teil">
      <Field label="Davon zahlt der Umsatz" error={z.error(`posten-${posten.id}`)} className="tx-betrag">
        {(control) => (
          <input
            {...control}
            aria-label={`Teil der Zahlung für ${name}`}
            className="amount"
            inputMode="decimal"
            value={g.betrag}
            onChange={(e) => z.posten.setBetrag(posten.id, e.target.value)}
            style={{ textAlign: "right" }}
          />
        )}
      </Field>
      {skontoAngeboten(posten) && (
        <label className="checkbox">
          <input type="checkbox" checked={g.skonto} aria-label={`Rest von ${name} als Skonto`} onChange={(e) => z.posten.setSkonto(posten, e.target.checked)} />
          {g.skonto && rest > 0 ? `Rest ${formatEuro(rest)} als Skonto (${formatPercent(satz)})` : "Rest als Skonto"}
        </label>
      )}
    </div>
  );
}

/** Summe der gewählten Posten gegen den Umsatz: passt, zu viel oder was offen bleibt */
function Stand({ z }: { z: Zuordnung }) {
  const { gewaehlt, stand, summe, verteilen } = z.posten;
  return (
    <div className="posten-stand">
      <span role="status">
        <span className="amount">
          {gewaehlt.length === 1 ? "1 Posten" : `${gewaehlt.length} Posten`}, zusammen {formatEuro(Math.abs(summe))}
        </span>
        <strong data-art={stand.art}>
          {stand.art === "passt" && <Icon name="check" size={16} />}
          {stand.art === "passt" ? "Passt genau" : stand.art === "zuViel" ? `${formatEuro(stand.betrag)} zu viel` : `${formatEuro(stand.betrag)} bleiben offen`}
        </strong>
      </span>
      {stand.art === "zuViel" && (
        <button type="button" className="btn btn-sm" onClick={verteilen} disabled={z.busy}>
          Anteilig verteilen
        </button>
      )}
    </div>
  );
}

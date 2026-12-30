import { formatEuro, REISEKOSTEN_ART_KEYS, REISEKOSTEN_ARTEN, type ReisekostenArt } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { formatDate } from "../../lib/format.ts";
import type { Zeilenfehler } from "./Reisefahrten.tsx";
import type { ReiseZustand } from "./use-reise.ts";
import { type FormAusgabe, neuerSchluessel } from "./zustand.ts";

/* Belege zur Reise und Ausgaben ohne Beleg */

type Beleg = ReiseZustand["belege"][number];

const ZAHLUNG = { bank: "", privat: "privat bezahlt", kasse: "bar aus der Kasse bezahlt" } as const;

function Belegzeile({ b, z, fehler }: { b: Beleg; z: ReiseZustand; fehler: Zeilenfehler }) {
  const { f, aendern } = z;
  const gewaehlt = f.belege.find((x) => x.documentId === b.documentId);
  const bezahlt = b.zahlung === "kasse" || b.offen === 0;
  // Wann der Inhaber selbst bezahlt hat, entscheidet über das Jahr der Ausgabe in der EÜR; schon privat Bezahltes trägt den Tag am Beleg
  const selbstBezahlt = f.reisender === "inhaber" && b.zahlung === "bank";
  const angabe = (ausgelegt: boolean) => ({ ausgelegt, bezahltAm: ausgelegt && selbstBezahlt ? b.datum : null });
  const waehlen = (an: boolean) =>
    aendern({ belege: an ? [...f.belege, { documentId: b.documentId, ...angabe(!bezahlt && b.gebucht) }] : f.belege.filter((x) => x !== gewaehlt) });
  const setze = (teil: Partial<NonNullable<typeof gewaehlt>>) => aendern({ belege: f.belege.map((x) => (x === gewaehlt ? { ...x, ...teil } : x)) });
  const teil = b.offen !== null && b.offen > 0 && b.offen < b.betrag && `noch ${formatEuro(b.offen)} offen von ${formatEuro(b.betrag)}`;
  const meta = [formatDate(b.datum), b.offen === 0 ? "schon bezahlt" : ZAHLUNG[b.zahlung], teil, !b.gebucht && "noch nicht gebucht"]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="reisebeleg">
      <label className="checkbox">
        <input type="checkbox" checked={gewaehlt !== undefined} onChange={(e) => waehlen(e.target.checked)} />
        <span>
          {b.text}
          <span className="small muted">{meta}</span>
        </span>
      </label>
      {gewaehlt && b.gebucht && (gewaehlt.ausgelegt || !bezahlt) && (
        <label className="checkbox reisebeleg-ausgelegt">
          <input type="checkbox" checked={gewaehlt.ausgelegt} onChange={(e) => setze(angabe(e.target.checked))} />
          {f.reisender === "mitarbeiter" ? "Von der Person ausgelegt" : "Privat ausgelegt"}
        </label>
      )}
      <strong className="amount">{formatEuro(gewaehlt?.ausgelegt ? (b.offen ?? b.betrag) : b.betrag)}</strong>
      {gewaehlt?.ausgelegt && selbstBezahlt && (
        <Field label="Bezahlt am" className="reisebeleg-bezahlt" error={fehler("bezahltAm")} hint="An diesem Tag zählt die Ausgabe">
          {(control) => <DatumFeld {...control} value={gewaehlt.bezahltAm ?? b.datum} min={b.datum} onChange={(bezahltAm) => setze({ bezahltAm })} required />}
        </Field>
      )}
    </li>
  );
}

export function Reisebelege({ z, fehler }: { z: ReiseZustand; fehler: (key: string) => Zeilenfehler }) {
  const titel = useId();
  const { f, belege } = z;
  const [alle, setAlle] = useState(false);
  const gewaehlt = (b: Beleg) => f.belege.some((x) => x.documentId === b.documentId);
  // Gewählte und Belege aus den Tagen der Reise zuerst; der Rest steht hinter „weitere“
  const nah = (b: Beleg) => b.datum >= f.beginn && b.datum <= f.ende;
  const sortiert = [...belege].sort((a, b) => Number(gewaehlt(b)) - Number(gewaehlt(a)) || Number(nah(b)) - Number(nah(a)) || b.datum.localeCompare(a.datum));
  const sichtbar = alle ? sortiert : sortiert.filter((b) => gewaehlt(b) || nah(b));
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Belege zur Reise</h2>
      <p className="small muted">
        Hotel, Bahn, Flug, Taxi: Lade die Rechnungen unter <Link to="/belege">Belege</Link> hoch und wähle sie hier aus. So zählt auch die Vorsteuer. Was die
        reisende Person selbst bezahlt hat, bekommt sie mit der Reise zurück.
      </p>
      {sichtbar.length > 0 ? (
        <ul className="reisebelege">
          {sichtbar.map((b) => (
            <Belegzeile key={b.documentId} b={b} z={z} fehler={fehler(b.documentId)} />
          ))}
        </ul>
      ) : (
        <p className="small muted">Aus den Tagen der Reise gibt es keine Belege.</p>
      )}
      {sortiert.length > sichtbar.length && (
        <button type="button" className="btn btn-sm reise-weitere" onClick={() => setAlle(true)}>
          Belege aus der Zeit davor und danach zeigen ({sortiert.length - sichtbar.length})
        </button>
      )}
    </section>
  );
}

const neueAusgabe = (datum: string): FormAusgabe => ({ key: neuerSchluessel(), datum, art: "nebenkosten", text: "", betrag: "" });

function Ausgabezeile(props: { x: FormAusgabe; nummer: number; aendern: (teil: Partial<FormAusgabe>) => void; entfernen: () => void; fehler: Zeilenfehler }) {
  const { x, nummer, aendern, entfernen, fehler } = props;
  return (
    <div role="group" aria-label={`Ausgabe ${nummer}`} className="reisezeile reisezeile-ausgabe">
      <Field label="Tag" error={fehler("datum")}>
        {(control) => <DatumFeld {...control} value={x.datum} onChange={(datum) => aendern({ datum })} required />}
      </Field>
      <Field label="Art">
        {(control) => (
          <select {...control} value={x.art} onChange={(e) => aendern({ art: e.target.value as ReisekostenArt })}>
            {REISEKOSTEN_ART_KEYS.map((art) => (
              <option key={art} value={art}>
                {REISEKOSTEN_ARTEN[art]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Text" className="reisezeile-text">
        {(control) => <input {...control} value={x.text} maxLength={300} placeholder="Parkhaus Messe" onChange={(e) => aendern({ text: e.target.value })} />}
      </Field>
      <Field label="Betrag" error={fehler("betrag")}>
        {(control) => (
          <input {...control} className="num" inputMode="decimal" value={x.betrag} onChange={(e) => aendern({ betrag: e.target.value })} required />
        )}
      </Field>
      <button type="button" className="btn btn-ghost btn-icon btn-danger" aria-label={`Ausgabe ${nummer} entfernen`} onClick={entfernen}>
        <Icon name="trash" size={16} />
      </button>
    </div>
  );
}

export function Reiseausgaben({ z, fehler }: { z: ReiseZustand; fehler: (key: string) => Zeilenfehler }) {
  const titel = useId();
  const { f, aendern } = z;
  return (
    <section className="form-section" aria-labelledby={titel}>
      <h2 id={titel}>Ausgaben ohne Rechnung</h2>
      <p className="small muted">Parkuhr, Gepäckaufbewahrung, Trinkgeld. Hebe Quittungen auf; Vorsteuer gibt es hier nicht.</p>
      {f.ausgaben.length > 0 && (
        <div className="reisezeilen">
          {f.ausgaben.map((x, i) => (
            <Ausgabezeile
              key={x.key}
              x={x}
              nummer={i + 1}
              aendern={(teil) => aendern({ ausgaben: f.ausgaben.map((da) => (da.key === x.key ? { ...da, ...teil } : da)) })}
              entfernen={() => aendern({ ausgaben: f.ausgaben.filter((da) => da.key !== x.key) })}
              fehler={fehler(x.key)}
            />
          ))}
        </div>
      )}
      <AddButton flush onClick={() => aendern({ ausgaben: [...f.ausgaben, neueAusgabe(f.beginn)] })}>
        Ausgabe hinzufügen
      </AddButton>
    </section>
  );
}

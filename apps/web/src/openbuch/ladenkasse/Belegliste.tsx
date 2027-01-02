import { datumDeutsch, formatEuro } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import type { getKassenbelege } from "../../server/functions/ladenkasse.ts";
import type { Belegzeile } from "./daten.ts";

type Belege = Awaited<ReturnType<typeof getKassenbelege>>;
export interface Belegwahl {
  kasse?: string | undefined;
  von?: string | undefined;
  bis?: string | undefined;
  suche?: string | undefined;
  seite?: number | undefined;
}

export const VORGANG: Record<Belegzeile["art"], string> = {
  verkauf: "Verkauf",
  storno: "Storno",
  bewegung: "Geldbewegung",
  rechnung: "Rechnung bezahlt",
  differenz: "Differenz beim Zählen",
};

function Zustand({ beleg }: { beleg: Belegzeile }) {
  if (beleg.abgebrochen) return <Status>Abgebrochen</Status>;
  if (beleg.storniertMit !== null) return <Status detail={`mit Beleg ${beleg.storniertMit}`}>Storniert</Status>;
  if (beleg.ausfall !== null)
    return (
      <Status tone="warn" emphasis="notice" hinweis={beleg.ausfall}>
        Ohne TSE
      </Status>
    );
  return <Status tone="ok">Signiert</Status>;
}

function Filter({ wahl, kassen, alles }: { wahl: Belegwahl; kassen: Belege["kassen"]; alles: boolean }) {
  const navigate = useNavigate();
  const [suche, setSuche] = useState(wahl.suche ?? "");
  const gehe = (neu: Belegwahl) => void navigate({ to: "/ladenkasse", search: { ...wahl, seite: undefined, ...neu }, replace: true });
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    gehe({ suche: suche.trim() || undefined });
  };
  return (
    <form className="lk-filter" role="search" aria-label="Belege filtern" noValidate onSubmit={absenden}>
      {kassen.length > 1 && (
        <Field label="Kasse">
          {(feld) => (
            <Select
              {...feld}
              value={wahl.kasse ?? ""}
              onChange={(kasse) => gehe({ kasse: kasse || undefined })}
              options={[{ value: "", label: "Alle Kassen" }, ...kassen.map((k) => ({ value: k.id, label: k.test ? `${k.name} (Test)` : k.name }))]}
            />
          )}
        </Field>
      )}
      {alles && (
        <>
          <Field label="Von">{(feld) => <DatumFeld {...feld} value={wahl.von ?? ""} onChange={(von) => gehe({ von: von || undefined })} />}</Field>
          <Field label="Bis">{(feld) => <DatumFeld {...feld} value={wahl.bis ?? ""} onChange={(bis) => gehe({ bis: bis || undefined })} />}</Field>
        </>
      )}
      <Field label="Belegnummer oder Artikel">
        {(feld) => <input {...feld} type="search" maxLength={100} value={suche} onChange={(event) => setSuche(event.target.value)} />}
      </Field>
      <button type="submit" className="btn">
        Suchen
      </button>
    </form>
  );
}

/** Alle Belege der Ladenkassen, die neuesten zuerst; gefiltert wird in der Adresse, damit „Zurück“ dorthin führt */
export function Belegliste({ daten: { belege, kassen, weitere, alles }, wahl }: { daten: Belege; wahl: Belegwahl }) {
  const seite = wahl.seite ?? 0;
  const gefiltert = Boolean(wahl.kasse || wahl.von || wahl.bis || wahl.suche || seite);
  return (
    <section className="card stack" aria-labelledby="lk-belege">
      <h2 id="lk-belege" style={{ margin: 0 }}>
        Belege
      </h2>
      {!alles && (
        <p className="muted" style={{ margin: 0 }}>
          Seit dem letzten Abschluss. Einen älteren Beleg findest du mit seiner Nummer.
        </p>
      )}
      {(belege.length > 0 || gefiltert || !alles) && <Filter key={wahl.suche} wahl={wahl} kassen={kassen} alles={alles} />}
      {belege.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          {gefiltert
            ? "Dazu gibt es keinen Beleg."
            : alles
              ? "Noch kein Beleg. Der erste entsteht mit dem ersten Verkauf."
              : "Seit dem letzten Abschluss gab es keinen Beleg."}
        </p>
      ) : (
        <table className="report-table stack-table lk-belege">
          <thead>
            <tr>
              <th scope="col">Beleg</th>
              <th scope="col">Zeit</th>
              <th scope="col">Vorgang</th>
              <th scope="col">Stand</th>
              <th scope="col" className="num">
                Betrag
              </th>
            </tr>
          </thead>
          <tbody>
            {belege.map((b) => (
              <tr key={b.id}>
                <th scope="row" data-label="Beleg">
                  <Link to="/ladenkasse/beleg/$id" params={{ id: b.id }}>
                    {b.nummer}
                  </Link>
                  {kassen.length > 1 && <span className="small muted"> {b.kasse}</span>}
                </th>
                <td data-label="Zeit">{formatDateTime(b.ende)}</td>
                <td data-label="Vorgang">
                  {VORGANG[b.art]}
                  {b.zahlart && <span className="small muted"> {b.zahlart}</span>}
                  {b.notiz && <span className="small muted lk-notiz">{b.notiz}</span>}
                </td>
                <td data-label="Stand">
                  <Zustand beleg={b} />
                </td>
                <td className="num" data-label="Betrag">
                  {b.abgebrochen ? "" : formatEuro(b.summe)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {(seite > 0 || weitere) && (
        <nav className="actions" aria-label="Seiten">
          {seite > 0 && (
            <Link to="/ladenkasse" search={{ ...wahl, seite: seite - 1 || undefined }} className="btn">
              Neuere
            </Link>
          )}
          {weitere && (
            <Link to="/ladenkasse" search={{ ...wahl, seite: seite + 1 }} className="btn">
              Ältere
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}

export const zeitraumText = (von: string, bis: string) => (von === bis ? datumDeutsch(von) : `${datumDeutsch(von)} bis ${datumDeutsch(bis)}`);

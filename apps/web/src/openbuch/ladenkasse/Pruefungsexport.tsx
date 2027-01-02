import { datumDeutsch, formatEuro, kalenderjahr, kalenderjahrZeitraum } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bereiteKassenexportVorFn, type getKassenpruefung } from "../../server/functions/ladenkasse.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Pruefung = Awaited<ReturnType<typeof getKassenpruefung>>;
type Vorschau = Awaited<ReturnType<typeof bereiteKassenexportVorFn>>;

const mehr = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/** Export für Kassennachschau und Außenprüfung (§ 146d, § 147 Abs. 6 AO): DSFinV-K und die Aufzeichnungen der TSE */
export function Pruefungsexport({ kassen }: { kassen: Pruefung["kassen"] }) {
  const heute = useHeute();
  const bereite = useServerFn(bereiteKassenexportVorFn);
  const darfHolen = useRecht("steuern");
  const { busy, notice, run } = useAction();
  const [kasseId, setKasseId] = useState(kassen[0]?.id ?? "");
  const [von, setVon] = useState(kalenderjahrZeitraum(kalenderjahr(heute)).von);
  const [bis, setBis] = useState(heute);
  const [fertig, setFertig] = useState<Vorschau | null>(null);
  const pruefung = useSubmitCheck({
    von: von ? null : "Trag den ersten Tag ein.",
    bis: !bis ? "Trag den letzten Tag ein." : von && bis < von ? "Der Zeitraum endet vor seinem Anfang." : null,
  });
  if (kassen.length === 0) return null;
  const adresse = `/api/ladenkasse/finanzamt?${new URLSearchParams({ kasseId, von, bis })}`;
  const aendere = (setze: (wert: string) => void) => (wert: string) => {
    setze(wert);
    setFertig(null);
  };
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    if (pruefung.check()) void run(async () => setFertig(await bereite({ data: { kasseId, von, bis } })));
  };
  return (
    <form ref={pruefung.form} className="card stack" noValidate onSubmit={absenden} aria-labelledby="lk-export">
      <h2 id="lk-export" style={{ margin: 0 }}>
        Daten für eine Prüfung
      </h2>
      <p style={{ margin: 0 }}>
        Steht jemand vom Finanzamt im Laden oder kündigt eine Prüfung an, gibst du ihm diese Datei: alle Belege nach DSFinV-K 2.4 und die Aufzeichnungen deiner
        TSE.
      </p>
      <div className="lk-filter">
        {kassen.length > 1 && (
          <Field label="Kasse">
            {(feld) => (
              <Select
                {...feld}
                value={kasseId}
                onChange={aendere(setKasseId)}
                options={kassen.map((k) => ({ value: k.id, label: k.test ? `${k.name} (Test)` : k.name }))}
              />
            )}
          </Field>
        )}
        <Field label="Von" error={pruefung.error("von")}>
          {(feld) => <DatumFeld {...feld} value={von} onChange={aendere(setVon)} required />}
        </Field>
        <Field label="Bis" error={pruefung.error("bis")}>
          {(feld) => <DatumFeld {...feld} value={bis} onChange={aendere(setBis)} required />}
        </Field>
      </div>
      <NoticeBanner notice={notice} />
      {fertig && (
        <div className="stack" role="status">
          <p style={{ margin: 0 }}>
            {fertig.abschluesse === 0
              ? "In diesem Zeitraum hat die Kasse keinen Abschluss."
              : `Bereit: ${mehr(fertig.abschluesse, "Abschluss", "Abschlüsse")} mit ${mehr(fertig.belege, "Beleg", "Belegen")}.`}
          </p>
          {fertig.besonderheiten.length > 0 && (
            <div className="banner banner-warn stack">
              <p style={{ margin: 0 }}>Das steht so auch in der Datei LIESMICH.txt:</p>
              {fertig.besonderheiten.map(({ titel, zeilen }) => (
                <div key={titel} role="group" aria-label={titel}>
                  <strong>{titel}</strong>
                  <ul className="lk-besonderheiten">
                    {zeilen.map((zeile) => (
                      <li key={zeile}>{zeile}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="actions">
        {(fertig ? fertig.abschluesse > 0 : !darfHolen) && (
          <a className="btn btn-primary" href={adresse} download>
            Herunterladen
          </a>
        )}
        {!fertig && darfHolen && (
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird vorbereitet …" : "Vorbereiten"}
          </button>
        )}
      </div>
    </form>
  );
}

export function Ausfallliste({ ausfaelle }: { ausfaelle: Pruefung["ausfaelle"] }) {
  return (
    <section className="card stack" aria-labelledby="lk-ausfaelle">
      <h2 id="lk-ausfaelle" style={{ margin: 0 }}>
        Ausfälle der TSE
      </h2>
      {ausfaelle.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine. Fällt die TSE aus, hält OpenBuch Anfang, Ende und Grund von selbst fest.
        </p>
      ) : (
        <table className="report-table stack-table">
          <thead>
            <tr>
              <th scope="col">Beginn</th>
              <th scope="col">Ende</th>
              <th scope="col">TSE</th>
              <th scope="col">Grund</th>
              <th scope="col" className="num">
                Belege
              </th>
            </tr>
          </thead>
          <tbody>
            {ausfaelle.map((a) => (
              <tr key={a.id}>
                <th scope="row" data-label="Beginn">
                  {formatDateTime(a.beginn)}
                </th>
                <td data-label="Ende">
                  {a.ende ? (
                    formatDateTime(a.ende)
                  ) : (
                    <Status tone="danger" emphasis="urgent">
                      Dauert an
                    </Status>
                  )}
                </td>
                <td data-label="TSE">{a.tse}</td>
                <td data-label="Grund">
                  {a.gruende.map(({ seit, text }, i) => (
                    <span key={text} className="lk-notiz">
                      {i > 0 && `Seit ${formatDateTime(seit)}: `}
                      {text}
                    </span>
                  ))}
                </td>
                <td className="num" data-label="Belege">
                  {a.belege}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Bargeld und Zahlungen von Kunden aus der Zeit der Ladenkasse, die jemand ohne sie eingetragen hat */
export function NebenDerKasse({ daneben }: { daneben: Pruefung["daneben"] }) {
  if (daneben.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="lk-daneben">
      <h2 id="lk-daneben" style={{ margin: 0 }}>
        Nicht über die Ladenkasse
      </h2>
      <p style={{ margin: 0 }}>Geld von Kunden, das während des Betriebs der Ladenkasse ohne sie in die Bücher kam. Auch diese Liste liegt dem Export bei.</p>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">Tag</th>
            <th scope="col">Woher</th>
            <th scope="col" className="num">
              Betrag
            </th>
          </tr>
        </thead>
        <tbody>
          {daneben.map(({ datum, betrag, text }, i) => (
            <tr key={`${datum}-${i}`}>
              <th scope="row" data-label="Tag">
                {datumDeutsch(datum)}
              </th>
              <td data-label="Woher">{text}</td>
              <td className="num" data-label="Betrag">
                {formatEuro(betrag)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

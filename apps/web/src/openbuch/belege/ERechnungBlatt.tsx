import type { ERechnungAnsicht } from "@haben/dokumente";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { errorMessage } from "../../lib/format.ts";
import { getERechnung } from "../../server/functions/openbuch-belege.ts";

type Angaben = ERechnungAnsicht["kopf"];

/** E-Rechnung als lesbares Blatt: was in der Datei steht, ohne Umrechnung */
export function ERechnungBlatt({ belegId, ansicht }: { belegId: string; ansicht: ERechnungAnsicht }) {
  return (
    <section className="card e-rechnung" aria-label="Inhalt der E-Rechnung">
      <h2>{ansicht.titel}</h2>
      <Liste angaben={ansicht.kopf} />
      <div className="e-rechnung-parteien">
        <Block titel="Von" angaben={ansicht.verkaeufer} />
        <Block titel="An" angaben={ansicht.kaeufer} />
        {ansicht.weitere.map((w) => (
          <Block key={w.titel} titel={w.titel} angaben={w.angaben} />
        ))}
      </div>
      {ansicht.zeilen.length > 0 && <Positionen zeilen={ansicht.zeilen} weitere={ansicht.weitereZeilen} />}
      <Summen ansicht={ansicht} />
      <Block titel="Zahlung" angaben={ansicht.zahlung} />
      {ansicht.hinweise.length > 0 && (
        <div>
          <h3>Hinweise des Lieferanten</h3>
          {ansicht.hinweise.map((h) => (
            <p key={h} className="e-rechnung-hinweis">
              {h}
            </p>
          ))}
        </div>
      )}
      <Anhaenge belegId={belegId} anhaenge={ansicht.anhaenge} />
    </section>
  );
}

function Liste({ angaben }: { angaben: Angaben }) {
  if (angaben.length === 0) return null;
  return (
    <dl className="e-rechnung-angaben">
      {angaben.map((a) => (
        <div key={`${a.name}-${a.wert}`}>
          <dt>{a.name}</dt>
          <dd>{a.wert}</dd>
        </div>
      ))}
    </dl>
  );
}

function Block({ titel, angaben }: { titel: string; angaben: Angaben }) {
  if (angaben.length === 0) return null;
  return (
    <div>
      <h3>{titel}</h3>
      <Liste angaben={angaben} />
    </div>
  );
}

function Positionen({ zeilen, weitere }: { zeilen: ERechnungAnsicht["zeilen"]; weitere: number }) {
  return (
    <div>
      <h3>Positionen</h3>
      <ul className="e-rechnung-positionen">
        {zeilen.map((z) => (
          <li key={z.nummer}>
            <div className="e-rechnung-position">
              <span>
                <span className="muted">{z.nummer}</span> {z.name}
              </span>
              <span className="num">{z.netto}</span>
            </div>
            <p className="small muted">{[z.menge && z.preis ? `${z.menge} × ${z.preis}` : z.menge || z.preis, z.satz].filter(Boolean).join(" · ")}</p>
            {z.beschreibung && <p className="small muted">{z.beschreibung}</p>}
            {z.zusatz.map((t) => (
              <p key={t} className="small muted">
                {t}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {weitere > 0 && <p className="small muted">Weitere {weitere.toLocaleString("de-DE")} Positionen stehen in der Datei.</p>}
    </div>
  );
}

function Summen({ ansicht: { nachlaesse, steuern, summen } }: { ansicht: ERechnungAnsicht }) {
  return (
    <dl className="e-rechnung-summen">
      {nachlaesse.map((n) => (
        <div key={`${n.text}-${n.betrag}`}>
          <dt>{n.text}</dt>
          <dd>{n.betrag}</dd>
        </div>
      ))}
      {steuern.map((s) => (
        <div key={`${s.satz}-${s.netto}-${s.grund}`}>
          <dt>
            {s.satz} auf {s.netto}
            {s.grund && <span className="small muted"> {s.grund}</span>}
          </dt>
          <dd>{s.steuer}</dd>
        </div>
      ))}
      {summen.map((s) => (
        <div key={s.name} className={s.stark ? "e-rechnung-summe-stark" : undefined}>
          <dt>{s.name}</dt>
          <dd>{s.betrag}</dd>
        </div>
      ))}
    </dl>
  );
}

const groesse = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

function Anhaenge({ belegId, anhaenge }: { belegId: string; anhaenge: ERechnungAnsicht["anhaenge"] }) {
  if (anhaenge.length === 0) return null;
  return (
    <div>
      <h3>Anhänge</h3>
      <ul className="e-rechnung-anhaenge">
        {anhaenge.map((a) => (
          <li key={`${a.platz}-${a.name}`}>
            {a.platz === null ? (
              // Eine Adresse aus einer fremden Datei bleibt Text: Was dahinter liegt, hat niemand geprüft
              <span>
                {a.name}: <span className="mono">{a.uri}</span>
              </span>
            ) : (
              <a href={`/api/e-rechnung/${belegId}?anhang=${a.platz}`} download>
                {a.name}
              </a>
            )}
            {a.platz !== null && <span className="small muted"> {groesse(a.groesse)}</span>}
            {a.beschreibung && <p className="small muted">{a.beschreibung}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Stand = { art: "laedt" } | { art: "da"; ansicht: ERechnungAnsicht | null } | { art: "fehler"; text: string };

/** Lädt die Ansicht selbst, wo nur die Datei bekannt ist: Fenster der Belegliste und Vorschau in der Bank */
export function ERechnungVorschau({ belegId }: { belegId: string }) {
  const load = useServerFn(getERechnung);
  const [stand, setStand] = useState<Stand>({ art: "laedt" });
  useEffect(() => {
    // let: Kommt die Antwort erst nach dem Wechsel zum nächsten Beleg, gilt sie nicht mehr
    let aktiv = true;
    setStand({ art: "laedt" });
    load({ data: belegId }).then(
      (e) => aktiv && setStand({ art: "da", ansicht: e?.ansicht ?? null }),
      (error: unknown) => aktiv && setStand({ art: "fehler", text: errorMessage(error) }),
    );
    return () => {
      aktiv = false;
    };
  }, [load, belegId]);
  if (stand.art === "da" && stand.ansicht) return <ERechnungBlatt belegId={belegId} ansicht={stand.ansicht} />;
  return (
    <section className="card">
      {stand.art === "laedt" && (
        <p className="muted" role="status" style={{ margin: 0 }}>
          Lädt …
        </p>
      )}
      {stand.art === "fehler" && (
        <div className="banner banner-danger" role="alert">
          <Icon name="alert" />
          <span>{stand.text}</span>
        </div>
      )}
      {stand.art === "da" && <NichtLesbar belegId={belegId} />}
    </section>
  );
}

export function NichtLesbar({ belegId }: { belegId: string }) {
  return (
    <p className="muted" style={{ margin: 0 }}>
      Diese XML-Datei lässt sich nicht als Rechnung lesen. <NewTabLink href={`/api/beleg/${belegId}`}>Datei öffnen</NewTabLink>
    </p>
  );
}

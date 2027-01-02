import { formatEuro } from "@haben/core";
import { useId, useState } from "react";
import { KartenZeilen } from "./KartenZeilen.tsx";
import { antwortText, type Frage, type Karte, type Lesartantwort, richtungText, verschiedene } from "./texte.ts";
import type { KartenAntworten } from "./use-karten-antwort.ts";

/*
 * Firmenkarten: Welches Vorzeichen eine Ausgabe trägt, beschreibt der Anbieter nicht überall. OpenBuch zeigt die neuesten Buchungen und
 * fragt, was mit ihnen war; die Vorzeichen der Schnittstelle kennt der Mensch nicht.
 */

interface Props {
  frage: Frage;
  guthaben: Karte["guthaben"];
  anbieter: string;
  darf: boolean;
  antworten: KartenAntworten;
  /** In der Karte eines Einrichtungsschritts statt als eigene */
  imSchritt: boolean;
}

function Auswahl({
  optionen,
  gewaehlt,
  onWahl,
  gesperrt,
}: {
  optionen: Lesartantwort[];
  gewaehlt: Lesartantwort | undefined;
  onWahl: (a: Lesartantwort) => void;
  gesperrt: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="choice-group" disabled={gesperrt}>
      <legend>Was stimmt?</legend>
      {optionen.map((a) => (
        <label key={a.lesart} className="checkbox">
          <input type="radio" name={name} checked={a === gewaehlt} onChange={() => onWahl(a)} />
          <span>{antwortText(a, optionen)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Folgen({ antwort }: { antwort: Lesartantwort }) {
  const { dagegen, danachOffen } = antwort;
  return (
    <>
      {dagegen > 0 && (
        <div className="banner banner-warn">
          {dagegen === 1 ? "Eine Buchung spricht dagegen: Ihre Art nennt" : `${dagegen} Buchungen sprechen dagegen: Ihre Art nennt`} die andere Richtung, etwa
          eine Aufladung.
        </div>
      )}
      {danachOffen > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          Nach {danachOffen === 1 ? "einer Buchung" : `${danachOffen} Buchungen`} fragt OpenBuch danach einzeln, weil diese Antwort ihre Richtung offen lässt.
        </p>
      )}
    </>
  );
}

function Antworten({ frage, anbieter, darf, antworten: { busy, antworte } }: Omit<Props, "guthaben" | "imSchritt">) {
  const optionen = verschiedene(frage);
  const [lesart, setLesart] = useState(frage.vorausgewaehlt || optionen.length === 1 ? optionen[0]?.lesart : undefined);
  const gewaehlt = optionen.find((a) => a.lesart === lesart);
  const zeilen = (gewaehlt ?? optionen[0])?.zeilen ?? [];
  return (
    <>
      {optionen.length > 1 && <Auswahl optionen={optionen} gewaehlt={gewaehlt} onWahl={(a) => setLesart(a.lesart)} gesperrt={busy || !darf} />}
      <KartenZeilen
        beschriftung={`Neueste Buchungen bei ${anbieter}`}
        zeilen={zeilen.map((z) =>
          gewaehlt ? { ...z, darunter: richtungText(z.betrag) } : { ...z, betrag: Math.abs(z.betrag), text: z.text.replace(", erstattet", "") },
        )}
      />
      {gewaehlt && <Folgen antwort={gewaehlt} />}
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn btn-primary" disabled={busy || !gewaehlt} onClick={() => gewaehlt && void antworte({ lesart: gewaehlt.lesart })}>
            {busy ? "Ruft ab …" : "So übernehmen"}
          </button>
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Jeder Abruf vergleicht die Umsätze mit dem Guthaben bei {anbieter}. War die Antwort falsch, drehst du sie später um.
      </p>
    </>
  );
}

export function RichtungFrage({ frage, guthaben, anbieter, darf, antworten, imSchritt }: Props) {
  const id = useId();
  const Titel = imSchritt ? "h3" : "h2";
  return (
    <section className={imSchritt ? "stack" : "card stack"} aria-labelledby={id}>
      <Titel id={id} style={{ margin: 0 }}>
        {anbieter}: Ging das Geld raus oder rein?
      </Titel>
      {frage.anlass && <div className="banner banner-warn">{frage.anlass}</div>}
      <p style={{ margin: 0 }}>
        {frage.anlass ? "" : `${anbieter} beschreibt nicht, woran eine Ausgabe zu erkennen ist. `}Vergleiche die Buchungen mit {anbieter}. Bis zu deiner Antwort
        warten sie, alles andere läuft weiter.
        {guthaben && ` Guthaben dort: ${formatEuro(guthaben.betrag)}.`}
      </p>
      <Antworten key={frage.antworten.map((a) => a.lesart).join()} frage={frage} anbieter={anbieter} darf={darf} antworten={antworten} />
    </section>
  );
}

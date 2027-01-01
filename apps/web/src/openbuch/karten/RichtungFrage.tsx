import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { AbrufErgebnis } from "../../server/modules/zahlungsdienstleister/index.ts";
import { bestaetigeKartenRichtungFn } from "../../server/functions/karten.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/*
 * Firmenkarten: Welches Vorzeichen eine Ausgabe trägt, beschreibt der Anbieter nicht überall. Bevor OpenBuch den ersten Umsatz
 * übernimmt, zeigt es die neuesten Buchungen so, wie es sie läse, und fragt einmal.
 */

type Karte = NonNullable<PspVerbindung["karte"]>;
type Frage = NonNullable<Karte["frage"]>;

const ZUERST = 6;

function Zeilen({ zeilen, beschriftung }: { zeilen: Frage["zeilen"]; beschriftung: string }) {
  const [alle, setAlle] = useState(false);
  return (
    <>
      <ul aria-label={beschriftung} className="stack" style={{ margin: 0, padding: 0, listStyle: "none", gap: 0 }}>
        {(alle ? zeilen : zeilen.slice(0, ZUERST)).map((z, i) => (
          <li key={i} style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
            <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
              {z.name || z.text}
              <span className="small muted" style={{ display: "block" }}>
                {[formatDate(z.tag), z.name && z.text].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
              <span className="num">{formatEuro(z.betrag)}</span>
              <span className="small muted" style={{ display: "block" }}>
                {z.betrag < 0 ? "Geld raus" : "Geld rein"}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {zeilen.length > ZUERST && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} aria-expanded={alle} onClick={() => setAlle(!alle)}>
          {alle ? "Weniger anzeigen" : `Alle ${zeilen.length} anzeigen`}
        </button>
      )}
    </>
  );
}

interface Props {
  verbindung: PspVerbindung;
  anbieter: string;
  /** Die Richtung ist bestätigt, und der Abruf lief; lädt die Seite neu */
  onBestaetigt: (ergebnis: AbrufErgebnis) => Promise<unknown>;
  /** In der Karte eines Einrichtungsschritts statt als eigene */
  imSchritt?: boolean;
}

function Antworten({ verbindung, frage, anbieter, onBestaetigt }: Omit<Props, "imSchritt"> & { frage: Frage }) {
  const bestaetigen = useServerFn(bestaetigeKartenRichtungFn);
  const darf = useRecht("bank");
  const { busy, notice, run } = useAction();
  const [umgekehrt, setUmgekehrt] = useState(false);
  const gezeigt = umgekehrt && frage.gegenteil ? frage.gegenteil : { lesart: frage.vorschlag, zeilen: frage.zeilen };
  const antworten = () =>
    void run(async () => {
      await onBestaetigt(await bestaetigen({ data: { id: verbindung.id, lesart: gezeigt.lesart } }));
    });
  return (
    <>
      <Zeilen key={gezeigt.lesart} zeilen={gezeigt.zeilen} beschriftung={`Neueste Buchungen bei ${anbieter}`} />
      {frage.ohneRichtung > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {frage.ohneRichtung === 1 ? "Eine weitere Buchung passt" : `${frage.ohneRichtung} weitere Buchungen passen`} nicht dazu. OpenBuch übernimmt sie nicht
          und nennt sie nach dem Abruf.
        </p>
      )}
      <p className="small" style={{ margin: 0 }}>
        {umgekehrt ? "So stünden sie andersherum im Konto. " : ""}
        {frage.gegenteil
          ? "Übernommene Umsätze lassen sich später nicht mehr drehen."
          : `Aufladungen, Auszahlungen oder Gebühren darunter belegen die Richtung. Stimmt sie trotzdem nicht, bestätige nicht und trenne ${anbieter} wieder.`}
      </p>
      <NoticeBanner notice={notice} />
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={antworten}>
            {busy ? "Ruft ab …" : umgekehrt ? "So übernehmen" : "Richtung stimmt"}
          </button>
          {frage.gegenteil && (
            <button type="button" className="btn" disabled={busy} onClick={() => setUmgekehrt(!umgekehrt)}>
              {umgekehrt ? "Zurück" : "Es ist andersherum"}
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** Die offene Frage einer Verbindung; nichts, wenn keine offen ist */
export function RichtungFrage({ verbindung, anbieter, onBestaetigt, imSchritt = false }: Props) {
  const id = useId();
  const Titel = imSchritt ? "h3" : "h2";
  const { frage, guthaben } = verbindung.karte ?? {};
  if (!frage) return null;
  return (
    <section className={imSchritt ? "stack" : "card stack"} aria-labelledby={id}>
      <Titel id={id} style={{ margin: 0 }}>
        {anbieter}: Stimmt die Richtung der Beträge?
      </Titel>
      {frage.anlass && <div className="banner banner-warn">{frage.anlass}</div>}
      <p style={{ margin: 0 }}>
        {frage.anlass ? "" : `${anbieter} beschreibt nicht, ob eine Ausgabe mit oder ohne Minus kommt. `}So liest OpenBuch deine neuesten Buchungen. Vergleiche
        sie mit {anbieter}, bevor die ersten Umsätze ins Konto kommen.
        {guthaben && ` Guthaben dort: ${formatEuro(guthaben.betrag)}.`}
      </p>
      <Antworten key={frage.vorschlag} verbindung={verbindung} frage={frage} anbieter={anbieter} onBestaetigt={onBestaetigt} />
    </section>
  );
}

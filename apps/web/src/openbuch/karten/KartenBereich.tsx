import { Link } from "@tanstack/react-router";
import { formatEuro } from "@haben/core";
import { type ReactNode, useId } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { formatDate } from "../../lib/format.ts";
import type { AbrufErgebnis } from "../../server/modules/zahlungsdienstleister/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { KartenDifferenz } from "./KartenDifferenz.tsx";
import { KartenEntscheidung } from "./KartenEntscheidung.tsx";
import { benannt, gruppenText, type Karte, type KartenAngabe, summenText } from "./texte.ts";
import { type KartenAntworten, useKartenAntwort } from "./use-karten-antwort.ts";

/* Firmenkarten: was wartet und warum, was anders im Konto steht und ob das Konto auf das Guthaben des Anbieters kommt */

interface Props {
  verbindung: PspVerbindung;
  anbieter: string;
  /** Die Entscheidung ist gespeichert, und der Abruf lief; lädt die Seite neu */
  onAbgerufen: (ergebnis: AbrufErgebnis) => Promise<unknown>;
}

/** Umsätze, die erst frei werden müssen, bevor die Entscheidung gilt */
function ImWeg({ hindernisse }: { hindernisse: Karte["imWeg"] }) {
  if (hindernisse.length === 0) return null;
  return (
    <div className="banner banner-warn stack" style={{ gap: 8 }} role="group" aria-label="Schon verarbeitete Umsätze">
      <p style={{ margin: 0 }}>
        Deine Entscheidung ist gespeichert, aber noch nicht im Konto: Diese Umsätze sind schon verarbeitet. Löse das und rufe dann noch einmal ab.
      </p>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        {hindernisse.map((h) => (
          <li key={h.transactionId}>
            <Link to="/bank" search={{ umsatz: h.transactionId, konto: "alle", filter: "alle" }}>
              {[formatDate(h.tag), h.name, formatEuro(h.betrag)].filter(Boolean).join(", ")}
            </Link>
            : {h.grund}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Entschieden, aber im Konto ist für ihren Tag noch kein Platz */
function OhnePlatz({ zeilen, darf, antworten: { busy, entscheide } }: { zeilen: readonly KartenAngabe[]; darf: boolean; antworten: KartenAntworten }) {
  return zeilen.map((z) => (
    <div key={z.id} className="banner banner-info" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
      <span style={{ flex: "1 1 260px", overflowWrap: "anywhere" }}>
        {benannt(z)}: {z.grund}
      </span>
      {darf && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void entscheide([{ id: z.id, betrag: 0 }])}>
          Nicht übernehmen
        </button>
      )}
    </div>
  ));
}

function Karton({ titel, imSchritt, children }: { titel: string; imSchritt: boolean; children: ReactNode }) {
  const id = useId();
  const Titel = imSchritt ? "h3" : "h2";
  return (
    <section className={imSchritt ? "stack" : "card stack"} aria-labelledby={id}>
      <Titel id={id} style={{ margin: 0 }}>
        {titel}
      </Titel>
      {children}
    </section>
  );
}

/** Alles, was eine Verbindung zu Firmenkarten vom Menschen wissen will; nichts, wenn alles aufgeht */
export function KartenBereich({
  verbindung,
  anbieter,
  onAbgerufen,
  onEntscheidungen,
  imSchritt = false,
}: Props & {
  /** Öffnet den Dialog mit den Entscheidungen */
  onEntscheidungen?: () => void;
  /** In der Karte eines Einrichtungsschritts statt als eigene */
  imSchritt?: boolean;
}) {
  const darf = useRecht("bank");
  const antworten = useKartenAntwort(verbindung, onAbgerufen);
  const { karte } = verbindung;
  if (!karte) return null;
  const { wartend, differenz, ohnePlatz, imWeg } = karte;
  const anzahl = wartend.reduce((s, g) => s + g.zeilen.length, 0);
  return (
    <>
      {differenz !== null && differenz !== 0 && <KartenDifferenz {...{ karte, differenz, anbieter, darf, antworten, onEntscheidungen }} />}
      {anzahl > 0 && (
        <Karton imSchritt={imSchritt} titel={`${anbieter}: ${anzahl === 1 ? "Eine Buchung wartet" : `${anzahl} Buchungen warten`} auf deine Entscheidung`}>
          {wartend.map((gruppe) => {
            const text = gruppenText(anbieter, gruppe);
            return (
              <div key={`${gruppe.art} ${gruppe.zeilen.map((z) => `${z.id} ${z.vorschlag}`).join()}`} className="stack" style={{ gap: 12 }}>
                {text && <p style={{ margin: 0 }}>{text}</p>}
                <KartenEntscheidung
                  zeilen={gruppe.zeilen}
                  beschriftung={`Wartende Buchungen bei ${anbieter}`}
                  knopf="So übernehmen"
                  fuss={(stand) => summenText(gruppe, stand)}
                  onEntscheiden={(e) => void antworten.entscheide(e)}
                  {...{ darf, busy: antworten.busy }}
                />
              </div>
            );
          })}
        </Karton>
      )}
      <OhnePlatz zeilen={ohnePlatz} darf={darf} antworten={antworten} />
      <ImWeg hindernisse={imWeg} />
      <NoticeBanner notice={antworten.notice} />
    </>
  );
}

/** Alle Entscheidungen, die das Guthaben nicht selbst belegt, zum Ändern */
export function KartenEntscheidungenDialog({ verbindung, anbieter, onAbgerufen, onClose }: Props & { onClose: () => void }) {
  const { busy, notice, entscheide } = useKartenAntwort(verbindung, onAbgerufen);
  const { entschieden, imWeg } = verbindung.karte!;
  return (
    <FormDialog open title={`${anbieter}: Entscheidungen`} gesperrt={busy} onClose={onClose}>
      <form onSubmit={(event) => event.preventDefault()} aria-label="Entscheidungen zu Buchungen" noValidate>
        <p>Änderst du etwas, nimmt OpenBuch den Umsatz zurück, liest ihn neu und rechnet den Anfangsbestand neu.</p>
        <KartenEntscheidung
          key={entschieden.map((z) => `${z.id} ${z.vorschlag}`).join()}
          zeilen={entschieden}
          beschriftung="Deine Entscheidungen"
          knopf="Ändern"
          nurGeaendert
          onEntscheiden={(e) => void entscheide(e)}
          {...{ darf: true, busy }}
        />
        <ImWeg hindernisse={imWeg} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

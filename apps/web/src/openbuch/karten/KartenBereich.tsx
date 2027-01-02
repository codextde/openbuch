import { Link } from "@tanstack/react-router";
import { formatEuro } from "@haben/core";
import { useId } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { formatDate } from "../../lib/format.ts";
import type { AbrufErgebnis } from "../../server/modules/zahlungsdienstleister/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { RichtungFrage } from "./RichtungFrage.tsx";
import { ANDERSHERUM, type Karte, LESART_TEXT, nebenzeile, richtungText } from "./texte.ts";
import { type Antwort, type Hindernisse, type KartenAntworten, useKartenAntwort } from "./use-karten-antwort.ts";
import { WartendeBuchungen } from "./WartendeBuchungen.tsx";

interface Props {
  verbindung: PspVerbindung;
  anbieter: string;
  /** Die Antwort gilt, und der Abruf lief; lädt die Seite neu */
  onAbgerufen: (ergebnis: AbrufErgebnis, umgedreht: number) => Promise<unknown>;
}

/** Was vor dem Umdrehen zu lösen ist, mit dem Weg dorthin */
function ImWeg({ hindernisse }: { hindernisse: Hindernisse }) {
  if (hindernisse.length === 0) return null;
  return (
    <div className="banner banner-warn" role="alert">
      <p style={{ margin: 0 }}>Geändert ist noch nichts. Diese Umsätze sind schon verarbeitet; löse das zuerst und antworte dann noch einmal:</p>
      <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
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

/** Solange das Guthaben die Antwort nicht belegt hat, steht sie da und lässt sich mit einem Klick umdrehen */
function Unbelegt({
  karte,
  anbieter,
  antworten: { busy, antworte },
  imSchritt,
}: {
  karte: Karte;
  anbieter: string;
  antworten: KartenAntworten;
  imSchritt: boolean;
}) {
  const id = useId();
  const { lesart } = karte.antworten;
  const Titel = imSchritt ? "h3" : "h2";
  // Ohne Vorzeichen ist jede Buchung für sich belegt
  if (!lesart || lesart.belegt || lesart.lesart === "ohne") return null;
  return (
    <section className={imSchritt ? "stack" : "card stack"} aria-labelledby={id}>
      <Titel id={id} style={{ margin: 0 }}>
        {anbieter}: Deine Antwort zur Richtung
      </Titel>
      <p style={{ margin: 0 }}>
        Was hinaus- und was hereinging, belegt bisher nur deine Antwort; mit dem nächsten Kauf zeigt es das Guthaben. Stehen Käufe jetzt als Eingang im Konto,
        dreh alles um.
      </p>
      <div className="actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn" disabled={busy} onClick={() => void antworte({ lesart: ANDERSHERUM[lesart.lesart] })}>
          {busy ? "Dreht um …" : "Alles umdrehen"}
        </button>
      </div>
    </section>
  );
}

/** Alles, was eine Verbindung zu Firmenkarten vom Menschen wissen will; nichts, wenn nichts offen ist */
export function KartenBereich({
  verbindung,
  anbieter,
  onAbgerufen,
  imSchritt = false,
}: Props & { /** In der Karte eines Einrichtungsschritts statt als eigene */ imSchritt?: boolean }) {
  const darf = useRecht("bank");
  const antworten = useKartenAntwort(verbindung, onAbgerufen);
  const { karte } = verbindung;
  if (!karte) return null;
  const teil = { anbieter, darf, antworten, imSchritt };
  return (
    <>
      {karte.frage && <RichtungFrage {...teil} frage={karte.frage} guthaben={karte.guthaben} />}
      {karte.wartend.length > 0 && <WartendeBuchungen {...teil} wartend={karte.wartend} />}
      {darf && <Unbelegt karte={karte} {...teil} />}
      <ImWeg hindernisse={antworten.hindernisse} />
      <NoticeBanner notice={antworten.notice} />
    </>
  );
}

function Gegeben({
  titel,
  text,
  busy,
  knoepfe,
  antworte,
}: {
  titel: string;
  text: string;
  busy: boolean;
  knoepfe: [string, Antwort][];
  antworte: (a: Antwort) => void;
}) {
  return (
    <li
      style={{
        display: "flex",
        flexWrap: "wrap",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        padding: "8px 0",
        borderTop: "1px solid var(--line)",
      }}
    >
      <span style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
        {titel}
        <span className="small muted" style={{ display: "block" }}>
          {text}
        </span>
      </span>
      <span style={{ display: "flex", gap: 8 }}>
        {knoepfe.map(([name, antwort]) => (
          <button key={name} type="button" className="btn btn-sm" disabled={busy} aria-label={`${name}: ${titel}`} onClick={() => antworte(antwort)}>
            {name}
          </button>
        ))}
      </span>
    </li>
  );
}

const andere = (richtung: number): [string, 1 | -1][] => ([1, -1] as const).filter((r) => r !== richtung).map((r) => [richtungText(r), r]);

/** Alle gegebenen Antworten einer Verbindung, jede mit einem Klick zu ändern */
export function KartenAntwortenDialog({ verbindung, anbieter, onAbgerufen, onClose }: Props & { onClose: () => void }) {
  const antworten = useKartenAntwort(verbindung, onAbgerufen);
  const { busy, antworte } = antworten;
  const { lesart, arten, einzelne } = verbindung.karte!.antworten;
  const senden = (antwort: Antwort) => void antworte(antwort);
  return (
    <FormDialog open title={`${anbieter}: Richtung der Beträge`} gesperrt={busy} onClose={onClose}>
      <form onSubmit={(event) => event.preventDefault()} aria-label="Antworten zur Richtung" noValidate>
        <p>Deine Antworten. Änderst du eine, dreht OpenBuch die Umsätze dazu um und gleicht den Anfangsbestand an.</p>
        <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
          {lesart && (
            <Gegeben
              titel="Alle Beträge"
              text={`${LESART_TEXT[lesart.lesart]}${lesart.belegt ? " Das Guthaben oder die Art der Buchungen belegt es." : ""}`}
              knoepfe={[["Andersherum", { lesart: ANDERSHERUM[lesart.lesart] }]]}
              {...{ busy, antworte: senden }}
            />
          )}
          {arten.map(({ art, richtung }) => (
            <Gegeben
              key={art}
              titel={`Art „${art}“`}
              text={richtungText(richtung)}
              knoepfe={andere(richtung).map(([name, r]) => [name, { art, richtung: r }])}
              {...{ busy, antworte: senden }}
            />
          ))}
          {einzelne.map((z) => (
            <Gegeben
              key={z.id}
              titel={[z.name || z.text, z.genannt !== null && formatEuro(Math.abs(z.genannt))].filter(Boolean).join(", ")}
              text={[nebenzeile(z), richtungText(z.antwort ?? 0)].filter(Boolean).join(" · ")}
              knoepfe={andere(z.antwort ?? 0).map(([name, r]) => [name, { ids: [z.id], richtung: r }])}
              {...{ busy, antworte: senden }}
            />
          ))}
        </ul>
        <ImWeg hindernisse={antworten.hindernisse} />
        <NoticeBanner notice={antworten.notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

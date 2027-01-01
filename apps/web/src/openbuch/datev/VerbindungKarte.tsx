import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { checkDatev, disconnectDatev, saveDatevSteuer } from "../../server/functions/datev-verbindung.ts";
import { DIENST, nummern } from "./begriffe.ts";
import { VerbindungFormular, type Verbindungsstand } from "./VerbindungFormular.tsx";

const STEUER = [
  { value: "getrennt", label: "Getrennte Zeilen" },
  { value: "schluessel", label: "Mit Steuerschlüssel" },
] as const;

type Verbunden = NonNullable<Verbindungsstand["verbunden"]>;

/** Ampel, Mandant, Person und Ablauf der Anmeldung, prüfen, neu anmelden und trennen */
export function VerbindungKarte({ stand, verbunden, onMeldung }: { stand: Verbindungsstand; verbunden: Verbunden; onMeldung: (notice: Notice) => void }) {
  const router = useRouter();
  const pruefen = useServerFn(checkDatev);
  const trennen = useServerFn(disconnectDatev);
  const { busy, notice, run } = useAction();
  const [fragt, setFragt] = useState(false);
  const [neu, setNeu] = useState(stand.entzogen);
  const { umgebung } = stand;

  const onTrennen = () =>
    void run(async () => {
      const { widerrufen } = await trennen({ data: { umgebung } });
      onMeldung(
        widerrufen
          ? { tone: "ok", text: "Getrennt. Der Zugriff ist auch bei DATEV beendet." }
          : { tone: "info", text: "Hier getrennt. DATEV hat nicht geantwortet; beende den Zugriff dort unter „Verbundene Anwendungen“." },
      );
      await router.invalidate();
    });

  return (
    <section className="card stack" aria-labelledby="datev-verbindung-heading">
      <h2 id="datev-verbindung-heading">Verbindung</h2>
      {stand.entzogen ? (
        <Status tone="danger" emphasis="urgent" inline>
          Anmeldung abgelaufen
        </Status>
      ) : (
        <Status tone="ok" inline>
          Verbunden
        </Status>
      )}
      <dl className="facts">
        <dt>Mandant</dt>
        <dd>
          {verbunden.mandantName} ({nummern(verbunden.mandant)})
        </dd>
        <dt>Angemeldet als</dt>
        <dd>{verbunden.person}</dd>
        <dt>Dienst</dt>
        <dd>{DIENST[stand.dienst]}</dd>
        <dt>Anmeldung gültig bis</dt>
        <dd>
          {formatDateTime(verbunden.gueltigBis)}
          <span className="small muted" style={{ display: "block" }}>
            Jede Übertragung verlängert sie auf zwei Jahre.
          </span>
        </dd>
        <dt>Zuletzt geprüft</dt>
        <dd>{formatDateTime(verbunden.geprueftAm)}</dd>
      </dl>
      {stand.dienst === "buchungen" && <Steuerwahl stand={stand} />}
      <p className="small muted" style={{ margin: 0 }}>
        Bei DATEV siehst du diesen Zugriff unter <NewTabLink href="https://apps.datev.de/tokrevui">Verbundene Anwendungen</NewTabLink>, die Kanzlei schaltet
        Dienste unter <NewTabLink href="https://go.datev.de/datenservices-einrichten">Datenservices einrichten</NewTabLink> frei.
      </p>
      <NoticeBanner notice={notice} />
      {neu && <VerbindungFormular stand={stand} />}
      <div className="actions">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragt(true)}>
          Trennen
        </button>
        {!neu && (
          <button type="button" className="btn" onClick={() => setNeu(true)}>
            Neu anmelden
          </button>
        )}
        {!stand.entzogen && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await pruefen({ data: { umgebung } });
                await router.invalidate();
              }, "DATEV bestätigt den Zugriff auf diesen Mandanten.")
            }
          >
            Jetzt prüfen
          </button>
        )}
        <Link className="btn btn-primary" to="/exporte/datev" search={umgebung === "sandbox" ? { umgebung } : {}}>
          Monate senden
        </Link>
      </div>
      <ConfirmDialog open={fragt} title="Verbindung zu DATEV trennen?" confirmLabel="Trennen" danger onConfirm={onTrennen} onClose={() => setFragt(false)}>
        <p>
          OpenBuch beendet den Zugriff hier und bei DATEV. Was schon übertragen ist, bleibt dort, und der Stand der Monate bleibt hier. Läuft gerade eine
          Übertragung, bricht sie ab.
        </p>
      </ConfirmDialog>
    </section>
  );
}

function Steuerwahl({ stand }: { stand: Verbindungsstand }) {
  const router = useRouter();
  const speichern = useServerFn(saveDatevSteuer);
  const { notice, run } = useAction();
  return (
    <div className="field-group">
      <Optionsfelder
        label="Umsatzsteuer im Buchungsstapel"
        options={STEUER}
        value={stand.steuer}
        describedBy="datev-steuer-hinweis"
        onChange={(steuer) =>
          void run(async () => {
            await speichern({ data: { umgebung: stand.umgebung, steuer } });
            await router.invalidate();
          })
        }
      />
      <p className="field-hint" id="datev-steuer-hinweis">
        Mit Steuerschlüssel, wenn die Kanzlei die Voranmeldung in DATEV erstellt. Sonst reichen getrennte Zeilen. Gilt ab der nächsten Übertragung.
      </p>
      <NoticeBanner notice={notice} />
    </div>
  );
}

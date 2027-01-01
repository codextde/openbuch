import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod/mini";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { UMGEBUNG } from "../../openbuch/datev/begriffe.ts";
import { Testhinweis } from "../../openbuch/datev/Testhinweis.tsx";
import { VerbindungFormular, type Verbindungsstand } from "../../openbuch/datev/VerbindungFormular.tsx";
import { VerbindungKarte } from "../../openbuch/datev/VerbindungKarte.tsx";
import { getDatevVerbindung, removeDatevClient } from "../../server/functions/datev-verbindung.ts";

export const Route = createFileRoute("/_app/einstellungen_/datev")({
  /** DATEV leitet nach der Anmeldung mit der Umgebung hierher zurück (routes/api/kanzlei/datev/callback.ts) */
  validateSearch: z.object({ umgebung: z.catch(z.optional(z.enum(["produktion", "sandbox"])), undefined) }),
  loaderDeps: ({ search }) => ({ umgebung: search.umgebung ?? ("produktion" as const) }),
  loader: ({ deps }) => getDatevVerbindung({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("DATEV") }] }),
  component: DatevEinstellungen,
});

function DatevEinstellungen() {
  const stand = Route.useLoaderData();
  const [meldung, setMeldung] = useState<Notice>(null);
  const { umgebung, verbunden } = stand;
  const andere = umgebung === "sandbox" ? "produktion" : "sandbox";
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "steuerberatung" }}>
            ‹ Meine Steuerberatung
          </Link>
          <h1>DATEV</h1>
          <Status tone={umgebung === "sandbox" ? "warn" : "info"} inline>
            {UMGEBUNG[umgebung]}
          </Status>
        </div>
        <div className="actions">
          <Link className="btn" to="/einstellungen/datev" search={andere === "sandbox" ? { umgebung: andere } : {}}>
            Zur {UMGEBUNG[andere]}
          </Link>
        </div>
      </div>
      <div className="stack" key={umgebung} style={{ maxWidth: 760 }}>
        {umgebung === "sandbox" && <Testhinweis />}
        <NoticeBanner notice={meldung} />
        {stand.letzterFehler && <NoticeBanner notice={{ tone: "danger", text: stand.letzterFehler, ruhig: true }} />}
        {verbunden ? <VerbindungKarte stand={stand} verbunden={verbunden} onMeldung={setMeldung} /> : <Einrichten stand={stand} />}
        <Protokoll umgebung={umgebung} />
      </div>
    </>
  );
}

function Einrichten({ stand }: { stand: Verbindungsstand }) {
  const router = useRouter();
  const vergessen = useServerFn(removeDatevClient);
  const { busy, notice, run } = useAction();
  return (
    <section className="card stack" aria-labelledby="datev-einrichten-heading">
      <h2 id="datev-einrichten-heading">Mit DATEV verbinden</h2>
      <p style={{ margin: 0 }}>
        {stand.umgebung === "sandbox"
          ? "Zum Ausprobieren brauchst du Client-ID und Clientschlüssel einer App aus dem Entwicklerportal von DATEV; die Registrierung dort kostet nichts. Gesendet wird an einen Testmandanten, mit deinen echten Buchungen und Belegen."
          : "OpenBuch sendet Buchungen und Belege eines Monats direkt an DATEV, sobald du Client-ID und Clientschlüssel einer App einträgst, die DATEV geprüft und freigegeben hat. Ohne Freigabe geht es wie bisher mit Dateien."}
      </p>
      <VerbindungFormular stand={stand} />
      <NoticeBanner notice={notice} />
      {stand.clientId && (
        <div className="actions">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await vergessen({ data: { umgebung: stand.umgebung } });
                await router.invalidate();
              })
            }
          >
            Client-ID und Schlüssel löschen
          </button>
        </div>
      )}
    </section>
  );
}

const Protokoll = ({ umgebung }: Pick<Verbindungsstand, "umgebung">) => (
  <section className="card stack" aria-labelledby="datev-protokoll-heading">
    <h2 id="datev-protokoll-heading">Technisches Protokoll</h2>
    <p className="small muted" style={{ margin: 0 }}>
      Jede Anfrage an DATEV der letzten 30 Tage, ohne Clientschlüssel und Anmeldung. Der Support braucht es, wenn DATEV etwas ablehnt, das richtig aussieht.
    </p>
    <div className="actions">
      <a className="btn" href={`/api/kanzlei/datev/protokoll/${umgebung}`} download>
        Protokoll herunterladen
      </a>
    </div>
  </section>
);

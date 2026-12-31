import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { CLOUDARTEN } from "../../openbuch/belegordner/CloudFelder.tsx";
import { OrdnerFormular } from "../../openbuch/belegordner/OrdnerFormular.tsx";
import { OrdnerKarte } from "../../openbuch/belegordner/OrdnerKarte.tsx";
import { getBelegordner } from "../../server/functions/belegordner.ts";
import reportStyles from "../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/einstellungen_/belegordner")({
  /** `cloud`: Der Anbieter hat nach der Anmeldung hierher zurückgeleitet (routes/api/belegordner/callback.ts) */
  validateSearch: z.object({ cloud: z.catch(z.optional(z.enum(CLOUDARTEN)), undefined) }),
  loader: () => getBelegordner(),
  head: () => ({ meta: [{ title: tabTitel("Belegordner") }], links: [{ rel: "stylesheet", href: reportStyles }] }),
  component: Belegordner,
});

function Belegordner() {
  const daten = Route.useLoaderData();
  const { ordner } = daten;
  const { cloud: art } = Route.useSearch();
  // Nach der Anmeldung fehlt noch der Ordner, außer sie galt einem, den es schon gibt
  /** Die Karte ist dann schon weg: Was beim Anbieter noch offen ist, steht über den übrigen */
  const [entfernt, setEntfernt] = useState("");
  const [neu, setNeu] = useState(art !== undefined && ordner.every((o) => o.art !== art));
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "erweiterungen" }}>
            ‹ Erweiterungen
          </Link>
          <h1>Belegordner</h1>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setNeu(true)}>
            Ordner hinzufügen
          </button>
        </div>
      </div>
      <div className="stack">
        {entfernt && <NoticeBanner notice={{ tone: "ok", text: entfernt }} />}
        {ordner.length === 0 && (
          <p className="muted" style={{ margin: 0, maxWidth: 760 }}>
            Scanner und Cloud legen Belege in einen Ordner, OpenBuch holt sie von dort. Jede Datei kommt einmal, danach liegt sie im Unterordner „Übernommen“.
          </p>
        )}
        {ordner.map((o) => (
          <OrdnerKarte key={o.id} ordner={o} daten={daten} onEntfernt={setEntfernt} />
        ))}
      </div>
      <FormDialog open={neu} title="Belegordner hinzufügen" onClose={() => setNeu(false)}>
        <OrdnerFormular daten={daten} {...(art ? { art } : {})} onFertig={() => setNeu(false)} />
      </FormDialog>
    </>
  );
}

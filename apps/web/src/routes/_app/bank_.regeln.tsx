import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { Icon } from "../../components/Icon.tsx";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getBankRegeln } from "../../server/functions/bank-abgleich.ts";
import abgleichStyles from "../../styles/bank-abgleich.css?url";
import { RegelDialog } from "./-bank-regel-form.tsx";
import { RegelListe, RegelVorlagen } from "./-bank-regel-liste.tsx";
import { leereRegel, type RegelEntwurf, regelAusUmsatz } from "./-bank-regel.ts";

/* Eigene Regeln für Umsätze ohne Rechnung oder Beleg; `?umsatz=` öffnet eine neue Regel mit den Angaben des Umsatzes */

export const Route = createFileRoute("/_app/bank_/regeln")({
  validateSearch: z.object({ umsatz: z.optional(z.uuid()) }),
  loaderDeps: ({ search }) => ({ umsatz: search.umsatz }),
  loader: ({ deps }) => getBankRegeln({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Regeln für Umsätze") }], links: [{ rel: "stylesheet", href: abgleichStyles }] }),
  component: RegelnPage,
});

function RegelnPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate({ from: "/bank/regeln" });
  const { umsatz } = Route.useSearch();
  const [entwurf, setEntwurf] = useState<RegelEntwurf | null>(() => (data.vorgabe ? regelAusUmsatz(data.vorgabe) : null));
  const schliessen = () => {
    setEntwurf(null);
    if (umsatz) void navigate({ search: {}, replace: true });
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/bank")}</div>
          <h1>Regeln für Umsätze</h1>
        </div>
        <div className="actions">
          <Link className="btn" to="/bank">
            Zur Bank
          </Link>
          <button type="button" className="btn btn-primary" onClick={() => setEntwurf(leereRegel())}>
            <Icon name="plus" size={16} />
            Neue Regel
          </button>
        </div>
      </div>
      <p className="muted" style={{ margin: 0, maxWidth: 760 }}>
        Für Umsätze, zu denen keine Rechnung kommt, etwa Kontoführung oder Beiträge. OpenBuch schlägt die Buchung vor. Eine passende Rechnung oder ein passender
        Beleg geht immer vor. Danach kommen die{" "}
        <Link to="/einstellungen" search={{ bereich: "buchungsregeln" }}>
          Buchungsregeln in den Einstellungen
        </Link>{" "}
        mit eigener Reihenfolge, die nur vorschlagen.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        <RegelListe data={data} onBearbeiten={setEntwurf} />
        <RegelVorlagen data={data} onWaehlen={setEntwurf} />
      </div>
      {entwurf && <RegelDialog data={data} entwurf={entwurf} onClose={schliessen} />}
    </>
  );
}

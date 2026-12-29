import { createFileRoute, Link } from "@tanstack/react-router";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { EinnahmeForm } from "../../../openbuch/rechnungen/EinnahmeForm.tsx";
import { getEinnahmeVorgaben } from "../../../server/functions/openbuch-ohne-datei.ts";

export const Route = createFileRoute("/_app/rechnungen/einnahme")({
  loader: () => getEinnahmeVorgaben(),
  head: () => ({ meta: [{ title: tabTitel("Einnahme ohne Rechnung") }] }),
  component: EinnahmeOhneRechnung,
});

function EinnahmeOhneRechnung() {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/rechnungen")}</div>
          <h1>Einnahme ohne Rechnung</h1>
        </div>
        <div className="actions">
          <Link to="/rechnungen" className="btn">
            Zu den Rechnungen
          </Link>
        </div>
      </div>
      <EinnahmeForm vorgaben={Route.useLoaderData()} />
    </>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { EigenbelegForm } from "../../../openbuch/belege/EigenbelegForm.tsx";
import { getEigenbelegVorgaben } from "../../../server/functions/openbuch-ohne-datei.ts";

export const Route = createFileRoute("/_app/belege/ohne-datei")({
  loader: () => getEigenbelegVorgaben(),
  head: () => ({ meta: [{ title: tabTitel("Ausgabe ohne Rechnung") }] }),
  component: AusgabeOhneRechnung,
});

function AusgabeOhneRechnung() {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/belege")}</div>
          <h1>Ausgabe ohne Rechnung</h1>
        </div>
        <div className="actions">
          <Link to="/belege" className="btn">
            Zu den Belegen
          </Link>
        </div>
      </div>
      <EigenbelegForm vorgaben={Route.useLoaderData()} />
    </>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { KorrekturForm } from "../../../openbuch/rechnungen/KorrekturForm.tsx";
import { getKorrekturVorgaben } from "../../../server/functions/openbuch-korrektur.ts";

export const Route = createFileRoute("/_app/rechnungen/korrektur")({
  loader: () => getKorrekturVorgaben(),
  head: () => ({ meta: [{ title: tabTitel("Freie Korrektur") }] }),
  component: FreieKorrektur,
});

function FreieKorrektur() {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/rechnungen")}</div>
          <h1>Freie Korrektur</h1>
        </div>
        <div className="actions">
          <Link to="/rechnungen" className="btn">
            Zu den Rechnungen
          </Link>
        </div>
      </div>
      <KorrekturForm vorgaben={Route.useLoaderData()} />
    </>
  );
}

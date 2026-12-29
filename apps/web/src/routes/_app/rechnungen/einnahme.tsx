import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod/mini";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { EinnahmeForm } from "../../../openbuch/rechnungen/EinnahmeForm.tsx";
import { getEinnahmeVorgaben } from "../../../server/functions/openbuch-ohne-datei.ts";

export const Route = createFileRoute("/_app/rechnungen/einnahme")({
  /** dauer: eine wiederkehrende Einnahme ändern statt eine neue zu erfassen */
  validateSearch: z.object({ dauer: z.optional(z.catch(z.optional(z.uuid()), undefined)) }),
  loaderDeps: ({ search }) => ({ dauer: search.dauer ?? null }),
  loader: ({ deps }) => getEinnahmeVorgaben({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Einnahme ohne Rechnung") }] }),
  component: EinnahmeOhneRechnung,
});

function EinnahmeOhneRechnung() {
  const vorgaben = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/rechnungen")}</div>
          <h1>{vorgaben.dauer ? "Wiederkehrende Einnahme" : "Einnahme ohne Rechnung"}</h1>
        </div>
        <div className="actions">
          {vorgaben.dauer ? (
            <Link to="/dauerbelege" className="btn">
              Zu den Dauerbelegen
            </Link>
          ) : (
            <Link to="/rechnungen" className="btn">
              Zu den Rechnungen
            </Link>
          )}
        </div>
      </div>
      <EinnahmeForm key={vorgaben.dauer?.id ?? "neu"} vorgaben={vorgaben} />
    </>
  );
}

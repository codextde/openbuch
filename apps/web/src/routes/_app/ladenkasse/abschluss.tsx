import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { Abschliessen } from "../../../openbuch/ladenkasse/Abschliessen.tsx";
import { getKassenabschluss, getLadenkasse } from "../../../server/functions/ladenkasse.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/ladenkasse.css?url";

/** Kassentag abschließen: Bargeld zählen, Abschluss erstellen, frühere Abschlüsse ansehen */
export const Route = createFileRoute("/_app/ladenkasse/abschluss")({
  validateSearch: z.object({ kasse: z.optional(z.uuid()) }),
  loaderDeps: ({ search }) => ({ kasse: search.kasse }),
  loader: async ({ deps }) => {
    const id = deps.kasse ?? (await getLadenkasse({ data: {} })).stand?.id;
    if (!id) throw redirect({ to: "/ladenkasse" });
    return getKassenabschluss({ data: id });
  },
  head: () => ({ meta: [{ title: tabTitel("Kasse abschließen") }], links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })) }),
  component: AbschlussSeite,
});

function AbschlussSeite() {
  const daten = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/ladenkasse">Ladenkasse</Link>
          </div>
          <h1>{daten.name} abschließen</h1>
        </div>
      </div>
      <Abschliessen key={daten.id} daten={daten} />
    </>
  );
}

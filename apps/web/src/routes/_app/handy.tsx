import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { GeraetKarte } from "../../openbuch/handy/GeraetKarte.tsx";
import { KurzbefehlKarte } from "../../openbuch/handy/KurzbefehlKarte.tsx";
import { getHandy } from "../../server/functions/eigenes-konto.ts";

/** „Am Handy“ für jede Rolle: was nur dieses Gerät betrifft, und der Kurzbefehl fürs iPhone */
export const Route = createFileRoute("/_app/handy")({
  loader: () => getHandy(),
  head: () => ({ meta: [{ title: tabTitel("Am Handy") }] }),
  component: HandyPage,
});

function HandyPage() {
  const { user, scans } = Route.useRouteContext();
  const { sperre } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/zugang">Mein Zugang</Link>
          </div>
          <h1>Am Handy</h1>
        </div>
      </div>
      <GeraetKarte wer={scans} sperre={sperre} />
      {user.konto === "inhaber" && <KurzbefehlKarte />}
    </>
  );
}

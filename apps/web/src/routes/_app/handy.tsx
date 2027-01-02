import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { AppKarte } from "../../openbuch/app/AppKarte.tsx";
import { GeraetKarte } from "../../openbuch/handy/GeraetKarte.tsx";
import { KurzbefehlKarte } from "../../openbuch/handy/KurzbefehlKarte.tsx";
import { getHandy } from "../../server/functions/eigenes-konto.ts";
import { getAppKarte } from "../../server/functions/openbuch-app.ts";

/** „Am Handy“ für jede Rolle: die OpenBuch-App, was nur dieses Gerät betrifft, und der Kurzbefehl fürs iPhone */
export const Route = createFileRoute("/_app/handy")({
  loader: async () => {
    const [handy, app] = await Promise.all([getHandy(), getAppKarte()]);
    return { ...handy, app };
  },
  head: () => ({ meta: [{ title: tabTitel("Am Handy") }] }),
  component: HandyPage,
});

function HandyPage() {
  const { user, scans } = Route.useRouteContext();
  const { sperre, app } = Route.useLoaderData();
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
      <AppKarte daten={app} />
      <GeraetKarte wer={scans} sperre={sperre} />
      {user.konto === "inhaber" && <KurzbefehlKarte />}
    </>
  );
}

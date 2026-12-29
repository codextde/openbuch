import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { QontoFormular } from "../../openbuch/qonto/QontoFormular.tsx";
import { QontoStand } from "../../openbuch/qonto/QontoStand.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getQonto } from "../../server/functions/qonto.ts";

/* Qonto mit dem eigenen Schlüssel: Belege und Umsätze abrufen (bank/openbuch/qonto.ts, belege/openbuch/qonto-belege.ts) */

export const Route = createFileRoute("/_app/bank_/qonto")({
  loader: () => getQonto(),
  head: () => ({ meta: [{ title: tabTitel("Qonto") }] }),
  component: QontoPage,
});

function QontoPage() {
  const { verbindung, heute } = Route.useLoaderData();
  const router = useRouter();
  const neuLaden = () => router.invalidate({ sync: true });
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/einstellungen">Einstellungen</Link> ›{" "}
            <Link to="/einstellungen" search={{ bereich: "bank" }}>
              Bank
            </Link>
          </div>
          <h1>{verbindung ? "Qonto" : "Qonto verbinden"}</h1>
        </div>
      </div>
      {verbindung && <QontoStand verbindung={verbindung} onDone={neuLaden} />}
      <QontoFormular key={verbindung?.id ?? "neu"} verbindung={verbindung} heute={heute} onDone={neuLaden} />
    </>
  );
}

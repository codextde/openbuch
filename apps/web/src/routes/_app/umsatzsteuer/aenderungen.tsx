import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { JahrAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { ERSTES_JAHR, LETZTES_JAHR, naheJahre } from "../../../lib/jahre.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { AlleAenderungen } from "../../../openbuch/umsatzsteuer/NachDerMeldung.tsx";
import { getAenderungenNachMeldung } from "../../../server/functions/ust-aenderungen.ts";
import styles from "../../../styles/umsatzsteuer-aenderungen.css?url";

export const Route = createFileRoute("/_app/umsatzsteuer/aenderungen")({
  validateSearch: z.object({ jahr: z.optional(z.int()) }),
  loaderDeps: ({ search }) => ({ year: search.jahr }),
  loader: ({ deps }) => getAenderungenNachMeldung({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Änderungen nach der Voranmeldung") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: AenderungenPage,
});

function AenderungenPage() {
  const { jahr, meldungen } = Route.useLoaderData();
  const navigate = useNavigate();
  const link = (j: number) =>
    j < ERSTES_JAHR || j > LETZTES_JAHR ? null : { label: String(j), link: { to: "/umsatzsteuer/aenderungen", search: { jahr: j } } as const };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Umsatzsteuer</div>
          <h1>Seit der Meldung geändert</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl label="Jahr wählen" fokus="ust-aenderungen-jahr" zurueck={link(jahr - 1)} vor={link(jahr + 1)}>
            <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr)} onWahl={(j) => void navigate({ to: "/umsatzsteuer/aenderungen", search: { jahr: j } })} />
          </Zeitraumwahl>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Buchungen, die nach einer gesendeten Voranmeldung kamen und eine Kennzahl ihres Zeitraums ändern. War die Meldung falsch, berichtige sie auf der Seite
        des Zeitraums; sonst vermerke, warum sie so bleiben kann.
      </p>
      <AlleAenderungen meldungen={meldungen} jahr={jahr} />
    </>
  );
}

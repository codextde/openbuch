import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod/mini";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { leererPosten } from "../../../openbuch/posten/eingabe.ts";
import { PostenDialog } from "../../../openbuch/posten/PostenDialog.tsx";
import { GeleisteteAnzahlungen, KautionenAusRechnungen, PostenTabelle } from "../../../openbuch/posten/PostenListe.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getPostenListe } from "../../../server/functions/posten.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/posten.css?url";

/** Geld › Sonstige Posten: was außerhalb von Rechnungen und Belegen offen ist */
export const Route = createFileRoute("/_app/sonstige-posten/")({
  /** `neu` öffnet „Posten anlegen“, etwa aus der Schnellsuche */
  validateSearch: z.object({ neu: z.optional(z.literal(1)) }),
  loader: () => getPostenListe(),
  head: () => ({ meta: [{ title: tabTitel("Sonstige Posten") }], links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })) }),
  component: SonstigePostenPage,
});

function SonstigePostenPage() {
  const { posten, arten, kautionen, anzahlungen, today } = Route.useLoaderData();
  const { neu } = Route.useSearch();
  const navigate = useNavigate();
  const darf = useRecht("buchhaltung");
  const oeffnen = (offen: boolean) => void navigate({ to: "/sonstige-posten", search: offen ? { neu: 1 } : {}, replace: true });
  const offen = posten.filter((p) => p.bestand !== 0 || p.bewegungen === 0);
  const fertig = posten.filter((p) => !offen.includes(p));
  const anlegen = (className: string) => (
    <button type="button" className={className} onClick={() => oeffnen(true)}>
      Posten anlegen
    </button>
  );
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/sonstige-posten")}</div>
          <h1>Sonstige Posten</h1>
        </div>
        {darf && <div className="actions">{anlegen("btn btn-primary")}</div>}
      </div>
      <div className="stack" style={{ gap: 16 }}>
        {posten.length === 0 && (
          <section className="card stack" aria-label="Offen">
            <p className="muted" style={{ margin: 0 }}>
              Noch kein Posten. Hier stehen Kautionen, durchlaufende Gelder und Darlehen, die nicht von der Bank kommen: was offen ist, seit wann und mit wem.
            </p>
            {darf && <div className="actions">{anlegen("btn")}</div>}
          </section>
        )}
        {offen.length > 0 && <PostenTabelle titel="Offen" posten={offen} heute={today} />}
        <KautionenAusRechnungen kautionen={kautionen} />
        <GeleisteteAnzahlungen anzahlungen={anzahlungen} />
        {fertig.length > 0 && <PostenTabelle titel="Ausgeglichen" posten={fertig} heute={today} />}
      </div>
      {neu && darf && <PostenDialog id={null} start={leererPosten(arten[0]!, today)} arten={arten} heute={today} onClose={() => oeffnen(false)} />}
    </>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { SeitenEditor } from "../../../openbuch/belege/SeitenEditor.tsx";
import { getSeitenVorlage } from "../../../server/functions/openbuch-beleg-dateien.ts";

export const Route = createFileRoute("/_app/belege/$id_/seiten")({
  loader: ({ params }) => getSeitenVorlage({ data: params.id }),
  head: () => ({ meta: [{ title: tabTitel("Seiten bearbeiten") }] }),
  component: SeitenBearbeiten,
});

function SeitenBearbeiten() {
  const { hindernis, vorlage } = Route.useLoaderData();
  const { id } = Route.useParams();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/belege">Belege</Link> ›{" "}
            <Link to="/belege/$id" params={{ id }}>
              {vorlage?.quellen[0]?.name ?? "Beleg"}
            </Link>
          </div>
          <h1>Seiten bearbeiten</h1>
        </div>
      </div>
      {vorlage ? (
        <>
          <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
            Ordne, dreh oder lass Seiten weg. Liegen mehrere Rechnungen in einer Datei, trennst du sie hier in einzelne Belege.
          </p>
          {/* key: Ein neuer Stand des Belegs beginnt mit seinen Seiten */}
          <SeitenEditor key={vorlage.version} belegId={id} vorlage={vorlage} />
        </>
      ) : (
        <div className="banner banner-info">{hindernis}</div>
      )}
    </>
  );
}

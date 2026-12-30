import { tabTitel } from "../../../lib/tab-titel.ts";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useArchivieren } from "../../../openbuch/belegarchiv/Archivieren.tsx";
import { AllesArchiviert, ArchivZeile } from "../../../openbuch/belegarchiv/ArchivZeile.tsx";
import { anzahlDerListe } from "../../../openbuch/belegarchiv/arten.ts";
import { RechtLink } from "../../../openbuch/rechte/use-recht.tsx";
import { z } from "zod/mini";
import { AuftragEntwuerfe } from "../../../components/AuftragEntwuerfe.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../../components/ListenFilter.tsx";
import { textInAdresse } from "../../../lib/text-in-adresse.ts";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { useAction } from "../../../lib/use-action.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { getAuftragEntwuerfe } from "../../../server/functions/auftrag-entwuerfe.ts";
import { getOrderConfirmations } from "../../../server/functions/order-confirmations.ts";
import { ConfirmationTable } from "./-bestaetigung-tabelle.tsx";
import aktionenStyles from "../../../styles/zeilen-aktionen.css?url";

export const Route = createFileRoute("/_app/auftragsbestaetigungen/")({
  validateSearch: z.object({
    suche: z.optional(textInAdresse(z.string())),
    seite: z.optional(z.int().check(z.minimum(1), z.maximum(10_000_000))),
    archiv: z.optional(z.literal(true)),
  }),
  loaderDeps: ({ search }) => ({ suche: search.suche?.trim().slice(0, 100) || undefined, seite: search.seite, archiv: search.archiv }),
  loader: async ({ deps }) => {
    const [liste, entwuerfe] = await Promise.all([
      getOrderConfirmations({ data: { search: deps.suche, page: deps.seite, archiv: deps.archiv } }),
      getAuftragEntwuerfe(),
    ]);
    return { ...liste, entwuerfe };
  },
  head: () => ({ meta: [{ title: tabTitel("Auftragsbestätigungen") }], links: [{ rel: "stylesheet", href: aktionenStyles }] }),
  component: OrderConfirmationsPage,
});

function OrderConfirmationsPage() {
  const { data, total, alle, archiviert, limit, offset, entwuerfe } = Route.useLoaderData();
  const { suche, seite = 1, archiv } = Route.useSearch();
  const navigate = Route.useNavigate();
  // Gesucht wird mit dem gekürzten Text, nicht mit dem rohen aus der Adresse
  const { suche: gesucht } = Route.useLoaderDeps();
  // Gesucht wird auf dem Server; die Adresse bekommt den Text nach einer kurzen Pause, eine neue Suche beginnt auf Seite 1
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche, archiv }, replace: true, resetScroll: false }), "suche", 100);
  const action = useAction();
  const archivieren = useArchivieren("auftragsbestaetigung", action.run);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auftragsbestaetigungen")}</div>
          <h1>Auftragsbestätigungen</h1>
        </div>
        <div className="actions">
          <RechtLink to="/auftragsbestaetigungen/neu" className="btn btn-primary">
            Neue Auftragsbestätigung
          </RechtLink>
        </div>
      </div>
      <AuftragEntwuerfe entwuerfe={entwuerfe} />
      {alle > 0 && (
        <FilterLeiste
          label="Auftragsbestätigungen filtern"
          zaehler={zaehlerText(total, anzahlDerListe({ alle, archiviert }, { archiv: archiv ?? false, mitArchivierten: Boolean(gesucht) }), [
            "Auftragsbestätigung",
            "Auftragsbestätigungen",
            "Auftragsbestätigungen",
          ])}
        >
          <FilterSuche
            label="Auftragsbestätigungen durchsuchen"
            placeholder="Suchen: Nummer, Kunde oder externe Referenz"
            value={query}
            maxLength={100}
            onChange={setQuery}
          />
        </FilterLeiste>
      )}
      <NoticeBanner notice={action.notice} />
      <section className="card" aria-label="Liste der Auftragsbestätigungen">
        {alle === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Hier stehen die Auftragsbestätigungen, die du an Kunden schreibst, direkt oder zu einem angenommenen Angebot.
            </p>
            <RechtLink to="/auftragsbestaetigungen/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
              Neue Auftragsbestätigung
            </RechtLink>
          </>
        ) : total === 0 && gesucht ? (
          <p className="muted" style={{ margin: 0 }}>
            Keine Auftragsbestätigung passt zu „{gesucht}“.{" "}
            <Link
              to="/auftragsbestaetigungen"
              onClick={(event) => {
                if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setQuery("");
              }}
            >
              Filter zurücksetzen
            </Link>
          </p>
        ) : total === 0 ? (
          <AllesArchiviert art="auftragsbestaetigung" archiv={archiv} />
        ) : (
          <ConfirmationTable rows={data} imArchiv={archiv ?? false} archivPunkt={archivieren.punkt} />
        )}
        {(offset > 0 || offset + limit < total) && (
          <nav className="actions" aria-label="Seiten der Auftragsbestätigungen">
            {seite > 1 && (
              <Link className="btn" to="/auftragsbestaetigungen" search={{ suche, seite: seite - 1, archiv }}>
                Vorherige Seite
              </Link>
            )}
            {offset + limit < total && (
              <Link className="btn" to="/auftragsbestaetigungen" search={{ suche, seite: seite + 1, archiv }}>
                Nächste Seite
              </Link>
            )}
          </nav>
        )}
      </section>
      {alle > 0 && <ArchivZeile art="auftragsbestaetigung" anzahl={archiviert} archiv={archiv} action={action} />}
      {archivieren.dialog}
    </>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod/mini";
import { ArticleForm, type ArticlePrefill } from "../../../components/ArticleForm.tsx";
import { useTextInAdresse } from "../../../components/ListenFilter.tsx";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { artikelSuche, gezeigteArtikel } from "../../../lib/artikel-liste.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { neuParam, useNeuAusAdresse } from "../../../lib/use-neu-aus-adresse.ts";
import { ArtikelFilter, AuswahlLeiste, KeineArtikel, LoeschenDialog } from "../../../openbuch/artikel/ArtikelLeisten.tsx";
import { ArtikelListe } from "../../../openbuch/artikel/ArtikelListe.tsx";
import { csvAdresse, kopie } from "../../../openbuch/artikel/kopie.ts";
import { useArtikelAktionen } from "../../../openbuch/artikel/use-artikel-aktionen.ts";
import { useSpalten } from "../../../openbuch/artikel/use-spalten.ts";
import { getArticleCustomers, getArticles } from "../../../server/functions/articles.ts";
import { getUnits } from "../../../server/functions/units.ts";

export const Route = createFileRoute("/_app/artikel/")({
  // neu=1: „Neuer Artikel“ aus der Schnellsuche (#1052)
  validateSearch: z.extend(artikelSuche, { neu: neuParam, bearbeiten: z.optional(z.uuid()) }),
  loader: async () => {
    const [articles, units, customers] = await Promise.all([getArticles(), getUnits(), getArticleCustomers()]);
    return { articles, customers, units: units.filter((unit) => !unit.archivedAt).map((unit) => unit.label) };
  },
  head: () => ({ meta: [{ title: tabTitel("Artikel") }] }),
  component: ArticlesPage,
});

function ArticlesPage() {
  const { articles, customers, units } = Route.useLoaderData();
  const aktionen = useArtikelAktionen();
  const { gewaehlt, setGewaehlt, setNotice } = aktionen;
  const [vorlage, setVorlage] = useState<ArticlePrefill | null>(null);
  const [spalten, spalteUmschalten] = useSpalten();
  const search = Route.useSearch();
  const { archiv: showArchived = false, art, suche, bearbeiten } = search;
  const editing = articles.find((a) => a.id === bearbeiten) ?? null;
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: (prev) => ({ ...prev, suche }), replace: true, resetScroll: false }));
  const filter = { ...search, suche: query };
  const shown = gezeigteArtikel(articles, filter);
  // Was der Filter ausblendet, ist auch nicht mehr ausgewählt
  const auswahl = shown.filter((a) => gewaehlt.has(a.id));
  const gefiltert = Boolean(query.trim() || art);

  const formOpen = vorlage !== null || editing !== null;
  const oeffnen = (prefill: ArticlePrefill) => {
    if (bearbeiten) void navigate({ search: (prev) => ({ ...prev, bearbeiten: undefined }), replace: true });
    setVorlage(prefill);
    setNotice(null);
  };
  useNeuAusAdresse(() => oeffnen({}), formOpen);
  const newButton = (
    <button type="button" className="btn btn-primary" onClick={() => oeffnen({})}>
      Neuer Artikel
    </button>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/artikel")}</div>
          <h1>Artikel und Leistungen</h1>
        </div>
        {!formOpen && (
          <div className="actions">
            {newButton}
            <MoreActionsMenu
              label="Aktionen für Artikel"
              items={[
                { key: "csv", label: "CSV importieren", href: "/csv-import?art=artikel" },
                ...(shown.length > 0
                  ? [
                      {
                        key: "export",
                        label: `CSV exportieren (${shown.length})`,
                        href: csvAdresse(filter),
                        hinweis: "Mit dem Filter und den Spalten des Imports",
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )}
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Stundensätze, Tagessätze oder Pauschalen legst du einmal an und suchst sie im Editor in der Beschreibung einer Position oder unter „Aus dem Katalog
        einfügen“. Änderungen wirken nur auf neue Positionen.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        {formOpen && (
          <ArticleForm
            key={editing?.id ?? `neu-${vorlage?.description ?? ""}`}
            units={units}
            article={vorlage ? null : editing}
            {...(vorlage ? { prefill: vorlage } : {})}
            customers={customers}
            onDone={(n) => {
              if (bearbeiten) void navigate({ search: (prev) => ({ ...prev, bearbeiten: undefined }), replace: true });
              setVorlage(null);
              setNotice(n);
            }}
          />
        )}
        <NoticeBanner notice={aktionen.notice} />
        {articles.length > 0 && (
          <ArtikelFilter
            gezeigt={shown.length}
            gesamt={articles.length}
            search={search}
            query={query}
            onQuery={setQuery}
            spalten={spalten}
            onSpalte={spalteUmschalten}
          />
        )}
        {auswahl.length > 0 && <AuswahlLeiste auswahl={auswahl} archiviert={showArchived} aktionen={aktionen} />}
        <section className="card" aria-label="Artikelliste">
          {shown.length === 0 ? (
            <>
              <KeineArtikel gefiltert={gefiltert} archiviert={showArchived} bearbeiten={bearbeiten} onReset={() => setQuery("")} />
              {!gefiltert && !showArchived && !formOpen && <div style={{ alignSelf: "flex-start" }}>{newButton}</div>}
            </>
          ) : (
            <ArtikelListe
              articles={shown}
              spalten={spalten}
              suche={search}
              gewaehlt={new Set(auswahl.map((a) => a.id))}
              busy={aktionen.busy}
              onWahl={setGewaehlt}
              onEdit={(a) => {
                setVorlage(null);
                void navigate({ search: (prev) => ({ ...prev, bearbeiten: a.id }) });
              }}
              onCopy={(a) => oeffnen(kopie(a))}
              onArchive={(artikel, archived) => void aktionen.archivieren(artikel, archived)}
              onDelete={aktionen.setZuLoeschen}
            />
          )}
        </section>
      </div>
      <LoeschenDialog aktionen={aktionen} />
    </>
  );
}

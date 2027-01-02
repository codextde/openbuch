import { tabTitel } from "../../../../lib/tab-titel.ts";
import { computeInvoiceTotals, formatEuro, recurrenceLabel, TAX_TREATMENTS } from "@haben/core";
import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { RechtLink, useRecht } from "../../../../openbuch/rechte/use-recht.tsx";
import { InvoiceTabs } from "../../../../components/InvoiceTabs.tsx";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod/mini";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../../../components/ListenFilter.tsx";
import { textInAdresse } from "../../../../lib/text-in-adresse.ts";
import { formatDate } from "../../../../lib/format.ts";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { useAction } from "../../../../lib/use-action.ts";
import { getRecurringList, runRecurringNow } from "../../../../server/functions/recurring.ts";
import { RecurringInvoiceStatus } from "../../../../components/RecurringStatus.tsx";
import { Badge } from "../../../../components/Status.tsx";
import { aenderungsMerkmal, SerienAngleichen } from "../../../../openbuch/positionen/SerienAngleichen.tsx";
import { getGeaenderteVorlagen } from "../../../../server/functions/openbuch-belegstand.ts";

export const Route = createFileRoute("/_app/rechnungen/wiederkehrend/")({
  validateSearch: z.object({ suche: z.optional(textInAdresse(z.string())) }),
  loaderDeps: ({ search }) => ({ suche: search.suche?.trim().slice(0, 100) || undefined }),
  loader: async ({ deps }) => {
    const [liste, geaendert] = await Promise.all([getRecurringList({ data: deps }), getGeaenderteVorlagen()]);
    return { ...liste, geaendert };
  },
  head: () => ({ meta: [{ title: tabTitel("Wiederkehrende Rechnungen") }] }),
  component: RecurringPage,
});

function RecurringPage() {
  const { items, alle, faellig: due, geaendert } = Route.useLoaderData();
  const { suche } = Route.useSearch();
  const { suche: gesucht } = Route.useLoaderDeps();
  const navigate = Route.useNavigate();
  const [query, setQuery] = useTextInAdresse(suche, (suche) => void navigate({ search: { suche }, replace: true, resetScroll: false }), "suche", 100);
  const router = useRouter();
  const runNow = useServerFn(runRecurringNow);
  const { busy, notice, setNotice, run } = useAction();
  const abschliessen = useRecht("festschreiben");

  const onRun = () =>
    run(async () => {
      const result = await runNow();
      await router.invalidate();
      const text = `${result.created} ${result.created === 1 ? "Rechnung" : "Rechnungen"} angelegt, ${result.finalized} festgeschrieben.`;
      setNotice(result.errors.length ? { tone: "danger", text: `${text} ${result.errors.join(" ")}` } : { tone: "ok", text });
    });

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/rechnungen">Rechnungen</Link> › Wiederkehrend
          </div>
          <h1>Wiederkehrende Rechnungen</h1>
        </div>
        <div className="actions">
          {abschliessen && due > 0 && (
            <button type="button" className="btn" onClick={onRun} disabled={busy}>
              {due} fällige jetzt anlegen
            </button>
          )}
          <RechtLink to="/rechnungen/wiederkehrend/neu" className="btn btn-primary">
            Neue Vorlage
          </RechtLink>
        </div>
      </div>
      <InvoiceTabs />
      <NoticeBanner notice={notice} />
      {abschliessen && <SerienAngleichen vorlagen={geaendert} onDone={setNotice} />}
      {alle > 0 && (
        <FilterLeiste label="Vorlagen filtern" zaehler={zaehlerText(items.length, alle, ["Vorlage", "Vorlagen", "Vorlagen"])}>
          <FilterSuche
            label="Vorlagen durchsuchen"
            placeholder="Suchen: Name, Kunde, Text, Betrag oder Intervall"
            value={query}
            maxLength={100}
            onChange={setQuery}
          />
        </FilterLeiste>
      )}
      <section className="card" aria-label="Vorlagen">
        {alle === 0 ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Hier stehen die Vorlagen, aus denen Haben zu jedem Termin eine Rechnung anlegt, etwa für Monatspauschalen, Wartungsverträge oder Hosting.
            </p>
            <RechtLink to="/rechnungen/wiederkehrend/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
              Neue Vorlage
            </RechtLink>
          </>
        ) : items.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Keine Vorlage passt zu „{gesucht}“.{" "}
            <button type="button" className="link-button" onClick={() => setQuery("")}>
              Suche zurücksetzen
            </button>
          </p>
        ) : (
          <div className="table recurring-invoice-list">
            <div className="table-row head recurring-cols recurring-invoice-cols">
              <div>Vorlage</div>
              <div>Kunde</div>
              <div>Intervall</div>
              <div>Nächste</div>
              <div className="num">Netto</div>
            </div>
            {items.map(({ recurring, contactName }) => (
              <Link
                key={recurring.id}
                to="/rechnungen/wiederkehrend/$id"
                params={{ id: recurring.id }}
                className="table-row recurring-cols recurring-invoice-cols"
              >
                <div>
                  {recurring.name} <RecurringInvoiceStatus active={recurring.active} lastError={recurring.lastError} />{" "}
                  {geaendert
                    .filter(({ id }) => id === recurring.id)
                    .map((vorlage) => (
                      <Badge key={vorlage.id}>{aenderungsMerkmal(vorlage)}</Badge>
                    ))}
                  <div className="small muted">
                    {recurring.mode === "festschreiben" ? (recurring.sendByMail ? "wird festgeschrieben und gemailt" : "wird festgeschrieben") : "als Entwurf"}
                  </div>
                </div>
                <div>{contactName}</div>
                <div className="small">{recurrenceLabel(recurring.recurrence)}</div>
                <div className="small">{recurring.active ? formatDate(recurring.nextDate) : "–"}</div>
                <div className="num">
                  {formatEuro(
                    computeInvoiceTotals(
                      recurring.lines.map((l) => ({ ...l, taxRate: l.taxRate as 1900 | 700 | 0 })),
                      TAX_TREATMENTS[recurring.taxTreatment].showsVat ? recurring.priceMode : "netto",
                    ).net,
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
      <p className="small muted">Haben prüft stündlich, ob ein Termin fällig ist, und holt verpasste Termine mit ihrem Datum nach.</p>
    </>
  );
}

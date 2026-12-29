import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod/mini";
import { LohnbuchungForm } from "../../../../components/lohnbuero/LohnbuchungForm.tsx";
import { monatTitel } from "../../../../components/lohnbuero/posten.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { getLohnbuchungFormular } from "../../../../server/functions/lohnbuero.ts";

/** Lohn aus der Abrechnung eines Lohnbüros buchen; mit `korrektur` ersetzt die Buchung eine andere */
export const Route = createFileRoute("/_app/lohn/buchungen/neu")({
  validateSearch: z.object({ korrektur: z.optional(z.uuid()) }),
  loaderDeps: ({ search }) => ({ korrektur: search.korrektur }),
  loader: ({ deps }) => getLohnbuchungFormular({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Lohn buchen") }] }),
  component: LohnBuchenPage,
});

function LohnBuchenPage() {
  const data = Route.useLoaderData();
  const { korrektur } = Route.useSearch();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › <Link to="/lohn/buchungen">Lohnbuchungen</Link>
          </div>
          <h1>{data.ersetzt ? `Lohn ${monatTitel(data.ersetzt.monat)} korrigieren` : "Lohn buchen"}</h1>
        </div>
      </div>
      {korrektur && !data.ersetzt ? (
        <p className="banner" role="note">
          Diese Lohnbuchung ist schon storniert. Buche den Monat unter <Link to="/lohn/buchungen/neu">Lohn buchen</Link> neu.
        </p>
      ) : (
        <>
          <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
            {data.ersetzt
              ? "OpenBuch storniert die bisherige Buchung und bucht diese an ihrer Stelle, beides am letzten Tag des Monats."
              : "Trage die Summen aus dem Buchungsbeleg ein, den dein Steuer- oder Lohnbüro jeden Monat schickt. OpenBuch rechnet hier keinen Lohn aus."}
          </p>
          <LohnbuchungForm key={korrektur ?? "neu"} data={data} />
        </>
      )}
    </>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { ReiseForm } from "../../../openbuch/reisen/ReiseForm.tsx";
import { getReiseFormular } from "../../../server/functions/reisen.ts";
import styles from "../../../styles/reisekosten.css?url";

/** Reise erfassen; mit `kopie` stehen die Angaben einer anderen Reise schon drin */
export const Route = createFileRoute("/_app/reisekosten/neu")({
  validateSearch: z.object({ kopie: z.optional(z.uuid()) }),
  loaderDeps: ({ search }) => ({ kopie: search.kopie }),
  loader: ({ deps }) => getReiseFormular({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Reise erfassen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ReiseErfassenPage,
});

function ReiseErfassenPage() {
  const data = Route.useLoaderData();
  const { kopie } = Route.useSearch();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/reisekosten">Reisekosten</Link>
          </div>
          <h1>{kopie && data.vorhanden ? "Reise kopieren" : "Reise erfassen"}</h1>
        </div>
      </div>
      <ReiseForm key={kopie ?? "neu"} data={data} kopie={kopie !== undefined} />
    </>
  );
}

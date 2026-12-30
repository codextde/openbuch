import { type FreieArt, POSTEN_ARTEN } from "@haben/core";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { MoreActionsMenu } from "../../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { formAus } from "../../../openbuch/posten/eingabe.ts";
import { Bestand, Bewegungen, Buchen, Rechtliches, Unterlagen } from "../../../openbuch/posten/PostenAnsicht.tsx";
import { PostenDialog } from "../../../openbuch/posten/PostenDialog.tsx";
import type { PostenDaten } from "../../../openbuch/posten/Vorgaenge.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getPosten, postenLoeschenFn } from "../../../server/functions/posten.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/posten.css?url";

export const Route = createFileRoute("/_app/sonstige-posten/$id")({
  loader: ({ params }) => getPosten({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(loaderData?.posten.bezeichnung ?? "Posten") }],
    links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })),
  }),
  component: PostenPage,
});

function Aktionen({ d }: { d: PostenDaten }) {
  const navigate = useNavigate();
  const loeschen = useServerFn(postenLoeschenFn);
  const { busy, notice, run } = useAction();
  const [dialog, setDialog] = useState<"aendern" | "loeschen" | null>(null);
  const { posten: p } = d;
  const gebucht = d.bewegungen.length > 0;
  const onLoeschen = () =>
    void run(async () => {
      await loeschen({ data: p.id });
      await navigate({ to: "/sonstige-posten" });
    });
  return (
    <>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => setDialog("aendern")}>
          Ändern
        </button>
        {!gebucht && (
          <MoreActionsMenu
            label="Weitere Aktionen"
            items={[{ key: "loeschen", label: "Posten löschen", danger: true, onSelect: () => setDialog("loeschen") }]}
          />
        )}
      </div>
      <NoticeBanner notice={notice} />
      {dialog === "aendern" && (
        <PostenDialog
          id={p.id}
          start={formAus({ ...p, art: p.art as FreieArt })}
          arten={d.arten}
          gebucht={gebucht}
          heute={d.today}
          onClose={() => setDialog(null)}
        />
      )}
      <ConfirmDialog
        open={dialog === "loeschen"}
        title={`„${p.bezeichnung}“ löschen?`}
        confirmLabel="Löschen"
        danger
        onConfirm={onLoeschen}
        onClose={() => setDialog(null)}
      >
        <p>Auf den Posten ist noch nichts gebucht. Er ist danach weg.</p>
      </ConfirmDialog>
    </>
  );
}

/** Ein sonstiger Posten mit Bestand, Bewegungen und Unterlagen */
function PostenPage() {
  const d = Route.useLoaderData();
  const darf = useRecht("buchhaltung");
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/sonstige-posten">Sonstige Posten</Link> · {POSTEN_ARTEN[d.posten.art].label}
          </div>
          <h1>{d.posten.bezeichnung}</h1>
        </div>
        {darf && <Aktionen d={d} />}
      </div>
      <div className="grid-main">
        <div className="stack" style={{ gap: 16 }}>
          <Bewegungen d={d} />
          <Buchen d={d} />
          <Rechtliches hinweise={d.rechtshinweise} />
        </div>
        <div className="stack" style={{ gap: 16 }}>
          <Bestand d={d} />
          <Unterlagen key={d.posten.id} d={d} />
        </div>
      </div>
    </>
  );
}

import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import type { Dokument, Filter } from "../../../components/personalakte/akte.ts";
import { AkteFilter } from "../../../components/personalakte/AkteFilter.tsx";
import { AbgelaufenKarte, ZugriffeKarte } from "../../../components/personalakte/AkteKarten.tsx";
import { DokumentDialog, type Vorgabe } from "../../../components/personalakte/DokumentDialog.tsx";
import { DokumentTabelle } from "../../../components/personalakte/DokumentTabelle.tsx";
import { FehltKarte } from "../../../components/personalakte/FehltKarte.tsx";
import { LoeschenDialog } from "../../../components/personalakte/LoeschenDialog.tsx";
import { VorlagenListe } from "../../../components/personalakte/VorlagenListe.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { akteFilter } from "../../../lib/personalakte.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { getPersonalakte, inPapierkorbFn, wiederherstellenFn } from "../../../server/functions/personalakte.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Lohn › Personalakte: Unterlagen aller Beschäftigten, was fehlt und was gelöscht werden kann (docs/lohn-personalakte.md) */

export const Route = createFileRoute("/_app/lohn/personalakte")({
  validateSearch: akteFilter,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getPersonalakte({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Personalakte") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: AktePage,
});

function Kopf({
  filter,
  name,
  imPapierkorb,
  darf,
  onAblegen,
}: {
  filter: Filter;
  name: string | undefined;
  imPapierkorb: number;
  darf: boolean;
  onAblegen: () => void;
}) {
  return (
    <div className="page-head">
      <div>
        <div className="eyebrow">
          <Link to="/lohn">Lohn</Link> › {name || filter.papierkorb ? <Link to="/lohn/personalakte">Personalakte</Link> : "Personalakte"}
        </div>
        <h1>{name ?? "Personalakte"}</h1>
      </div>
      <div className="actions">
        {filter.person && (
          <Link to="/lohn/mitarbeiter/$id" params={{ id: filter.person }} className="btn">
            Stammdaten
          </Link>
        )}
        {(imPapierkorb > 0 || filter.papierkorb) && (
          <Link to="/lohn/personalakte" search={filter.papierkorb ? { person: filter.person } : { person: filter.person, papierkorb: true }} className="btn">
            {filter.papierkorb ? "Zurück zur Akte" : `Papierkorb (${imPapierkorb})`}
          </Link>
        )}
        {darf && !filter.papierkorb && (
          <button type="button" className="btn btn-primary" onClick={onAblegen}>
            Dokumente ablegen
          </button>
        )}
      </div>
    </div>
  );
}

function AktePage() {
  const stand = Route.useLoaderData();
  const filter = Route.useSearch() as Filter;
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const darf = useRecht("lohn");
  const { notice, setNotice, run } = useAction();
  const [weg, zurueck] = [useServerFn(inPapierkorbFn), useServerFn(wiederherstellenFn)];
  const [dialog, setDialog] = useState<Vorgabe | null>(null);
  const [loeschen, setLoeschen] = useState<Dokument | null>(null);
  const person = stand.personen.find((p) => p.id === filter.person);

  const neuLaden = (work: () => Promise<unknown>, text: string) =>
    void run(async () => {
      await work();
      await router.invalidate({ sync: true });
      setNotice({ tone: "ok", text, fokus: true });
    });
  const papierkorb = (ids: string[]) =>
    neuLaden(() => weg({ data: { ids } }), ids.length === 1 ? "Dokument in den Papierkorb gelegt." : `${ids.length} Dokumente in den Papierkorb gelegt.`);

  return (
    <>
      <Kopf
        filter={filter}
        name={person?.name}
        imPapierkorb={stand.imPapierkorb}
        darf={darf && stand.personen.length > 0}
        onAblegen={() => setDialog({ dokument: null, person: person?.id ?? "", art: "arbeitsvertrag" })}
      />
      <div className="stack">
        <NoticeBanner notice={notice} />
        {!filter.papierkorb && (
          <FehltKarte personen={stand.personen} person={filter.person} darf={darf} onAblegen={(id, art) => setDialog({ dokument: null, person: id, art })} />
        )}
        {!filter.papierkorb && <AbgelaufenKarte stand={stand} darf={darf} onPapierkorb={papierkorb} />}
        <AkteFilter
          stand={stand}
          filter={filter}
          setze={(neu) => void navigate({ search: (alt) => ({ ...alt, ...neu }), replace: "suche" in neu, resetScroll: false })}
        />
        <DokumentTabelle
          stand={stand}
          papierkorb={filter.papierkorb === true}
          darf={darf}
          aktionen={{
            aendern: (d) => setDialog({ dokument: d, person: d.employeeId, art: d.art }),
            papierkorb,
            wiederherstellen: (d) => neuLaden(() => zurueck({ data: { id: d.id! } }), "Dokument wiederhergestellt."),
            loeschen: setLoeschen,
          }}
        />
        {person && !filter.papierkorb && <VorlagenListe vorlagen={stand.vorlagen} person={person} />}
        <ZugriffeKarte stand={stand} />
        <p className="small muted" style={{ margin: 0 }}>
          Die Akte sieht nur, wer das Recht für den Bereich Lohn hat. Vorlagen für neue Beschäftigte stehen unter{" "}
          <Link to="/lohn/einrichten">Lohn einrichten</Link>.
        </p>
      </div>
      {dialog && (
        <DokumentDialog
          key={dialog.dokument?.id ?? `${dialog.person}${dialog.art}`}
          stand={stand}
          vorgabe={dialog}
          onClose={() => setDialog(null)}
          onFertig={setNotice}
        />
      )}
      {loeschen && <LoeschenDialog key={loeschen.id} d={loeschen} heute={stand.heute} onClose={() => setLoeschen(null)} onFertig={setNotice} />}
    </>
  );
}

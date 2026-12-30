import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { GeraetKarte } from "../../openbuch/benachrichtigung/GeraetKarte.tsx";
import { setzeUngelesen } from "../../openbuch/benachrichtigung/ungelesen.ts";
import { WahlKarte } from "../../openbuch/benachrichtigung/WahlKarte.tsx";
import { PfadLink } from "../../openbuch/PfadLink.tsx";
import { holeBenachrichtigungen, markiereGelesen } from "../../server/functions/benachrichtigungen.ts";

export const Route = createFileRoute("/_app/benachrichtigungen")({
  loader: () => holeBenachrichtigungen(),
  head: () => ({ meta: [{ title: tabTitel("Benachrichtigungen") }] }),
  component: BenachrichtigungenPage,
});

function BenachrichtigungenPage() {
  const { liste, arten, wahl, adresse, mail, stoerung, push } = Route.useLoaderData();
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const markiere = useServerFn(markiereGelesen);
  const ungelesen = liste.filter((eintrag) => eintrag.gelesenAt === null).length;
  useEffect(() => setzeUngelesen(ungelesen), [ungelesen]);
  const alleGelesen = () =>
    void run(async () => {
      await markiere({ data: { id: null } });
      await router.invalidate({ sync: true });
    });
  // Ohne auf die Antwort zu warten: Der Klick führt schon zur Seite dahinter
  const gelesen = (id: string) =>
    void markiere({ data: { id } })
      .then((antwort) => setzeUngelesen(antwort.ungelesen))
      .catch(() => undefined);
  return (
    <>
      <div className="page-head">
        <h1>Benachrichtigungen</h1>
        <div className="actions">
          <button type="button" className="btn" disabled={busy || ungelesen === 0} onClick={alleGelesen}>
            Alle gelesen
          </button>
        </div>
      </div>
      <div className="grid-main">
        <section className="card" aria-labelledby="neues-heading">
          <h2 id="neues-heading">Neues</h2>
          <NoticeBanner notice={notice} />
          {liste.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Noch nichts. Hier steht, wenn Geld eingeht, ein Kunde antwortet oder dir jemand eine Aufgabe gibt.
            </p>
          ) : (
            <ul className="benachrichtigungen">
              {liste.map(({ id, titel, text, pfad, erstelltAt, gelesenAt }) => (
                <li key={id} className={gelesenAt ? undefined : "ungelesen"}>
                  <p>
                    {!gelesenAt && <span className="visually-hidden">Neu: </span>}
                    <PfadLink pfad={pfad} onClick={() => gelesen(id)}>
                      {titel}
                    </PfadLink>
                  </p>
                  {text && <p className="kommentar-text small">{text}</p>}
                  <p className="small muted">{formatDateTime(erstelltAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="stack">
          <WahlKarte arten={arten} wahl={wahl} adresse={adresse} mail={mail} stoerung={stoerung} />
          <GeraetKarte push={push} />
        </div>
      </div>
    </>
  );
}

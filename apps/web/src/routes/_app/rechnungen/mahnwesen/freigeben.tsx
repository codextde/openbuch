import { Link, createFileRoute } from "@tanstack/react-router";
import { ErinnerungenSenden, ErinnerungenTabelle, OHNE_ZUGANG_ID } from "../../../../components/ErinnerungenTeile.tsx";
import { FreigabeFortschritt, FreigabeGruende } from "../../../../components/FreigabeTeile.tsx";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { useErinnerungen } from "../../../../components/use-erinnerungen.ts";
import type { ErinnerungsDaten } from "../../../../lib/erinnerungen.ts";
import { tabTitel } from "../../../../lib/tab-titel.ts";
import { getErinnerungen } from "../../../../server/functions/zahlungserinnerung.ts";
import styles from "../../../../styles/freigabe.css?url";

export const Route = createFileRoute("/_app/rechnungen/mahnwesen/freigeben")({
  loader: () => getErinnerungen(),
  head: () => ({ meta: [{ title: tabTitel("Mahnlauf") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ErinnerungenPage,
});

/** Zeile für die Tabelle der Gründe */
const mitGrund = (e: ErinnerungsDaten["angehalten"][number]) => ({ id: e.id, kunde: e.customer, zeile: e.number, grund: e.grund });

function ErinnerungenPage() {
  const daten = Route.useLoaderData();
  const { bereit, angehalten, nichtGesendet, mailBereit } = daten;
  const f = useErinnerungen(daten);
  const busy = f.fortschritt !== null;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/rechnungen">Rechnungen</Link> › <Link to="/rechnungen/mahnwesen">Mahnwesen</Link>
          </div>
          <h1>Mahnlauf</h1>
        </div>
      </div>
      <NoticeBanner notice={f.notice} />
      {f.fortschritt && <FreigabeFortschritt stand={f.fortschritt} bleibt="Was schon gesendet ist, holt Anhalten nicht zurück." onAnhalten={f.anhalten} />}
      {!busy && !mailBereit && bereit.length + nichtGesendet.length > 0 && (
        <div id={OHNE_ZUGANG_ID} className="banner banner-warn">
          <span>
            Zum Senden fehlt ein E-Mail-Zugang.{" "}
            <Link to="/einstellungen" search={{ bereich: "email" }}>
              Einrichten
            </Link>
          </span>
        </div>
      )}
      {f.nichtFreigegeben.length > 0 && !busy && (
        <section className="card" aria-labelledby="erinnerungen-abgelehnt">
          <h2 id="erinnerungen-abgelehnt">Nicht freigegeben ({f.nichtFreigegeben.length})</h2>
          <FreigabeGruende zeilen={f.nichtFreigegeben} />
        </section>
      )}
      {!busy && (
        <section className="card" aria-labelledby="erinnerungen-bereit">
          <h2 id="erinnerungen-bereit">Vorbereitet ({bereit.length})</h2>
          {bereit.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Zurzeit wartet keine Mahnung auf deine Freigabe.
            </p>
          ) : (
            <>
              <ErinnerungenSenden erinnerungen={f.vorbereitet.auswahl} gesperrt={!mailBereit} primaer onSenden={(e) => void f.onSenden(e)} />
              <ErinnerungenTabelle auswahl={f.vorbereitet} />
            </>
          )}
        </section>
      )}
      {!busy && nichtGesendet.length > 0 && (
        <section className="card" aria-labelledby="erinnerungen-gescheitert">
          <h2 id="erinnerungen-gescheitert">Nicht gesendet ({nichtGesendet.length})</h2>
          <ErinnerungenSenden erinnerungen={f.gescheitert.auswahl} erneut gesperrt={!mailBereit} onSenden={(e) => void f.onSenden(e)}>
            <p>Der letzte Versuch ist gescheitert. Stimmen Betrag und Frist noch, geht dasselbe Schreiben hinaus, sonst ein neues mit neuer Frist.</p>
          </ErinnerungenSenden>
          <ErinnerungenTabelle auswahl={f.gescheitert} />
        </section>
      )}
      {!busy && angehalten.length > 0 && (
        <section className="card" aria-labelledby="erinnerungen-angehalten">
          <h2 id="erinnerungen-angehalten">Angehalten ({angehalten.length})</h2>
          <FreigabeGruende zeilen={angehalten.map(mitGrund)} />
        </section>
      )}
      <p className="small muted">
        Hier steht, was nach dem{" "}
        <Link to="/einstellungen" search={{ bereich: "rechnungen" }} hash="mahnlauf">
          Mahnplan
        </Link>{" "}
        ansteht. Der Plan gilt für alle Kunden, am Kunden kannst du unter „Weitere Angaben“ einen eigenen festlegen. Von Hand mahnst du im{" "}
        <Link to="/rechnungen/mahnwesen">Mahnwesen</Link>.
      </p>
    </>
  );
}

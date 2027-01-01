import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod/mini";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { Belegliste } from "../../../openbuch/ladenkasse/Belegliste.tsx";
import { Kassenstaende } from "../../../openbuch/ladenkasse/Kassenstaende.tsx";
import { RechtLink, useIstInhaber } from "../../../openbuch/rechte/use-recht.tsx";
import { getKassenbelege, getKassenuebersicht } from "../../../server/functions/ladenkasse.ts";
import tabellen from "../../../styles/auswertungen.css?url";
import styles from "../../../styles/ladenkasse.css?url";

const tag = z.optional(z.iso.date());

/** Ladenkasse: Kassen in Betrieb, was zu erledigen ist, und alle Belege */
export const Route = createFileRoute("/_app/ladenkasse/")({
  validateSearch: z.object({
    kasse: z.optional(z.uuid()),
    von: tag,
    bis: tag,
    suche: z.optional(z.string()),
    seite: z.optional(z.number().check(z.int(), z.minimum(1), z.maximum(10_000))),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps: { kasse, seite, suche, ...zeitraum } }) => {
    const [uebersicht, belege] = await Promise.all([
      getKassenuebersicht(),
      getKassenbelege({ data: { ...zeitraum, kasseId: kasse, suche: suche?.slice(0, 100), seite: seite ?? 0 } }),
    ]);
    return { uebersicht, belege };
  },
  head: () => ({ meta: [{ title: tabTitel("Ladenkasse") }], links: [tabellen, styles].map((href) => ({ rel: "stylesheet", href })) }),
  component: Ladenkasse,
});

function Ladenkasse() {
  const { uebersicht, belege } = Route.useLoaderData();
  const wahl = Route.useSearch();
  const ohne = belege.kassen.length === 0;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/ladenkasse")}</div>
          <h1>Ladenkasse</h1>
        </div>
        {!ohne && (
          <div className="actions">
            <RechtLink to="/ladenkasse/finanzamt" className="btn">
              Für das Finanzamt
            </RechtLink>
            <RechtLink to="/ladenkasse/einrichten" className="btn">
              Einrichten
            </RechtLink>
          </div>
        )}
      </div>
      {ohne ? (
        <NochKeine />
      ) : (
        <>
          <Kassenstaende {...uebersicht} />
          <Belegliste daten={belege} wahl={wahl} />
        </>
      )}
    </>
  );
}

function NochKeine() {
  const inhaber = useIstInhaber();
  return (
    <section className="card stack" aria-labelledby="lk-start">
      <h2 id="lk-start" style={{ margin: 0 }}>
        Im Laden verkaufen
      </h2>
      <p style={{ margin: 0 }}>
        Du tippst oder scannst die Artikel, kassierst bar oder mit Karte und gibst den Beleg aus. Jeden Verkauf signiert deine eigene technische
        Sicherheitseinrichtung (TSE), am Abend landet die Tagessumme im Kassenbuch.
      </p>
      <p style={{ margin: 0 }}>
        Du brauchst dafür einen Vertrag mit einem Anbieter einer TSE, etwa fiskaly. Zum Ausprobieren reicht dort ein Testzugang: Eine Testkasse verkauft nichts
        Echtes und schreibt nichts in deine Bücher.
      </p>
      {inhaber ? (
        <div className="actions">
          <RechtLink to="/ladenkasse/einrichten" className="btn btn-primary">
            Ladenkasse einrichten
          </RechtLink>
        </div>
      ) : (
        <p className="muted" style={{ margin: 0 }}>
          Einrichten kann sie der Inhaber.
        </p>
      )}
    </section>
  );
}

import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { useEffect } from "react";
import { VorOrtForm } from "../components/portal/VorOrtForm.tsx";
import { AuthKarte } from "../components/AuthKarte.tsx";
import { portalFormat, portalTexte } from "../lib/portal-texte.ts";
import { tabTitel } from "../lib/tab-titel.ts";
import { mitFirmenpfad } from "../openbuch/firmen/pfad.ts";
import { seitenAnsicht } from "../openbuch/rechte/seiten.ts";
import { getAngebotVorOrt } from "../server/functions/kundenportal.ts";
import { getAuthState } from "../server/functions/setup.ts";
import portalStile from "../styles/portal.css?url";

/**
 * Angebot vor Ort unterschreiben, auf dem Telefon oder Tablet des Inhabers. Eine eigene Seite ohne Navigation: Das Gerät geht dabei
 * an den Kunden.
 */
export const Route = createFileRoute("/unterschreiben/$id")({
  beforeLoad: async ({ location, params }) => {
    const { user } = await getAuthState();
    if (!user) throw redirect({ href: `/login?weiter=${encodeURIComponent(mitFirmenpfad(location.href))}` });
    const angebot = seitenAnsicht(user, `/angebote/${params.id}`);
    if (angebot?.ansicht !== "inhaber" || angebot.nurLesen) throw redirect({ to: "/" });
  },
  loader: async ({ params }) => {
    const daten = await getAngebotVorOrt({ data: params.id });
    if (!daten) throw notFound();
    return daten;
  },
  head: ({ loaderData }) => ({
    meta: [{ title: tabTitel(`Angebot ${loaderData?.number ?? ""} unterschreiben`) }],
    links: [{ rel: "stylesheet", href: portalStile }],
  }),
  component: Unterschreiben,
});

function Unterschreiben() {
  const daten = Route.useLoaderData();
  // Kommt jemand mit „Zurück“ wieder, zeigte der Browser sonst die Seite samt allem, was die App vorher geladen hat
  useEffect(() => {
    const zeigen = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    addEventListener("pageshow", zeigen);
    return () => removeEventListener("pageshow", zeigen);
  }, []);
  if (daten.decision || daten.replacedBy) {
    return (
      <AuthKarte titel={`Angebot ${daten.number}`}>
        <p>{daten.replacedBy ? `Ersetzt durch ${daten.replacedBy}.` : "Das Angebot ist schon beantwortet."}</p>
        <div className="actions">
          <Link className="btn btn-primary" to="/angebote/$id" params={{ id: daten.id }}>
            Zum Angebot
          </Link>
        </div>
      </AuthKarte>
    );
  }
  const t = portalTexte(daten.language);
  const format = portalFormat(daten.language);
  return (
    <main className="portal portal-vor-ort">
      <header className="portal-kopf">
        <div className="portal-titel">
          <h1 lang={daten.language}>
            {t.vorOrt.titel} {daten.number}
          </h1>
          <Link className="btn btn-sm" to="/angebote/$id" params={{ id: daten.id }}>
            Abbrechen
          </Link>
        </div>
        <p className="muted" lang={daten.language}>
          {t.vom(format.tag(daten.issueDate))} · {t.fuer(daten.kunde)}
        </p>
      </header>
      <VorOrtForm
        daten={daten}
        t={t}
        format={format}
        onFertig={() => location.assign(mitFirmenpfad(`/unterschrieben?${new URLSearchParams({ angebot: daten.id, sprache: daten.language })}`))}
      />
    </main>
  );
}

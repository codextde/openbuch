import { createFileRoute, Link } from "@tanstack/react-router";
import { PasskeysCard } from "../../components/PasskeysCard.tsx";
import { PasswordCard } from "../../components/PasswordCard.tsx";
import { TwoFactorCard } from "../../components/TwoFactorCard.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { GeraeteListe } from "../../openbuch/app/GeraeteListe.tsx";
import { AdressenCard } from "../../openbuch/zugang/AdressenCard.tsx";
import { SitzungenCard } from "../../openbuch/zugang/SitzungenCard.tsx";
import { getMeinKonto } from "../../server/functions/eigenes-konto.ts";

/** „Mein Zugang“ für jede Rolle: Adressen, Passwort, Passkeys, Authenticator und Sitzungen */
export const Route = createFileRoute("/_app/zugang")({
  loader: () => getMeinKonto(),
  head: () => ({ meta: [{ title: tabTitel("Mein Zugang") }] }),
  component: ZugangPage,
});

function ZugangPage() {
  const { oidc, user } = Route.useRouteContext();
  const data = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          {user.konto === "inhaber" && (
            <div className="eyebrow">
              <Link to="/einstellungen">Einstellungen</Link> ›{" "}
              <Link to="/einstellungen" search={{ bereich: oidc.only ? "zugaenge" : "sicherheit" }}>
                {oidc.only ? "Zugänge" : "Sicherheit"}
              </Link>
            </div>
          )}
          <h1>Mein Zugang</h1>
        </div>
      </div>
      {oidc.only ? (
        <p className="small muted" style={{ margin: 0 }}>
          Die Anmeldung samt E-Mail-Adresse und zweitem Faktor verwaltet dein Anmeldedienst.
        </p>
      ) : (
        <>
          <p className="small muted nur-in-der-app" style={{ margin: 0 }}>
            Adresse, Passwort, Passkeys und zweiten Faktor änderst du im Browser, nicht in der App.
          </p>
          <div className="nicht-in-der-app" style={{ display: "contents" }}>
            <AdressenCard data={data} />
            <PasskeysCard />
            <TwoFactorCard />
            <PasswordCard />
          </div>
        </>
      )}
      {data.appGeraete.length > 0 && (
        <section className="card" aria-labelledby="app-geraete-heading">
          <h2 id="app-geraete-heading">Geräte mit der OpenBuch-App</h2>
          <GeraeteListe geraete={data.appGeraete} />
        </section>
      )}
      <SitzungenCard data={data} />
    </>
  );
}

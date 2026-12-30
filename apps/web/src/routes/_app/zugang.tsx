import { createFileRoute, Link } from "@tanstack/react-router";
import { PasskeysCard } from "../../components/PasskeysCard.tsx";
import { PasswordCard } from "../../components/PasswordCard.tsx";
import { TwoFactorCard } from "../../components/TwoFactorCard.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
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
          <AdressenCard data={data} />
          <PasskeysCard />
          <TwoFactorCard />
          <PasswordCard />
        </>
      )}
      <SitzungenCard data={data} />
    </>
  );
}

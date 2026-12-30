import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../lib/tab-titel.ts";
import { FirmenRahmen } from "../openbuch/firmen/FirmenRahmen.tsx";
import { ohneFirmaPruefen } from "../openbuch/firmen/laden.ts";
import { ErstPasswort, NeueFirmaFormular } from "../openbuch/firmen/NeueFirma.tsx";
import { getNeueFirma } from "../server/functions/firmen.ts";
import stile from "../styles/firmen.css?url";

export const Route = createFileRoute("/firmen_/neu")({
  beforeLoad: () => ohneFirmaPruefen("/firmen/neu"),
  loader: () => getNeueFirma(),
  head: () => ({ meta: [{ title: tabTitel("Neue Firma") }], links: [{ rel: "stylesheet", href: stile }] }),
  component: NeueFirma,
});

function NeueFirma() {
  const vorgaben = Route.useLoaderData();
  return (
    <FirmenRahmen titel="Neue Firma" person={null}>
      {vorgaben.sso ? (
        <div className="card stack">
          <p>
            Mit Anmeldung nur über SSO läuft jede Firma als eigene Installation, und der Anmeldedienst entscheidet, wer hinein darf. So richtest du eine weitere
            ein: docs/installation-instanzen.md.
          </p>
          <div className="actions">
            <Link to="/" className="btn">
              Zur Übersicht
            </Link>
          </div>
        </div>
      ) : vorgaben.passwortVorher ? (
        <ErstPasswort />
      ) : (
        <NeueFirmaFormular vorgaben={vorgaben} />
      )}
    </FirmenRahmen>
  );
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { AuthKarte } from "../../components/AuthKarte.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { StoreLinks } from "../../openbuch/app/StoreLinks.tsx";
import { appErhaeltlich, inAppOeffnen } from "../../openbuch/app/vertrag.ts";
import { getAppSeite } from "../../server/functions/openbuch-app.ts";

/** Hinter dem QR-Code von „Am Handy“: Die App liest daraus nur die Adresse, wer ihn mit der Kamera scannt, landet hier. Ohne Anmeldung, also ohne Angaben zur Firma */
export const Route = createFileRoute("/app/verbinden")({
  loader: () => getAppSeite(),
  head: () => ({ meta: [{ title: tabTitel("OpenBuch-App verbinden") }] }),
  component: VerbindenSeite,
});

function VerbindenSeite() {
  const { adresse, erlaubt } = Route.useLoaderData();
  return (
    <AuthKarte titel="OpenBuch-App verbinden">
      {erlaubt ? (
        <>
          <p>
            Dieser Code gehört zur OpenBuch-App.{" "}
            {appErhaeltlich() ? "Hast du sie auf diesem Gerät, geht es hier weiter:" : "Hast du sie schon, geht es hier weiter:"}
          </p>
          <div className="actions">
            <a href={inAppOeffnen(adresse)} className="btn btn-primary">
              In der App öffnen
            </a>
          </div>
          <StoreLinks />
          <p className="small muted">
            Oder gib in der App diese Adresse ein:{" "}
            <span className="mono" style={{ overflowWrap: "anywhere" }}>
              {adresse}
            </span>
          </p>
        </>
      ) : (
        <p>Hier ist die OpenBuch-App nicht erlaubt. Ein Inhaber kann sie in den Einstellungen einschalten.</p>
      )}
      <p>
        Ohne App: <Link to="/">OpenBuch im Browser öffnen</Link>
      </p>
    </AuthKarte>
  );
}

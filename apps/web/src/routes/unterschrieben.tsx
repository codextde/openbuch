import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { portalTexte } from "../lib/portal-texte.ts";
import { tabTitel } from "../lib/tab-titel.ts";
import { mitFirmenpfad } from "../openbuch/firmen/pfad.ts";
import portalStile from "../styles/portal.css?url";

/**
 * Nach der Unterschrift vor Ort. Das Gerät hält noch der Kunde: Die Seite zeigt nichts aus der App, und zurück geht es nur über
 * die Anmeldung.
 */
export const Route = createFileRoute("/unterschrieben")({
  validateSearch: z.object({ angebot: z.uuid().optional().catch(undefined), sprache: z.enum(["de", "en"]).catch("de") }),
  head: () => ({ meta: [{ title: tabTitel("Unterschrieben") }], links: [{ rel: "stylesheet", href: portalStile }] }),
  component: Unterschrieben,
});

function Unterschrieben() {
  const { angebot, sprache } = Route.useSearch();
  const { vorOrt } = portalTexte(sprache);
  return (
    <main className="portal portal-schmal">
      <section className="card">
        <h1 lang={sprache}>{vorOrt.fertigTitel}</h1>
        <p lang={sprache}>{vorOrt.fertigText}</p>
      </section>
      <a className="btn portal-leise" href={`/login?weiter=${encodeURIComponent(mitFirmenpfad(angebot ? `/angebote/${angebot}` : "/"))}`}>
        Zurück zu OpenBuch
      </a>
    </main>
  );
}

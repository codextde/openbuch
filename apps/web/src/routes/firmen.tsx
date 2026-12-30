import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { tabTitel } from "../lib/tab-titel.ts";
import { FirmaKarte } from "../openbuch/firmen/FirmaKarte.tsx";
import { FirmenRahmen } from "../openbuch/firmen/FirmenRahmen.tsx";
import { ohneFirmaPruefen } from "../openbuch/firmen/laden.ts";
import { FirmenVerwalten, OffeneAuftraege } from "../openbuch/firmen/Verwaltung.tsx";
import { getFirmen } from "../server/functions/firmen.ts";
import stile from "../styles/firmen.css?url";

/** „Alle Firmen“: Startseite nach der Anmeldung, wenn es mehrere gibt */
export const Route = createFileRoute("/firmen")({
  beforeLoad: () => ohneFirmaPruefen("/firmen"),
  loader: async () => {
    const stand = await getFirmen();
    const { firmen, verwaltung, mehrere } = stand;
    if (!mehrere && !verwaltung?.offen.length) throw redirect({ to: verwaltung ? "/firmen/neu" : "/" });
    // Wer nur in eine Firma darf, merkt von den anderen nichts
    if (!verwaltung && firmen.length === 1) throw redirect({ href: `${firmen[0]!.url}/`, reloadDocument: true });
    return stand;
  },
  head: () => ({ meta: [{ title: tabTitel("Alle Firmen") }], links: [{ rel: "stylesheet", href: stile }] }),
  component: AlleFirmen,
});

function AlleFirmen() {
  const { name, firmen, verwaltung, mehrere } = Route.useLoaderData();
  return (
    <FirmenRahmen
      titel="Alle Firmen"
      person={name}
      aktionen={
        <div className="actions">
          {!mehrere && (
            <Link to="/" className="btn">
              Zur Übersicht
            </Link>
          )}
          {verwaltung && (
            <Link to="/firmen/neu" className="btn">
              Neue Firma
            </Link>
          )}
        </div>
      }
    >
      {verwaltung && <OffeneAuftraege verwaltung={verwaltung} />}
      {mehrere && firmen.length === 0 && (
        <p>Du hast gerade in keiner Firma einen Zugang. Bitte einen Inhaber, dich einzuladen oder deinen Zugang wieder freizugeben.</p>
      )}
      <div className="firmen-karten">
        {firmen.map((firma) => (
          <FirmaKarte key={firma.nr} firma={firma} />
        ))}
      </div>
      {verwaltung && <FirmenVerwalten firmen={firmen} archiviert={verwaltung.archiviert} />}
    </FirmenRahmen>
  );
}

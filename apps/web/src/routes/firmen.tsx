import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { z } from "zod";
import { tabTitel } from "../lib/tab-titel.ts";
import { FirmaKarte } from "../openbuch/firmen/FirmaKarte.tsx";
import { FirmenRahmen } from "../openbuch/firmen/FirmenRahmen.tsx";
import { ohneFirmaPruefen } from "../openbuch/firmen/laden.ts";
import { TEILEN_OHNE_FIRMA } from "../openbuch/firmen/pfad.ts";
import { SystemversandHinweis } from "../openbuch/firmen/SystemversandHinweis.tsx";
import { FirmenVerwalten, OffeneAuftraege } from "../openbuch/firmen/Verwaltung.tsx";
import { getFirmen } from "../server/functions/firmen.ts";
import stile from "../styles/firmen.css?url";

/** „Alle Firmen“: Startseite nach der Anmeldung, wenn es mehrere gibt */
export const Route = createFileRoute("/firmen")({
  validateSearch: z.object({ hinweis: z.literal("teilen").optional().catch(undefined) }),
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
  const { name, firmen, verwaltung, mehrere, systemversand } = Route.useLoaderData();
  const { hinweis } = Route.useSearch();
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
      {hinweis && (
        <div className="banner banner-warn" role="status">
          {TEILEN_OHNE_FIRMA}
        </div>
      )}
      {verwaltung && <OffeneAuftraege verwaltung={verwaltung} />}
      {mehrere && firmen.length === 0 && (
        <p>Du hast gerade in keiner Firma einen Zugang. Bitte einen Inhaber, dich einzuladen oder deinen Zugang wieder freizugeben.</p>
      )}
      <div className="firmen-karten">
        {firmen.map((firma) => (
          <FirmaKarte key={firma.nr} firma={firma} />
        ))}
      </div>
      {verwaltung && mehrere && !systemversand && <SystemversandHinweis />}
      {verwaltung && <FirmenVerwalten firmen={firmen} archiviert={verwaltung.archiviert} />}
    </FirmenRahmen>
  );
}

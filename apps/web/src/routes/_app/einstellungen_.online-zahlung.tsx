import { createFileRoute, Link } from "@tanstack/react-router";
import { AnbieterCard } from "../../components/online-zahlung/AnbieterCard.tsx";
import { VorgabenCard } from "../../components/online-zahlung/VorgabenCard.tsx";
import { ZahlungZeile } from "../../components/online-zahlung/ZahlungZeile.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getOnlineZahlung } from "../../server/functions/online-zahlung.ts";

export const Route = createFileRoute("/_app/einstellungen_/online-zahlung")({
  loader: () => getOnlineZahlung(),
  head: () => ({ meta: [{ title: tabTitel("Online bezahlen") }] }),
  component: OnlineZahlung,
});

function OnlineZahlung() {
  const daten = Route.useLoaderData();
  const verbunden = daten.anbieter.some((a) => a.verbindung);
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "rechnungen" }}>
            ‹ Rechnungen
          </Link>
          <h1>Online bezahlen</h1>
        </div>
      </div>
      <div className="stack">
        {!daten.portalAktiv && (
          <div className="banner banner-info">
            <span>
              Kunden bezahlen über den Kundenlink. Schalte dafür zuerst das <Link to="/einstellungen/kundenportal">Kundenportal</Link> ein.
            </span>
          </div>
        )}
        {verbunden ? (
          <VorgabenCard daten={daten} />
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Kunden bezahlen Rechnungen über den Kundenlink, das Geld geht direkt auf dein Konto beim Anbieter. Ein Anbieter genügt.
          </p>
        )}
        {daten.anbieter.map((a) => (
          <AnbieterCard key={a.provider} anbieter={a} />
        ))}
        {daten.zahlungen.length > 0 && (
          <section className="card" aria-labelledby="letzte-zahlungen">
            <h2 id="letzte-zahlungen">Letzte Zahlungen</h2>
            {daten.zahlungen.map((z) => (
              <ZahlungZeile key={z.id} zahlung={z}>
                <Link to="/rechnungen/$id" params={{ id: z.rechnungId }}>
                  Rechnung {z.nummer}
                </Link>{" "}
                ·{" "}
              </ZahlungZeile>
            ))}
          </section>
        )}
      </div>
    </>
  );
}

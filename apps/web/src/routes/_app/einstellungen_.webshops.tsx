import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { ShopFormular } from "../../openbuch/webshops/ShopFormular.tsx";
import { ShopKarte } from "../../openbuch/webshops/ShopKarte.tsx";
import { ZuKlaeren, ZuletztUebernommen } from "../../openbuch/webshops/Vorgaenge.tsx";
import { getWebshops } from "../../server/functions/webshops.ts";
import reportStyles from "../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/einstellungen_/webshops")({
  loader: () => getWebshops(),
  head: () => ({ meta: [{ title: tabTitel("Webshops") }], links: [{ rel: "stylesheet", href: reportStyles }] }),
  component: Webshops,
});

function Webshops() {
  const daten = Route.useLoaderData();
  const [neu, setNeu] = useState(false);
  const [hinweise, setHinweise] = useState<string[]>([]);
  const fertig = (neue?: string[]) => {
    setNeu(false);
    if (neue) setHinweise(neue);
  };
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "erweiterungen" }}>
            ‹ Erweiterungen
          </Link>
          <h1>Webshops</h1>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setNeu(true)}>
            Shop verbinden
          </button>
        </div>
      </div>
      <div className="stack">
        {hinweise.length > 0 && (
          <div className="banner banner-info" role="status">
            <span>{hinweise.join(" ")}</span>
          </div>
        )}
        {daten.shops.length === 0 && (
          <p className="muted" style={{ margin: 0, maxWidth: 760 }}>
            Verbinde WooCommerce, Shopify, Shopware oder ePages mit deinem eigenen Schlüssel. Bezahlte Bestellungen werden Rechnungen oder Sammelbelege,
            Erstattungen Korrekturen, und die Zahlungen ordnet OpenBuch zu.
          </p>
        )}
        <ZuKlaeren vorgaenge={daten.klaeren} />
        {daten.shops.map((shop) => (
          <ShopKarte key={shop.id} daten={daten} shop={shop} onHinweise={setHinweise} />
        ))}
        <ZuletztUebernommen vorgaenge={daten.letzte} />
      </div>
      <FormDialog open={neu} title="Shop verbinden" onClose={() => setNeu(false)}>
        <ShopFormular daten={daten} onFertig={fertig} />
      </FormDialog>
    </>
  );
}

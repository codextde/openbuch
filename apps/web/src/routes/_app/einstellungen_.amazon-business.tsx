import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { LetzteEinkaeufe, OhneRechnung } from "../../openbuch/amazon-einkauf/Einkaeufe.tsx";
import { ZugangFormular } from "../../openbuch/amazon-einkauf/ZugangFormular.tsx";
import { ZugangKarte } from "../../openbuch/amazon-einkauf/ZugangKarte.tsx";
import { getAmazonEinkauf } from "../../server/functions/amazon-einkauf.ts";
import reportStyles from "../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/einstellungen_/amazon-business")({
  loader: () => getAmazonEinkauf(),
  head: () => ({ meta: [{ title: tabTitel("Amazon Business") }], links: [{ rel: "stylesheet", href: reportStyles }] }),
  component: AmazonBusiness,
});

function AmazonBusiness() {
  const daten = Route.useLoaderData();
  const [offen, setOffen] = useState(false);
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "erweiterungen" }}>
            ‹ Erweiterungen
          </Link>
          <h1>Amazon Business</h1>
        </div>
        {!daten.zugang && (
          <div className="actions">
            <button type="button" className="btn btn-primary" onClick={() => setOffen(true)}>
              Verbinden
            </button>
          </div>
        )}
      </div>
      <div className="stack">
        {daten.zugang ? (
          <ZugangKarte daten={daten} zugang={daten.zugang} onBearbeiten={() => setOffen(true)} />
        ) : (
          <p className="muted" style={{ margin: 0, maxWidth: 760 }}>
            OpenBuch holt täglich die Rechnungen zu deinen Einkäufen bei Amazon Business und legt sie unter Belege ab, mit Bestellnummer und Verkäufer. Schickt
            Amazon dir die Rechnungen schon per E-Mail, genügt das{" "}
            <Link to="/einstellungen" search={{ bereich: "email" }}>
              Postfach für Belege
            </Link>
            .
          </p>
        )}
        <OhneRechnung einkaeufe={daten.fehlend} />
        <LetzteEinkaeufe einkaeufe={daten.letzte} />
      </div>
      <FormDialog open={offen} title="Amazon Business verbinden" onClose={() => setOffen(false)}>
        <ZugangFormular daten={daten} onFertig={() => setOffen(false)} />
      </FormDialog>
    </>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useBrowserSprache } from "../components/portal/PortalZugang.tsx";
import { rueckweg } from "../lib/portal-rueckweg.ts";
import { portalTexte } from "../lib/portal-texte.ts";
import portalStile from "../styles/portal.css?url";

/** Rückkehr vom Zahlungsdienstleister: führt im selben Tab zur Rechnung zurück, sonst steht hier, wo sie zu finden ist */
export const Route = createFileRoute("/k/zurueck")({
  head: () => ({ meta: [{ title: "Rechnung" }], links: [{ rel: "stylesheet", href: portalStile }] }),
  component: Zurueck,
});

function Zurueck() {
  const { zahlung } = portalTexte(useBrowserSprache());
  const [ohneWeg, setOhneWeg] = useState(false);
  useEffect(() => {
    const pfad = rueckweg();
    if (pfad) location.replace(pfad);
    else setOhneWeg(true);
  }, []);
  return (
    <main className="portal portal-schmal">
      <section className="card">
        <h1>{zahlung.zurueckTitel}</h1>
        {ohneWeg && <p>{zahlung.zurueckText}</p>}
      </section>
    </main>
  );
}

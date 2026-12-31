import { createFileRoute, Link } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { KasseEinlesen } from "../../openbuch/kasse/KasseEinlesen.tsx";
import tabellen from "../../styles/auswertungen.css?url";

export const Route = createFileRoute("/_app/kasse_/einlesen")({
  head: () => ({ meta: [{ title: tabTitel("Kassenabschlüsse einlesen") }], links: [{ rel: "stylesheet", href: tabellen }] }),
  component: Seite,
});

function Seite() {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/kasse">Kasse</Link>
          </div>
          <h1>Kassenabschlüsse einlesen</h1>
        </div>
      </div>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        OpenBuch liest die Tagesabschlüsse deiner Registrierkasse und bucht jeden Tag wie eine <Link to="/kasse/tageseinnahme">Tageseinnahme</Link>. Die Kasse
        mit TSE ersetzt es nicht.
      </p>
      <KasseEinlesen />
    </>
  );
}

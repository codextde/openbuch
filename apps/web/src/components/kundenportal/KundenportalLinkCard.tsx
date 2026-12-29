import { Link } from "@tanstack/react-router";

/** Weg aus den Einstellungen zu den Rechnungen auf die eigene Seite des Kundenportals */
export function KundenportalLinkCard() {
  return (
    <section className="card" aria-labelledby="kundenportal-heading">
      <h2 id="kundenportal-heading">Kundenportal</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Kunden sehen Belege über einen Link und nehmen Angebote online an.
      </p>
      <div className="actions">
        <Link className="btn" to="/einstellungen/kundenportal">
          Kundenportal einrichten
        </Link>
      </div>
    </section>
  );
}

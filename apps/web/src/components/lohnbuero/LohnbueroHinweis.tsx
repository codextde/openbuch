import { Link } from "@tanstack/react-router";

/** Auf Personal › Lohn der Weg für alle, deren Lohn ein Steuer- oder Lohnbüro abrechnet */
export function LohnbueroHinweis() {
  return (
    <div className="banner banner-info banner-aktion" role="note">
      <span>
        Rechnet dein Steuer- oder Lohnbüro den Lohn ab? Dann brauchst du hier keine Mitarbeiter: Buche einmal im Monat die Summen aus seiner Abrechnung.
      </span>
      <Link to="/lohn/buchungen" className="btn btn-sm">
        Lohnbuchungen
      </Link>
    </div>
  );
}

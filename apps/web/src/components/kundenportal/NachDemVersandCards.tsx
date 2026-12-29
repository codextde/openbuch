import { Link } from "@tanstack/react-router";
import { QuoteReminderCard } from "../QuoteReminderCard.tsx";

/** Weg aus den Einstellungen zu den Rechnungen auf die eigene Seite des Kundenportals */
function KundenportalLinkCard() {
  return (
    <section className="card" aria-labelledby="kundenportal-heading">
      <h2 id="kundenportal-heading">Kundenportal</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Kunden sehen Belege über einen Link, nehmen Angebote online an und bezahlen Rechnungen.
      </p>
      <div className="actions">
        <Link className="btn" to="/einstellungen/kundenportal">
          Kundenportal einrichten
        </Link>
        <Link className="btn" to="/einstellungen/online-zahlung">
          Online bezahlen einrichten
        </Link>
      </div>
    </section>
  );
}

/** Was mit einem Angebot nach dem Versand geschieht: Nachfassen und die Antwort des Kunden online */
export function NachDemVersandCards({ reminderDays }: { reminderDays: number }) {
  return (
    <>
      <QuoteReminderCard days={reminderDays} />
      <KundenportalLinkCard />
    </>
  );
}

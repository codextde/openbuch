import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import type { Zahlungshinweise as Hinweise } from "../server/modules/bank/index.ts";

/** So viele Zeilen zeigt die Übersicht; der Rest steht unter Belege */
const HOECHSTENS = 3;

/** Auf der Übersicht: angekündigte Abbuchungen, die ausbleiben; ohne sie fehlt die Karte. Skonto und Fälligkeit stehen unter „Zu erledigen“ */
export function Zahlungshinweise({ hinweise: { abbuchungen } }: { hinweise: Hinweise }) {
  if (abbuchungen.length === 0) return null;
  const weitere = Math.max(0, abbuchungen.length - HOECHSTENS);
  return (
    <section className="card" aria-labelledby="zahlungshinweise">
      <h2 id="zahlungshinweise">Zahlungen an Lieferanten</h2>
      {abbuchungen.slice(0, HOECHSTENS).map((b) => (
        <div key={b.id} className="history-row">
          <span>
            <Link to="/belege/$id" params={{ id: b.id }}>
              {b.lieferant}
            </Link>
            : Abbuchung vom {formatDate(b.am)} fehlt
          </span>
          <span className="small muted">{formatEuro(b.offen)}</span>
        </div>
      ))}
      {weitere > 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {weitere === 1 ? "Ein weiterer Beleg" : `${weitere} weitere Belege`} unter <Link to="/belege">Belege</Link>.
        </p>
      )}
    </section>
  );
}

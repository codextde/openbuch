import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import type { Zahlungshinweise as Hinweise } from "../server/modules/bank/index.ts";

/** So viele Zeilen je Art zeigt die Übersicht; der Rest steht unter Belege */
const HOECHSTENS = 3;

/** Auf der Übersicht: Belege, bei denen sich früh zahlen lohnt, und Abbuchungen, die ausbleiben. Ohne beides fehlt die Karte */
export function Zahlungshinweise({ hinweise: { skonto, abbuchungen } }: { hinweise: Hinweise }) {
  if (skonto.length === 0 && abbuchungen.length === 0) return null;
  const weitere = Math.max(0, skonto.length - HOECHSTENS) + Math.max(0, abbuchungen.length - HOECHSTENS);
  return (
    <section className="card" aria-labelledby="zahlungshinweise">
      <h2 id="zahlungshinweise">Zahlungen an Lieferanten</h2>
      {skonto.slice(0, HOECHSTENS).map((b) => (
        <div key={b.id} className="history-row">
          <span>
            <Link to="/belege/$id" params={{ id: b.id }}>
              {b.lieferant}
            </Link>{" "}
            bis {formatDate(b.bis)} zahlen
          </span>
          <span className="small muted">spart {formatEuro(b.spart)}</span>
        </div>
      ))}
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

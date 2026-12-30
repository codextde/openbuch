import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { getVorbereitet } from "../../server/functions/zahlungen.ts";

/** Die letzten Dateien zum erneuten Herunterladen; jede einzelne Überweisung steht im Reiter „Erzeugt“ */
export function ErzeugteDateien({ transfers }: { transfers: Awaited<ReturnType<typeof getVorbereitet>>["transfers"] }) {
  if (transfers.length === 0) return null;
  return (
    <section className="card" aria-label="Erzeugte Dateien">
      <div className="card-head">
        <h2 style={{ margin: 0, fontSize: 16 }}>Erzeugte Dateien</h2>
        <Link to="/ueberweisungen/erzeugt" className="small">
          Alle Überweisungen
        </Link>
      </div>
      <div className="table">
        <div className="table-row head sepa-file-cols">
          <div>Erzeugt</div>
          <div>Ausführung</div>
          <div>Konto</div>
          <div className="num">Betrag</div>
          <div />
        </div>
        {transfers.map((t) => (
          <div key={t.id} className="table-row sepa-file-cols">
            <div className="small muted">{formatDateTime(t.createdAt)}</div>
            <div className="small">{formatDate(t.executionDate)}</div>
            <div className="small" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
              {t.accountName}
              <span className="muted" style={{ display: "block" }}>
                {t.lohn && "Lohn · "}
                {t.numberOfTransactions} Überweisung{t.numberOfTransactions === 1 ? "" : "en"}
              </span>
            </div>
            <div className="num">{formatEuro(t.controlSum)}</div>
            <div style={{ justifySelf: "end" }}>
              <a className="btn btn-sm" href={`/api/ueberweisung/${t.id}`} download={`${t.messageId}.xml`} aria-label={`${t.messageId}.xml herunterladen`}>
                Herunterladen
              </a>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

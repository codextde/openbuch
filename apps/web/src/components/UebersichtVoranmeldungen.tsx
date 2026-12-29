import { formatEuro, periodKey, periodLabel } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate } from "../lib/format.ts";
import type { getLaufendeVoranmeldung } from "../server/functions/uebersicht.ts";
import type { UebersichtDaten } from "./UebersichtKennzahlen.tsx";

/** Das Zertifikat ist keine Kennzahl; es gehört zum Senden der Voranmeldungen, Ablauf und Fehlen meldet „Zu erledigen“ */
function ZertifikatZeile({ certificate }: { certificate: UebersichtDaten["certificate"] }) {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      ELSTER-Zertifikat: {certificate ? certificate.filename : "nicht hinterlegt"}
      {certificate && (certificate.validUntil ? ` · gültig bis ${formatDate(certificate.validUntil)}` : " · Ablaufdatum unbekannt")}
    </p>
  );
}

type Laufend = Awaited<ReturnType<typeof getLaufendeVoranmeldung>>;

/** Die zuletzt gesendeten Voranmeldungen auf der Übersicht, davor der laufende Zeitraum mit dem Betrag bis heute */
export function LetzteVoranmeldungen({ data, elsterHinweise, laufend }: { data: UebersichtDaten; elsterHinweise: boolean; laufend: Laufend }) {
  return (
    <section className="card" aria-labelledby="recent-heading">
      <h2 id="recent-heading">Letzte Voranmeldungen</h2>
      {laufend && (
        <div className="history-row">
          <div className="karten-zeile">
            <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: periodKey(laufend.period) }}>
              {periodLabel(laufend.period)}
            </Link>
            <span className="small muted">läuft noch · fällig {formatDate(laufend.faellig)}</span>
          </div>
          <span className="voranmeldung-bisher">
            <span className="small muted">bisher</span> <span className="amount">{formatEuro(laufend.kz83)}</span>
          </span>
        </div>
      )}
      {data.recent.length === 0 ? (
        <p className="muted">Noch keine Voranmeldung über Haben gesendet.</p>
      ) : (
        data.recent.map((entry) => (
          <div key={entry.id} className="history-row">
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Link to="/umsatzsteuer/$zeitraum" params={{ zeitraum: periodKey(entry) }}>
                {periodLabel(entry)}
                {entry.berichtigt ? " (berichtigt)" : ""}
              </Link>
              <span className="small muted">gesendet {formatDate(entry.sentAt!)}</span>
            </div>
            <span className="amount">{formatEuro(entry.kz83)}</span>
          </div>
        ))
      )}
      {elsterHinweise && <ZertifikatZeile certificate={data.certificate} />}
    </section>
  );
}

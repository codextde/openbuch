import { Link } from "@tanstack/react-router";
import { formatDateTime } from "../../lib/format.ts";
import type { getQonto } from "../../server/functions/qonto.ts";

/** Die Verbindung zu Qonto unter Einstellungen › Bank; mehr steht auf ihrer eigenen Seite */
export function QontoHinweis({ qonto: { verbindung: v } }: { qonto: Awaited<ReturnType<typeof getQonto>> }) {
  if (!v) return null;
  const was = [v.belege && "Belege", v.konten.some((k) => k.umsaetze) && "Umsätze"].filter(Boolean).join(" und ");
  return (
    <section className="card" aria-labelledby="qonto-verbindung">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2 id="qonto-verbindung">Qonto</h2>
        <Link to="/bank/qonto" className="btn btn-sm">
          Öffnen
        </Link>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        {was || "Kein Abruf"}
        {v.lastSyncAt && ` · zuletzt ${formatDateTime(v.lastSyncAt)}`}
      </p>
      {v.lastError && <div className="banner banner-danger">{v.lastError}</div>}
    </section>
  );
}

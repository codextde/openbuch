import { formatDate, formatDateTime } from "../lib/format.ts";
import { ALLE_QUELLEN } from "../lib/token-quelle.ts";
import type { getMcpSettings } from "../server/functions/mcp.ts";
import { rechteZeile } from "./mcp-token-rechte.ts";
import { Status, type StatusLook } from "./Status.tsx";

export type Token = Awaited<ReturnType<typeof getMcpSettings>>["tokens"][number];

const STATUS: Record<"aktiv" | "abgelaufen" | "widerrufen" | "deaktiviert" | "unbestaetigt", StatusLook> = {
  aktiv: { text: "Aktiv", tone: "ok" },
  abgelaufen: { text: "Abgelaufen", tone: "warn" },
  widerrufen: { text: "Widerrufen" },
  deaktiviert: { text: "Deaktiviert", tone: "warn" },
  unbestaetigt: { text: "Unbestätigt", tone: "warn", emphasis: "notice" },
};

/** Wofür die Quelle eines Tokens gilt, nach seinen Rechten (QUELLEN_SCOPES) */
function quellenBelege(scopes: readonly string[]) {
  const lieferscheine = scopes.includes("lieferscheine:festschreiben");
  const rechnungen = ["rechnungen:festschreiben", "rechnungen:mahnen", "rechnungen:stornieren"].some((recht) => scopes.includes(recht));
  return lieferscheine ? (rechnungen ? "Rechnungen und Lieferscheine" : "Lieferscheine") : "Rechnungen";
}

/** Welche Rechnungsentwürfe das Token festschreibt; neben Lieferscheinen ausdrücklich nur zu den Rechnungen */
function festschreibenZusatz(scopes: readonly string[], auchUnbezahlt: boolean) {
  const auchLieferscheine = scopes.includes("lieferscheine:festschreiben");
  if (auchUnbezahlt) return auchLieferscheine ? ", auch unbezahlte Rechnungsentwürfe" : ", auch unbezahlte Entwürfe";
  return auchLieferscheine ? ", Rechnungen nur „Bereits bezahlt“" : ", nur „Bereits bezahlt“";
}

/** Ein Zugang in der Liste mit Rechten, Ende und dem, was sich mit ihm tun lässt */
export function TokenZeile({
  token,
  busy,
  onTakeOver,
  onRevoke,
  onErneuern,
}: {
  token: Token;
  busy: boolean;
  onTakeOver: () => void;
  onRevoke: () => void;
  onErneuern: (art: "verlaengern" | "kopieren") => void;
}) {
  return (
    <div className="history-row">
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ fontWeight: 500 }}>
          {token.name}{" "}
          <Status tone={STATUS[token.status].tone} emphasis={STATUS[token.status].emphasis} inline>
            {STATUS[token.status].text}
          </Status>
        </span>
        <span className="small muted">
          {token.oauth ? "OAuth-Verbindung" : <span className="mono">{token.prefix}…</span>} · angelegt {formatDate(token.createdAt)} ·{" "}
          {token.status === "widerrufen" ? `widerrufen ${formatDate(token.revokedAt!)}` : `gültig bis ${formatDate(token.expiresAt)}`} ·{" "}
          {token.lastUsedAt ? `zuletzt benutzt ${formatDateTime(token.lastUsedAt)}` : "noch nicht benutzt"}
        </span>
        <span className="small muted">Verantwortlich: {token.responsibleName ?? token.responsibleId ?? "Noch nicht zugeordnet"}</span>
        {token.disabledAt && (
          <span className="small muted">
            Deaktiviert:{" "}
            {token.disabledReason === "inhaberrolle-entzogen" ? "Inhaberrolle entzogen oder Zugang gesperrt" : "Verantwortung noch nicht zugeordnet"}
          </span>
        )}
        {token.status === "unbestaetigt" && (
          <span className="small muted">Gilt erst wieder, wenn der Verantwortliche sich angemeldet hat oder jemand den Token übernimmt.</span>
        )}
        <span className="small muted">Rechte: {rechteZeile(token.scopes)}</span>
        {token.finalizeSource && (
          <span className="small muted">
            {token.finalizeSource === ALLE_QUELLEN ? (
              `Für alle ${quellenBelege(token.scopes)}`
            ) : (
              <>
                Nur für {quellenBelege(token.scopes)} der Quelle <span className="mono">{token.finalizeSource}</span>
              </>
            )}
            {token.scopes.includes("rechnungen:festschreiben") && festschreibenZusatz(token.scopes, token.finalizeUnpaid)}
          </span>
        )}
      </div>
      <div className="actions">
        {token.canTakeOver && (
          <button type="button" className="btn" disabled={busy} onClick={onTakeOver}>
            Übernehmen und reaktivieren
          </button>
        )}
        {!token.oauth && (token.status === "aktiv" || token.status === "abgelaufen") && (
          <button type="button" className="btn" disabled={busy} onClick={() => onErneuern("verlaengern")}>
            Verlängern
          </button>
        )}
        {!token.oauth && (
          <button type="button" className="btn" disabled={busy} onClick={() => onErneuern("kopieren")}>
            Kopieren
          </button>
        )}
        {(token.status === "aktiv" || token.status === "deaktiviert" || token.status === "unbestaetigt") && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={onRevoke}>
            Widerrufen
          </button>
        )}
      </div>
    </div>
  );
}

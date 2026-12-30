import { formatEuro, type VatPostenStand } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { formatDate } from "../../lib/format.ts";
import { VoranmeldungUeberweisen } from "../../openbuch/zahlungen/VoranmeldungUeberweisen.tsx";
import type { VoranmeldungUeberweisen as Ueberweisung } from "../../server/modules/zahlungen/index.ts";
import { Status } from "../Status.tsx";

/**
 * Zahllast bzw. Erstattung der abgegebenen Voranmeldung als offener Posten: Betrag, Fälligkeit, Zahlungen aus dem
 * Bankabgleich und was offen ist; eine berichtigte Anmeldung als eigener Posten über die Differenz.
 */
export function UstvaZahlung({ posten, ueberweisen }: { posten: VatPostenStand[]; ueberweisen: Ueberweisung[] }) {
  const headingId = useId();
  if (posten.length === 0) return null;
  return (
    <section className="card" aria-labelledby={headingId}>
      <h2 id={headingId}>Zahlung an das Finanzamt</h2>
      {posten.map((p) => (
        <div key={p.vatReturnId} className="stack" style={{ gap: 4 }}>
          <div className="history-row">
            <span style={{ fontWeight: 500 }}>
              {p.berichtigt ? "Berichtigung: " : ""}
              {p.betrag >= 0 ? "Zahllast" : "Erstattung"} {formatEuro(Math.abs(p.betrag))}
            </span>
            {p.offen === 0 ? (
              <Status tone="ok" inline edge>
                Ausgeglichen
              </Status>
            ) : (
              <Status tone="info" inline edge detail={formatEuro(Math.abs(p.offen))}>
                Offen
              </Status>
            )}
          </div>
          <span className="small muted">
            {p.betrag >= 0 ? "fällig" : "Erstattung ab Zustimmung des Finanzamts, frühestens"} {formatDate(p.faellig)}
            {p.verrechnet !== 0 ? ` · ${formatEuro(Math.abs(p.verrechnet))} mit der Berichtigung verrechnet` : ""}
          </span>
          {p.zahlungen.map((z) => (
            <span key={z.id} className="small">
              {formatDate(z.bookingDate)} · {z.amount < 0 ? "Zahlung" : "Erstattung"} {formatEuro(Math.abs(z.amount))}
              {z.ohneBezug ? " (ohne Bezug zugeordnet, Betrag passt)" : ""}
            </span>
          ))}
          {ueberweisen
            .filter((u) => u.vatReturnId === p.vatReturnId)
            .map((u) => (
              <VoranmeldungUeberweisen key={u.vatReturnId} ueberweisung={u} faellig={p.faellig} />
            ))}
        </div>
      ))}
      {posten.some((p) => p.offen !== 0) && (
        <p className="small muted" style={{ margin: 0 }}>
          Die Zahlung oder Erstattung ordnest du im <Link to="/bank">Bankabgleich</Link> dieser Voranmeldung zu. Ob das Finanzamt einzieht oder du überweist,
          stellst du unter <Link to="/ueberweisungen/einstellungen">Überweisungen</Link> ein. Säumniszuschläge sind keine Umsatzsteuer: Sie gehören als Beleg in
          die Betriebsausgaben.
        </p>
      )}
    </section>
  );
}

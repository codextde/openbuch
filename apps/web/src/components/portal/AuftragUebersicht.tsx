import type { PortalAuftrag } from "../../lib/kundenportal.ts";
import type { PortalFormat, PortalTexte } from "../../lib/portal-texte.ts";

/**
 * Was der Kunde bestellt und was es kostet, direkt über dem Knopf: Leistung, Gesamtpreis, Laufzeit (§ 312j Abs. 2 BGB). Die Summen
 * rechnet der Server.
 */
export function AuftragUebersicht({
  auftrag,
  preise,
  waehrung,
  t,
  format,
}: {
  auftrag: PortalAuftrag;
  preise: "netto" | "brutto";
  waehrung: string;
  t: PortalTexte;
  format: PortalFormat;
}) {
  const { geld } = format;
  const mitSteuer = auftrag.steuer !== 0;
  const nurLaufend = auftrag.laufend !== null && auftrag.gesamt === 0;
  return (
    <div className="auftrag" aria-live="polite">
      <ul className="auftrag-positionen">
        {auftrag.positionen.map((p) => (
          <li key={p.nummer}>
            <span className="wahl-text">
              {p.text}
              <span className="small muted wahl-detail">{p.menge}</span>
            </span>
            {p.betrag !== null && <span className="amount">{geld(p.betrag, waehrung)}</span>}
          </li>
        ))}
      </ul>
      {mitSteuer && preise === "netto" && <p className="small muted">{t.preiseNetto}</p>}
      <dl className="auftrag-summen">
        {auftrag.rabatt !== 0 && (
          <>
            <dt>{t.rabatt}</dt>
            <dd className="amount">{geld(-auftrag.rabatt, waehrung)}</dd>
          </>
        )}
        {mitSteuer && (
          <>
            <dt>{t.netto}</dt>
            <dd className="amount">{geld(auftrag.netto, waehrung)}</dd>
            <dt>{t.steuer}</dt>
            <dd className="amount">{geld(auftrag.steuer, waehrung)}</dd>
          </>
        )}
        {!nurLaufend && (
          <>
            <dt className="auftrag-gesamt">{t.gesamt}</dt>
            <dd className="amount auftrag-gesamt">{geld(auftrag.gesamt, waehrung)}</dd>
          </>
        )}
        {auftrag.laufend && (
          <>
            <dt className="auftrag-gesamt">
              {auftrag.laufend.titel}
              {auftrag.laufend.bedingungen && <span className="small muted wahl-detail">{auftrag.laufend.bedingungen}</span>}
            </dt>
            <dd className="amount auftrag-gesamt">{geld(auftrag.laufend.gesamt, waehrung)}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

import { formatEuro } from "@haben/core";
import { groupedIban } from "../../lib/format.ts";
import type { AuftragPosten } from "../../server/modules/zahlungen/index.ts";

/** Wohin das Geld geht, Überweisung für Überweisung; bei vielen rollt die Liste, die Summe steht darüber */
export function Postenliste({ posten }: { posten: readonly AuftragPosten[] }) {
  return (
    <div
      className="zahlung-posten"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: Der Bereich rollt und nimmt dafür den Fokus an (WCAG 2.1.1)
      tabIndex={0}
      role="region"
      aria-label="Empfänger"
    >
      {posten.map((p) => (
        <div key={p.endToEndId || p.iban} className="zahlung-posten-zeile">
          <strong>{p.empfaenger}</strong>
          <span className="num">{formatEuro(p.betrag)}</span>
          <span className="small mono">{groupedIban(p.iban)}</span>
          {p.zweck && <span className="small muted">{p.zweck}</span>}
          {p.vorbereitetVon && <span className="small muted">Vorbereitet von {p.vorbereitetVon}</span>}
          {[...(p.anders ? [p.anders] : []), ...p.hinweise].map((hinweis) => (
            <span key={hinweis} className="small zahlung-posten-hinweis" role="note">
              {hinweis}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

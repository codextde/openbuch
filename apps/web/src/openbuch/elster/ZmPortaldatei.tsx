import { periodKey, periodLabel, type VatPeriod } from "@haben/core";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { MEIN_ELSTER } from "./KapgPortalliste.tsx";

/** Ohne eigene Hersteller-ID: die Meldezeilen als Datei für den Import in Mein ELSTER oder im BZStOnline-Portal */
export function ZmPortaldatei({ period }: { period: VatPeriod }) {
  return (
    <section className="card stack" aria-labelledby="zm-portal-heading" style={{ gap: 8 }}>
      <h2 id="zm-portal-heading" style={{ margin: 0 }}>
        In Mein ELSTER melden
      </h2>
      <ol className="stack" style={{ margin: 0, paddingInlineStart: "1.2em", gap: 4 }}>
        <li>
          In <NewTabLink href={MEIN_ELSTER}>Mein ELSTER</NewTabLink> das Formular „Zusammenfassende Meldung“ für {periodLabel(period)} öffnen.
        </li>
        <li>Die Datei importieren oder die Zeilen links übertragen.</li>
        <li>Prüfen, absenden und hier vermerken.</li>
      </ol>
      <div className="actions">
        <a className="btn btn-primary" href={`/api/zm/${periodKey(period)}`} download>
          Datei für den Import
        </a>
      </div>
    </section>
  );
}

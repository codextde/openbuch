import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { SonderbetriebMitBilanz } from "../../../openbuch/gesellschafter/SonderbetriebMitBilanz.tsx";

/**
 * Was in den Sonderbetrieb gehört (#2541): Eine Sondervergütung ist in der GbR Betriebsausgabe und
 * kommt hier zusätzlich zum Gesellschafter. Als Entnahme oder Gewinnvorab gebucht, mindert sie den Gewinn nicht; dann
 * zählte sie hier doppelt. Vorabgewinne stehen in der Gewinnverteilung (openbuch); beim Anteil am
 * Gewerbesteuer-Messbetrag zählen sie nicht (§ 35 Abs. 2 Satz 2 EStG).
 */
export function SonderbetriebHinweis({ bilanz = false }: { bilanz?: boolean }) {
  if (bilanz) return <SonderbetriebMitBilanz />;
  return (
    <div className="small muted stack" style={{ gap: 4 }}>
      <p style={{ margin: 0 }}>
        <strong>Sondervergütung:</strong> was die Gesellschaft einem Gesellschafter für seine Arbeit, ein Darlehen oder ein überlassenes Wirtschaftsgut zahlt,
        etwa Miete für sein Büro. In der Anlage EÜR der Gesellschaft bleibt das Betriebsausgabe; hier erfasst du es zusätzlich, damit es in der Feststellung bei
        ihm zählt. Ist die Zahlung als Entnahme oder Gewinnvorab gebucht, erfasse sie hier nicht, sonst zählt sie doppelt.
      </p>
      <p style={{ margin: 0 }}>
        <strong>Sonderbetriebseinnahmen und -ausgaben</strong> hat der Gesellschafter selbst für die Gesellschaft, etwa für sein eigenes Auto. Sie stehen nicht
        in der Anlage EÜR der Gesellschaft.
      </p>
      <p style={{ margin: 0 }}>
        <strong>Vorabgewinn:</strong> Eine als Entnahme ausgezahlte Tätigkeitsvergütung kann Vorabgewinn sein. Trag ihn dann unter Gesellschafter,
        Gewinnverteilung als festen Betrag ein. Beim Anteil am Gewerbesteuer-Messbetrag sind sie nicht zu berücksichtigen (
        <NewTabLink href="https://www.gesetze-im-internet.de/estg/__35.html">§ 35 Abs. 2 Satz 2 EStG</NewTabLink>
        ).
      </p>
    </div>
  );
}

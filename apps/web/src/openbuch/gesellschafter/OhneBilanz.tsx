import { type Rechtsform, RECHTSFORMEN } from "@haben/core";
import { Link } from "@tanstack/react-router";

/** Statt Kapitalkonten und Verteilung: warum es sie im gewählten Jahr nicht gibt und wo die Zahlen stehen */
export function OhneBilanz({ rechtsform, gesellschaft, year, was }: { rechtsform: Rechtsform; gesellschaft: boolean; year: number; was: string }) {
  if (!gesellschaft)
    return (
      <section className="card stack">
        <h2>Nur für Personengesellschaften</h2>
        <p>
          {was} je Gesellschafter gibt es in GbR, PartG, OHG, KG und GmbH & Co. KG. Eingestellt ist: {RECHTSFORMEN[rechtsform]}.{" "}
          <Link to="/einstellungen" search={{ bereich: "firma" }}>
            Firmendaten öffnen
          </Link>
        </p>
      </section>
    );
  return (
    <section className="card stack">
      <h2>{year} gilt die EÜR</h2>
      <p>
        Mit der EÜR rechnet OpenBuch den Kapitalstand und die Anteile je Gesellschafter aus Gewinn, Einlagen und Entnahmen, ohne eigene Buchungen. Sie stehen in
        der{" "}
        <Link to="/jahreserklaerung/$jahr" params={{ jahr: String(year) }} hash="feststellung">
          Feststellung {year}
        </Link>
        .
      </p>
      <p>
        Mit einer Bilanz werden daraus gebuchte Kapitalkonten. <Link to="/einstellungen/gewinnermittlung">Bilanzbeginn vorbereiten</Link>
      </p>
    </section>
  );
}

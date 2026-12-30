import { Link } from "@tanstack/react-router";
import { useIstInhaber } from "../rechte/use-recht.tsx";

/** Wohin mit der Feststellung: Mein ELSTER oder die Übergabe an die Steuerberatung */
export function FeststellungHinweis({ year, bilanz }: { year: number; bilanz: boolean }) {
  const inhaber = useIstInhaber();
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {bilanz ? (
        "Übertrage den Gewinn der Gesellschaft und die Anteile in die Feststellungserklärung (ESt 1 B) in Mein ELSTER."
      ) : (
        <>
          Übertrage den Gewinn der Gesellschaft und die Anteile in die Feststellungserklärung (ESt 1 B) in Mein ELSTER. Die <a href="#euer">Anlage EÜR</a>{" "}
          reichst du dort für die Gesellschaft ein.
        </>
      )}
      {inhaber && (
        <>
          {" "}
          Alle Angaben je Gesellschafter in einer Datei für die Steuerberatung:{" "}
          <Link to="/gesellschafter/steuern" search={{ jahr: year }}>
            Übergabe {year}
          </Link>
        </>
      )}
    </p>
  );
}

import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { zurZahlung } from "./BelegBezahlen.tsx";
import type { belegZahlstand } from "../../server/modules/zahlungen/index.ts";

/** Was von einem Beleg bezahlt, unterwegs und noch zu überweisen ist, sobald es Überweisungen dazu gibt */
export function BelegZahlstand({ documentId, stand }: { documentId: string; stand: Awaited<ReturnType<typeof belegZahlstand>> }) {
  if (!stand) return null;
  const teile = [
    `Rechnungsbetrag ${formatEuro(stand.gesamt)}`,
    `bezahlt ${formatEuro(stand.bezahlt)}`,
    `unterwegs ${formatEuro(stand.unterwegs)}`,
    ...(stand.skonto > 0 ? [`Skonto ${formatEuro(stand.skonto)}`] : []),
    `Rest ${formatEuro(stand.rest)}`,
  ];
  return (
    <p className="small muted" style={{ margin: 0 }} role="status" aria-label="Stand der Überweisungen">
      {teile.join(" · ")}
      {stand.nichtAusgefuehrt > 0 && ` · ${stand.nichtAusgefuehrt} nicht ausgeführt`}
      {stand.rest > 0 && (
        <>
          {" "}
          <Link {...zurZahlung(documentId)}>Rest überweisen</Link>
        </>
      )}
      {stand.zuViel > 0 && (
        <strong className="beleg-zuviel">
          {" "}
          {formatEuro(stand.zuViel)} mehr überwiesen, als der Beleg fordert. Prüfe den Betrag am Beleg oder fordere das Geld zurück.
        </strong>
      )}
    </p>
  );
}

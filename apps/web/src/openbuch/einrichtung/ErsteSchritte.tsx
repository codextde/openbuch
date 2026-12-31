import { Link, type LinkProps } from "@tanstack/react-router";
import { Icon, type IconName } from "../../components/Icon.tsx";
import type { UebersichtDaten } from "../../components/UebersichtKennzahlen.tsx";

type Schritt = Pick<LinkProps, "to"> & { icon: IconName; titel: string; satz: string };

/** Statt leerer Karten, solange die Firma noch keine Zahlen hat */
export function ErsteSchritte({
  data,
  schreiben,
}: {
  data: Pick<UebersichtDaten, "belegeOffen"> & { invoices: Pick<UebersichtDaten["invoices"], "bank"> };
  schreiben: boolean;
}) {
  const mitBeleg = data.belegeOffen > 0;
  const mitKonto = data.invoices.bank.length > 0;
  const schritte: Schritt[] = [
    ...(schreiben
      ? [{ to: "/rechnungen/neu", icon: "invoice", titel: "Erste Rechnung schreiben", satz: "Den Kunden legst du dabei gleich mit an" } as const]
      : []),
    ...(mitBeleg ? [] : [{ to: "/belege", icon: "receipt", titel: "Ersten Beleg hochladen", satz: "Als Foto, PDF oder E-Rechnung" } as const]),
    ...(mitKonto ? [] : [{ to: "/bank", icon: "bank", titel: "Bankkonto hinzufügen", satz: "Umsätze von selbst abrufen oder als Datei einlesen" } as const]),
  ];
  if (schritte.length === 0) return null;
  return (
    <section className="card" aria-labelledby="erste-schritte">
      <h2 id="erste-schritte">Erste Schritte</h2>
      <ul className="erste-schritte">
        {schritte.map(({ to, icon, titel, satz }) => (
          <li key={titel}>
            <Link to={to}>
              <Icon name={icon} />
              <span>
                <strong>{titel}</strong>
                <span className="small muted">{satz}</span>
              </span>
              <Icon name="chevron-right" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

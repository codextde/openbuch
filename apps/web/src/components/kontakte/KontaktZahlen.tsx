import { formatEuro } from "@haben/core";
import type { ReactNode } from "react";
import type { KontaktKennzahlen } from "../../server/modules/auswertungen/index.ts";

/**
 * Zahlen oben auf der Seite eines Kontakts (docs/kontakte.md › Kennzahlen): Umsatz, Offenes, Auftragsbestand und Zahlungsdauer eines
 * Kunden, Ausgaben eines Lieferanten. Erscheint, sobald es eine davon gibt.
 */
export function KontaktZahlen({ zahlen: { umsatz, offen, auftraege, dauer, ausgaben } }: { zahlen: KontaktKennzahlen }) {
  const kunde = umsatz.aktuell !== 0 || umsatz.vorjahr !== 0 || offen.betrag !== 0 || auftraege.auftraege > 0;
  const lieferant = ausgaben.aktuell !== 0 || ausgaben.vorjahr !== 0;
  if (!kunde && !lieferant) return null;
  return (
    <section className="kpi-grid" aria-label="Kennzahlen">
      {kunde && (
        <>
          <Zahl label={`Umsatz ${umsatz.jahr}`} wert={formatEuro(umsatz.aktuell)} detail={`${umsatz.jahr - 1}: ${formatEuro(umsatz.vorjahr)}, netto`} />
          <Zahl
            label="Offen"
            wert={formatEuro(offen.betrag)}
            detail={
              offen.anzahlUeberfaellig > 0 ? (
                <span className="betrag-negativ">
                  {formatEuro(offen.ueberfaellig)} überfällig ({offen.anzahlUeberfaellig})
                </span>
              ) : (
                "Nichts überfällig"
              )
            }
          />
          <Zahl
            label="Aufträge ohne Rechnung"
            wert={formatEuro(auftraege.offen)}
            detail={
              auftraege.andereWaehrung > 0
                ? `netto, dazu ${auftraege.andereWaehrung} in anderer Währung`
                : auftraege.auftraege === 0
                  ? "Kein offener Auftrag"
                  : `${auftraege.auftraege === 1 ? "1 Auftrag" : `${auftraege.auftraege} Aufträge`}, netto`
            }
          />
          <Zahl
            label="Zahlt nach"
            wert={dauer ? `${dauer.durchschnittBisZahlung} ${dauer.durchschnittBisZahlung === 1 ? "Tag" : "Tagen"}` : "–"}
            detail={dauer ? `im Schnitt aus ${dauer.anzahl === 1 ? "1 Rechnung" : `${dauer.anzahl} Rechnungen`}` : "Noch keine bezahlte Rechnung"}
          />
        </>
      )}
      {lieferant && (
        <Zahl label={`Ausgaben ${ausgaben.jahr}`} wert={formatEuro(ausgaben.aktuell)} detail={`${ausgaben.jahr - 1}: ${formatEuro(ausgaben.vorjahr)}, netto`} />
      )}
    </section>
  );
}

const Zahl = ({ label, wert, detail }: { label: string; wert: string; detail: ReactNode }) => (
  <div className="card">
    <div className="kpi-label">{label}</div>
    <div className="kpi-value">{wert}</div>
    <div className="small muted">{detail}</div>
  </div>
);

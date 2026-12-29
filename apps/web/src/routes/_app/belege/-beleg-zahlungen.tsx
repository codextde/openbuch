import { Link } from "@tanstack/react-router";
import { KeineZahlung, ZahlungZeilen } from "../../../components/Zahlungen.tsx";
import { useRecht } from "../../../openbuch/rechte/use-recht.tsx";
import { SpaetereZahlungen, ZahlungErfassen } from "./-beleg-zahlung-erfassen.tsx";
import { ZahlungsangabenZeile } from "./-beleg-zahlungsangaben.tsx";
import type { Detail } from "./-beleg-vorschau.tsx";

/**
 * Karte „Zahlungen“ am gebuchten Beleg (#2187), wie an der Rechnung: je Zuordnung eines Umsatzes bzw. Zeile im Kassenbuch
 * eine Zeile, auch bei Teilzahlungen. null lädt der Server für Entwürfe, Stornos und privat Bezahltes; dann fehlt die Karte.
 * Ist der Beleg über das Konto offen und gibt es ein Konto für Umsätze von Hand, führt „Zahlung von Hand eintragen“ dorthin (#1867)
 */
export function BelegZahlungen({
  documentId,
  payments,
  ausgeglichen,
  rolle,
  zahlungVonHand,
  data,
}: {
  documentId: string;
  payments: Detail["payments"];
  ausgeglichen: boolean;
  rolle: string;
  zahlungVonHand: boolean;
  data: Detail;
}) {
  const bucht = useRecht("buchen");
  if (!payments) return null;
  const weg = data.zahlungsweg;
  return (
    <section className="card" aria-labelledby="beleg-zahlungen-heading">
      <h2 id="beleg-zahlungen-heading">Zahlungen</h2>
      {payments.length === 0 && !weg?.spaeter.length && <KeineZahlung rolle={rolle} ausgeglichen={ausgeglichen} />}
      <ZahlungZeilen zahlungen={payments} rolle={rolle} />
      {weg && <SpaetereZahlungen spaeter={weg.spaeter} rolle={rolle} />}
      {weg && !ausgeglichen && <ZahlungsangabenZeile documentId={documentId} weg={weg} inhaber={bucht} />}
      {(zahlungVonHand || (weg?.erfassen && bucht)) && (
        <div className="actions">
          {weg?.erfassen && bucht && <ZahlungErfassen data={data} erfassen={weg.erfassen} />}
          {zahlungVonHand && (
            <Link className="btn" to="/bank" search={{ beleg: documentId }}>
              Zahlung von Hand eintragen
            </Link>
          )}
        </div>
      )}
    </section>
  );
}

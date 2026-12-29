import { bwaZeitraumText, formatEuro, type Zeitraum } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { VorgangLink, vorgangZumBeleg } from "../../components/Ledger.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { JOURNAL_SOURCE } from "../../lib/journal-herkunft.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import type { BwaGruppe, BwaVorgang } from "../../server/modules/auswertungen/index.ts";

/**
 * Wohin ein Vorgang der BWA führt: zur Rechnung oder zum Beleg (vorgangZumBeleg, wie Journal und Bankabgleich, #2270), ein
 * Anteil aus dem Anlagenverzeichnis ohne eigene Buchung zur Anlage bzw. zum gemieteten oder geleasten Fahrzeug (#3085),
 * sonst (Lohn- und Umsatzsteuerzahlungen, gebuchte AfA und Privatnutzung) zur Buchung im Kontenblatt, an ihrem Tag und dort
 * markiert (#1635). Ohne Konto oder ohne Recht auf die Seite nur die Herkunft.
 */
export function BwaVorgangLink({ v, rolle }: { v: BwaVorgang; rolle: string }) {
  if (v.anlage?.ausPlan && v.anlage.fahrzeug) {
    const text = `Fahrzeug ${v.text}`;
    if (!siehtSeite(rolle, `/anlagen/fahrzeuge/${v.anlage.id}`)) return <>{text}</>;
    return (
      <Link to="/anlagen/fahrzeuge/$id" params={{ id: v.anlage.id }}>
        {text}
      </Link>
    );
  }
  if (v.anlage?.ausPlan) {
    const text = `Anlage ${v.text}`;
    if (!siehtSeite(rolle, `/anlagen/${v.anlage.id}`)) return <>{text}</>;
    return (
      <Link to="/anlagen/$id" params={{ id: v.anlage.id }}>
        {text}
      </Link>
    );
  }
  const ziel = vorgangZumBeleg({ invoiceId: v.rechnungId, documentId: v.belegId });
  if (ziel)
    return (
      <VorgangLink vorgang={ziel} rolle={rolle}>
        {ziel.to === "/rechnungen/$id" ? "Rechnung" : "Beleg"} {v.text}
      </VorgangLink>
    );
  const herkunft = JOURNAL_SOURCE[v.sourceType as keyof typeof JOURNAL_SOURCE] ?? v.sourceType;
  if (!v.konto || !siehtSeite(rolle, `/konten/${v.konto}`)) return <>{herkunft}</>;
  return (
    <Link
      to="/konten/$konto"
      params={{ konto: v.konto }}
      // Das Jahr ergibt sich aus dem Tag (Wirtschaftsjahr, #2880)
      search={{ von: v.buchungsdatum, bis: v.buchungsdatum }}
      hash={`buchung-${v.buchungId}`}
    >
      {`${herkunft} · Konto\u00a0${v.konto}`}
    </Link>
  );
}

/** Die Monate einer Anlage im Drilldown (#1635), „Feb–Dez 2025“: am Handy umbrechen nur vor dem Jahr, nicht am Strich */
const monateText = (monate: Zeitraum) => bwaZeitraumText(monate, true).replace("–", "–\u2060");

/** Die Vorgänge einer geöffneten Zeile, je Zeile der EÜR eine Tabelle; auch für die EÜR mit Vorjahr */
export function ZeileDetails({
  titel,
  jahr,
  gruppen,
  rolle,
  children,
}: {
  titel: string;
  jahr: number;
  gruppen: BwaGruppe[];
  rolle: string;
  children?: ReactNode;
}) {
  return (
    <section className="card bwa-details" id="details" aria-labelledby="details-titel">
      <h2 id="details-titel">{titel}</h2>
      {children}
      {gruppen.length === 0 && <p className="muted">Keine Beträge im Zeitraum.</p>}
      {gruppen.map((g) => (
        <ScrollTable key={g.euerZeile} className="report-table">
          <caption>
            {g.konto && (
              <>
                <Link to="/konten/$konto" params={{ konto: g.konto }} search={{ jahr }} title="Kontenblatt, nach Buchungsdatum">
                  {g.konto}
                </Link>{" "}
                ·{" "}
              </>
            )}
            {g.label}: <span className="amount">{formatEuro(g.betrag)}</span>
          </caption>
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Vorgang</th>
              <th scope="col" className="num">
                Betrag
              </th>
            </tr>
          </thead>
          <tbody>
            {g.vorgaenge.map((v, i) => (
              <tr key={`${v.sourceId}-${i}`}>
                <td>{v.monate ? monateText(v.monate) : formatDate(v.datum)}</td>
                <td>
                  <BwaVorgangLink v={v} rolle={rolle} />
                </td>
                <td className="num">{formatEuro(v.betrag)}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      ))}
    </section>
  );
}

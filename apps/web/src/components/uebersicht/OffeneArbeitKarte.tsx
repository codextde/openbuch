import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { formatDate } from "../../lib/format.ts";
import type { OffeneArbeit } from "../../server/modules/auswertungen/index.ts";

const anzahl = (n: number, einzahl: string, mehrzahl: string) => `${n} ${n === 1 ? einzahl : mehrzahl}`;

function Zeile({ link, auskunft, betrag, aktion }: { link: ReactNode; auskunft: string; betrag?: number; aktion?: ReactNode }) {
  return (
    <div className="history-row">
      <div className="karten-zeile">
        {link}
        <span className="small muted">{auskunft}</span>
      </div>
      <div className="karten-betrag">
        {betrag !== undefined && <span className="amount">{formatEuro(betrag)}</span>}
        {aktion}
      </div>
    </div>
  );
}

/** Ohne den Bereich Angebote zählen sie nicht */
const imBlick = (arbeit: OffeneArbeit, angebote: boolean): OffeneArbeit =>
  angebote ? arbeit : { ...arbeit, angebotsentwuerfe: 0, angebote: { anzahl: 0, summe: 0 } };

export function nichtsOffen(arbeit: OffeneArbeit, angebote: boolean): boolean {
  const a = imBlick(arbeit, angebote);
  return a.rechnungsentwuerfe + a.angebotsentwuerfe + a.ueberfaellig.anzahl + a.faellig.anzahl + a.zuZahlen.anzahl + a.angebote.anzahl === 0;
}

/** Angebote, Entwürfe, fällige Rechnungen und eigene Schulden auf einen Blick; „Zu erledigen“ nennt daraus, was drängt */
export function OffeneArbeitKarte({ arbeit, angebote, mahnwesen }: { arbeit: OffeneArbeit; angebote: boolean; mahnwesen: boolean }) {
  const { ueberfaellig, faellig, zuZahlen, rechnungsentwuerfe, angebotsentwuerfe, angebote: offeneAngebote } = imBlick(arbeit, angebote);
  return (
    <section className="card" aria-labelledby="arbeit-heading">
      <h2 id="arbeit-heading">Offene Arbeit</h2>
      <div>
        {ueberfaellig.anzahl > 0 && (
          <Zeile
            link={
              <Link to="/auswertungen/offene-posten" search={{ faelligkeit: "ueberfaellig" }}>
                {anzahl(ueberfaellig.anzahl, "Rechnung", "Rechnungen")} überfällig
              </Link>
            }
            auskunft={`Die älteste seit ${formatDate(ueberfaellig.seit!)}`}
            betrag={ueberfaellig.summe}
            aktion={
              mahnwesen && (
                <Link to="/rechnungen/mahnwesen" className="btn btn-sm">
                  Mahnen
                </Link>
              )
            }
          />
        )}
        {faellig.anzahl > 0 && (
          <Zeile
            link={
              <Link to="/auswertungen/offene-posten" search={{ faelligkeit: "offen", sort: "faellig" }}>
                {anzahl(faellig.anzahl, "Rechnung", "Rechnungen")} bald fällig
              </Link>
            }
            auskunft="In den nächsten sieben Tagen"
            betrag={faellig.summe}
          />
        )}
        {zuZahlen.anzahl > 0 && (
          <Zeile
            link={
              <Link to="/auswertungen/offene-posten" search={{ art: "lieferanten", sort: "faellig" }}>
                {anzahl(zuZahlen.anzahl, "Beleg", "Belege")} zu bezahlen
              </Link>
            }
            auskunft={`Zuerst fällig am ${formatDate(zuZahlen.naechste!)}`}
            betrag={zuZahlen.summe}
          />
        )}
        {offeneAngebote.anzahl > 0 && (
          <Zeile
            link={<Link to="/angebote">{anzahl(offeneAngebote.anzahl, "offenes Angebot", "offene Angebote")}</Link>}
            auskunft="Ohne Antwort des Kunden, brutto"
            betrag={offeneAngebote.summe}
          />
        )}
        {rechnungsentwuerfe > 0 && (
          <Zeile
            link={
              <Link to="/rechnungen" search={{ status: "entwurf" }}>
                {anzahl(rechnungsentwuerfe, "Rechnungsentwurf", "Rechnungsentwürfe")}
              </Link>
            }
            auskunft="Noch nicht festgeschrieben"
          />
        )}
        {angebotsentwuerfe > 0 && (
          <Zeile link={<Link to="/angebote">{anzahl(angebotsentwuerfe, "Angebotsentwurf", "Angebotsentwürfe")}</Link>} auskunft="Noch nicht festgeschrieben" />
        )}
      </div>
    </section>
  );
}

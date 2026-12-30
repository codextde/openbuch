import { formatEuro } from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import { ROLLEN_LABEL } from "../../lib/rollen.ts";
import type { FirmaImUeberblick, FirmenZahlen } from "../../server/modules/firmen/index.ts";
import { FirmenKachel } from "./FirmenRahmen.tsx";

const anzahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/** Ein Betrag ist überfällig: in der Farbe für Gefahr nur, was selbst zu zahlen ist */
function Betrag({ label, cent, eigene, href }: { label: string; cent: number | null; eigene?: true; href: string }) {
  if (cent === null) return null;
  return (
    <>
      <dt>{label}</dt>
      <dd>
        <a href={href} className={eigene && cent > 0 ? "amount betrag-negativ" : "amount"}>
          {formatEuro(cent)}
        </a>
      </dd>
    </>
  );
}

function Aufgaben({ zahlen, url }: { zahlen: FirmenZahlen; url: string }) {
  const { belegeNeu, umsaetzeOffen, fristen } = zahlen;
  if (belegeNeu === null && umsaetzeOffen === null && fristen === null) return null;
  const nichts = !belegeNeu && !umsaetzeOffen && !fristen?.length;
  return (
    <section>
      <h3>Aufgaben und Fristen</h3>
      {nichts && <p className="small muted">Nichts offen.</p>}
      <ul className="firmen-liste">
        {!!belegeNeu && (
          <li>
            <a href={`${url}/belege`}>{anzahl(belegeNeu, "neuer Beleg", "neue Belege")}</a>
          </li>
        )}
        {!!umsaetzeOffen && (
          <li>
            <a href={`${url}/bank`}>{anzahl(umsaetzeOffen, "Bankumsatz", "Bankumsätze")} ohne Zuordnung</a>
          </li>
        )}
        {fristen?.map((frist) => (
          <li key={`${frist.datum} ${frist.titel}`}>
            <a href={url + frist.pfad}>{frist.titel}</a>{" "}
            <span className={frist.ueberfaellig ? "small betrag-negativ" : "small muted"}>
              {frist.ueberfaellig ? "überfällig seit" : "bis"} {formatDate(frist.datum)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Zahlen({ zahlen, url }: { zahlen: FirmenZahlen; url: string }) {
  const { forderungenUeberfaellig, verbindlichkeitenUeberfaellig, konten } = zahlen;
  return (
    <>
      {(forderungenUeberfaellig !== null || verbindlichkeitenUeberfaellig !== null) && (
        <section>
          <h3>Überfällig</h3>
          <dl className="facts">
            <Betrag label="Offene Rechnungen an Kunden" cent={forderungenUeberfaellig} href={`${url}/rechnungen`} />
            <Betrag label="Offene Eingangsrechnungen" cent={verbindlichkeitenUeberfaellig} eigene href={`${url}/belege`} />
          </dl>
        </section>
      )}
      <Aufgaben zahlen={zahlen} url={url} />
      {konten && konten.length > 0 && (
        <section>
          <h3>Kontostände</h3>
          <dl className="facts">
            {konten.map((konto) => (
              <div key={konto.id} className="firmen-konto">
                <dt>
                  {konto.name}
                  {konto.stand !== null && konto.datum && <span className="small muted"> vom {formatDate(konto.datum)}</span>}
                </dt>
                <dd className={konto.stand !== null && konto.stand < 0 ? "amount betrag-negativ" : "amount"}>
                  {konto.stand === null ? "nicht bekannt" : formatEuro(konto.stand)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

export function FirmaKarte({ firma }: { firma: FirmaImUeberblick }) {
  const ohneZahlen = firma.zahlen && Object.values(firma.zahlen).every((wert) => wert === null);
  return (
    <article className="card firmen-karte" aria-labelledby={`firma-${firma.nr}`}>
      <div className="firmen-karte-kopf">
        <FirmenKachel name={firma.name} farbe={firma.farbe} />
        <div>
          <h2 id={`firma-${firma.nr}`}>{firma.name}</h2>
          <div className="small muted">{firma.rolle ? ROLLEN_LABEL[firma.rolle] : "Nicht erreichbar"}</div>
        </div>
      </div>
      {firma.zahlen === null && (
        <div role="note" className="banner">
          {firma.rolle
            ? "Die Zahlen dieser Firma ließen sich gerade nicht lesen. Der Grund steht im Log von OpenBuch."
            : "Die Datenbank dieser Firma antwortet gerade nicht. Die anderen Firmen laufen weiter, der Grund steht im Log von OpenBuch."}
        </div>
      )}
      {firma.zahlen && !ohneZahlen && <Zahlen zahlen={firma.zahlen} url={firma.url} />}
      <div className="actions">
        <a href={`${firma.url}/`} className="btn btn-primary" aria-label={`${firma.name} öffnen`}>
          Öffnen
        </a>
      </div>
    </article>
  );
}

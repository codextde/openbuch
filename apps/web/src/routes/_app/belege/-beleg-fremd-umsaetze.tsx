import { formatEuro, formatExchangeRate } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { VorgangLink } from "../../../components/Ledger.tsx";
import { formatDate } from "../../../lib/format.ts";
import { abbuchungenZumFremdbelegFn } from "../../../server/functions/bank-beleg-dazu.ts";
import { useSiehtUmsaetze } from "./-beleg-umsaetze.tsx";
import { type UmsatzAmBeleg, umsatzText } from "./-beleg-umsatz.ts";
import type { DocumentFormState } from "./-beleg-zustand.ts";

/*
 * Abbuchung zu einem Beleg in Fremdwährung: Der Betrag in Euro passt nur ungefähr zum Kurs des Monats. „Buchen und zuordnen“
 * bucht den Unterschied als Kursdifferenz. Den Kurs der Bank übernimmt nur, wem das Finanzamt den Tageskurs gestattet hat.
 */

type Stand = Awaited<ReturnType<typeof abbuchungenZumFremdbelegFn>>;
type Eingaben = Parameters<typeof abbuchungenZumFremdbelegFn>[0]["data"];

function eingabenVon(f: DocumentFormState): Eingaben | null {
  if (f.locked || f.readOnly || f.running || !f.foreign || f.payment !== "bank") return null;
  if (!f.belegBetrag || f.belegBetrag < 0 || !f.documentDate || !/^[A-Z]{3}$/.test(f.currencyCode)) return null;
  return { currency: f.currencyCode, original: f.belegBetrag, documentDate: f.documentDate, exchangeRate: f.rate };
}

export function FremdUmsaetze({ f, onZuordnen }: { f: DocumentFormState; onZuordnen?: ((umsatz: UmsatzAmBeleg) => void) | undefined }) {
  const stand = useAbbuchungen(useSiehtUmsaetze() ? eingabenVon(f) : null);
  const uebernehmen = (kurs: string, tag: string) => {
    f.touch(f.setExchangeRate)(formatExchangeRate(kurs));
    f.touch(f.setExchangeRateDate)(tag);
  };
  return (
    <div className="beleg-umsaetze" aria-live="polite">
      {stand && stand.treffer.length > 0 && (
        <>
          <p className="beleg-umsaetze-titel">{stand.treffer.length === 1 ? "Passende Abbuchung" : "Passende Abbuchungen"}</p>
          <ul>
            {stand.treffer.map(({ umsatz, bankkurs }) => (
              <li key={umsatz.id}>
                <VorgangLink vorgang={{ to: "/bank", umsatz: umsatz.id }} rolle="inhaber">
                  {formatDate(umsatz.bookingDate)}
                  {umsatz.counterpartyName && `, ${umsatz.counterpartyName}`}
                </VorgangLink>{" "}
                <span className="beleg-umsaetze-betrag">{formatEuro(umsatz.amount)}</span>
                <span className="field-hint">
                  {umsatz.konto} · Kurs der Bank {formatExchangeRate(bankkurs.slice(0, bankkurs.indexOf(".") + 5))}
                </span>
                {stand.tageskurs && f.rate !== bankkurs && (
                  <button type="button" className="btn btn-sm" onClick={() => uebernehmen(bankkurs, umsatz.bookingDate)}>
                    Kurs übernehmen
                  </button>
                )}
                {onZuordnen && (
                  <button type="button" className="btn btn-sm" aria-label={`Buchen und zuordnen: ${umsatzText(umsatz)}`} onClick={() => onZuordnen(umsatz)}>
                    Buchen und zuordnen
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="field-hint">
            {stand.tageskurs
              ? "Mit dem Kurs der Bank als Tageskurs entsteht keine Kursdifferenz."
              : "Umgerechnet wird mit dem Kurs des Monats, der Unterschied zur Abbuchung ist eine Kursdifferenz."}
          </p>
        </>
      )}
    </div>
  );
}

/** Fragt kurz nach der letzten Eingabe; ein Fehler blendet den Hinweis nur aus */
function useAbbuchungen(eingaben: Eingaben | null): Stand | null {
  const laden = useServerFn(abbuchungenZumFremdbelegFn);
  const [stand, setStand] = useState<{ zu: string; ergebnis: Stand } | null>(null);
  const schluessel = eingaben && JSON.stringify(eingaben);
  useEffect(() => {
    if (!schluessel) return;
    const vorbei = new AbortController();
    const uhr = setTimeout(() => {
      laden({ data: JSON.parse(schluessel) as Eingaben }).then(
        (ergebnis) => vorbei.signal.aborted || setStand({ zu: schluessel, ergebnis }),
        () => vorbei.signal.aborted || setStand(null),
      );
    }, 300);
    return () => {
      clearTimeout(uhr);
      vorbei.abort();
    };
  }, [laden, schluessel]);
  return stand && stand.zu === schluessel ? stand.ergebnis : null;
}

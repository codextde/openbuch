import { type Anzahlungszeile, formatEuro, GELEISTETE_ANZAHLUNG, offeneAnzahlungen } from "@haben/core";
import { formatDate } from "../../lib/format.ts";
import { betragText, neuePosition, type PositionState } from "../../routes/_app/belege/-beleg-positionen.ts";
import type { Detail } from "../../routes/_app/belege/-beleg-vorschau.tsx";
import type { DocumentFormState } from "../../routes/_app/belege/-beleg-zustand.ts";

/** Was nach den Abzügen, die schon im Formular stehen, noch offen ist */
export function abziehbar(anzahlungen: readonly Anzahlungszeile[], positionen: readonly Pick<PositionState, "category" | "taxRate" | "net">[]) {
  const eigene = positionen.filter((p) => p.category === GELEISTETE_ANZAHLUNG);
  // Selbst eine Anzahlungsrechnung: Da gibt es nichts abzuziehen
  if (eigene.some((p) => (p.net ?? 0) > 0)) return [];
  const abzuege = eigene.map((p) => ({ documentId: "", datum: "", text: "", taxRate: p.taxRate, net: p.net ?? 0 }));
  return offeneAnzahlungen([...anzahlungen, ...abzuege]);
}

/** Offene Anzahlungen beim Lieferanten des Belegs, die seine Schlussrechnung als Position mit Minus abzieht */
export function AnzahlungAbziehen({ f, data }: { f: DocumentFormState; data: Detail }) {
  const offen = abziehbar(data.anzahlungen, f.positionen);
  if (offen.length === 0) return null;
  const abziehen = (a: Anzahlungszeile) => {
    const neu: PositionState = {
      ...neuePosition([], a.taxRate as PositionState["taxRate"]),
      ...{ category: GELEISTETE_ANZAHLUNG, description: `Anzahlung ${a.text}`, net: -a.net },
      betrag: betragText(-a.net, a.taxRate as PositionState["taxRate"], f.basis),
    };
    f.setPositionen((vorher) => [...vorher, neu]);
    f.setDirty(true);
  };
  return (
    <section className="banner banner-info anzahlung-abziehen" aria-label="Offene Anzahlungen">
      <p>Bei diesem Lieferanten ist eine Anzahlung offen. Ist das die Schlussrechnung, trag oben die ganze Leistung ein und zieh die Anzahlung ab.</p>
      <ul>
        {offen.map((a) => (
          <li key={`${a.documentId}-${a.taxRate}`}>
            <span>
              {a.text} vom {formatDate(a.datum)}: {formatEuro(a.net)} netto zu {`${a.taxRate / 100}\u00a0%`}
            </span>
            <button type="button" className="btn btn-sm" onClick={() => abziehen(a)} aria-label={`Anzahlung ${a.text} abziehen`}>
              Abziehen
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

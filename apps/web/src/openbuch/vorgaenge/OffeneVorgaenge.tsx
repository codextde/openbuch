import { formatCurrency, formatDuration } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useEffect, useId, useState } from "react";
import type { InvoiceEditorModel } from "../../components/use-invoice-editor.ts";
import { formatDate } from "../../lib/format.ts";
import { billDeliveryNotes } from "../../server/functions/delivery-notes.ts";
import { billEntries } from "../../server/functions/leistungen.ts";
import { getOffeneVorgaenge } from "../../server/functions/openbuch-vorgaenge.ts";
import { invoiceFromConfirmation } from "../../server/functions/order-confirmations.ts";
import { invoiceFromQuote } from "../../server/functions/quotes.ts";
import { aufzaehlung, zeigtVorgaenge } from "./vorgaenge.ts";

type Vorgaenge = NonNullable<Awaited<ReturnType<typeof getOffeneVorgaenge>>>;

/**
 * Nach der Wahl des Kunden in einer neuen, noch leeren Rechnung: was sich an ihn berechnen lässt. „Übernehmen“ legt den Entwurf auf
 * demselben Weg an wie der Knopf am Angebot, an der Auftragsbestätigung, am Lieferschein und an den Leistungen.
 */
export function OffeneVorgaenge({ editor }: { editor: InvoiceEditorModel }) {
  const { contactId } = editor;
  const laden = useServerFn(getOffeneVorgaenge);
  const [stand, setStand] = useState<{ contactId: string; vorgaenge: Vorgaenge } | null>(null);
  const zeigen = zeigtVorgaenge(editor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: neu nur mit dem Kunden; ohne Antwort fehlt nur der Hinweis
  useEffect(() => {
    if (!zeigen) return;
    const abbruch = new AbortController();
    laden({ data: contactId }).then(
      (vorgaenge) => abbruch.signal.aborted || setStand(vorgaenge && { contactId, vorgaenge }),
      () => {},
    );
    return () => abbruch.abort();
  }, [contactId, zeigen]);
  return zeigen && stand?.contactId === contactId ? <Liste editor={editor} vorgaenge={stand.vorgaenge} /> : null;
}

function Liste({ editor, vorgaenge }: { editor: InvoiceEditorModel; vorgaenge: Vorgaenge }) {
  const titel = useId();
  const navigate = useNavigate();
  const ausAngebot = useServerFn(invoiceFromQuote);
  const ausBestaetigung = useServerFn(invoiceFromConfirmation);
  const ausLieferscheinen = useServerFn(billDeliveryNotes);
  const ausLeistungen = useServerFn(billEntries);
  const { angebote, bestaetigungen, lieferscheine, leistungen } = vorgaenge;
  if (angebote.length + bestaetigungen.length + lieferscheine.length + leistungen.ids.length === 0) return null;
  const uebernehmen = (name: string, anlegen: () => Promise<{ id: string }>) => (
    <button
      type="button"
      className="btn btn-sm"
      aria-label={`${name} übernehmen`}
      onClick={() =>
        void editor.run(async () => {
          const { id } = await anlegen();
          // Hier steht noch nichts als der Kunde; ohne Rückfrage zum neuen Entwurf
          await navigate({ to: "/rechnungen/$id", params: { id }, ignoreBlocker: true });
        })
      }
    >
      Übernehmen
    </button>
  );
  return (
    <section className="card vorgaenge" aria-labelledby={titel}>
      <h2 id={titel}>Noch nicht berechnet</h2>
      <ul>
        {angebote.map(({ id, number, issueDate, gross, currency, ohneWahl }) => (
          <Zeile
            key={id}
            name={`Angebot ${number}`}
            zusatz={`vom ${formatDate(issueDate)} über ${formatCurrency(gross, currency)}`}
            aktion={
              ohneWahl ? (
                uebernehmen(`Angebot ${number}`, () => ausAngebot({ data: { id } }))
              ) : (
                // Optionale Positionen, Zahlungsplan oder laufende Positionen wählt man auf der Seite des Angebots
                <Link to="/angebote/$id" params={{ id }} className="btn btn-sm">
                  Öffnen
                </Link>
              )
            }
          />
        ))}
        {bestaetigungen.map(({ id, number, issueDate, teilweise }) => (
          <Zeile
            key={id}
            name={`Auftragsbestätigung ${number}`}
            zusatz={`vom ${formatDate(issueDate)}${teilweise ? ", der noch nicht berechnete Teil" : ""}`}
            aktion={uebernehmen(`Auftragsbestätigung ${number}`, () => ausBestaetigung({ data: { id, scope: "offen" } }))}
          />
        ))}
        {lieferscheine.length > 0 && (
          <Zeile
            name={lieferscheine.length === 1 ? `Lieferschein ${lieferscheine[0]!.number}` : `${lieferscheine.length} Lieferscheine`}
            zusatz={lieferscheine.length === 1 ? "" : aufzaehlung(lieferscheine.map((l) => l.number))}
            aktion={uebernehmen("Lieferscheine", () => ausLieferscheinen({ data: lieferscheine.map((l) => l.id) }))}
          />
        )}
        {leistungen.ids.length > 0 && (
          <Zeile
            name={leistungen.ids.length === 1 ? "1 Zeiteintrag" : `${leistungen.ids.length} Zeiteinträge`}
            zusatz={`${formatDuration(leistungen.minuten)} Stunden`}
            aktion={uebernehmen("Zeiteinträge", async () => ({
              id: (await ausLeistungen({ data: { contactId: editor.contactId, entryIds: leistungen.ids } })).invoiceId,
            }))}
          />
        )}
      </ul>
    </section>
  );
}

function Zeile({ name, zusatz, aktion }: { name: string; zusatz: string; aktion: ReactNode }) {
  return (
    <li>
      <span>
        <strong>{name}</strong> {zusatz && <span className="muted">{zusatz}</span>}
      </span>
      {aktion}
    </li>
  );
}

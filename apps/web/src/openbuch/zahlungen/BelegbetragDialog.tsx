import { amountError, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheVorbereiteteFn, speichereBelegzahlungFn } from "../../server/functions/zahlungen.ts";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { zeilenName } from "./art.ts";
import { Zweckfeld } from "./UeberweisungDialog.tsx";

/** Einen Teil eines Belegs überweisen oder Termin und Verwendungszweck selbst bestimmen */
export function BelegbetragDialog({ zeile, onClose, onDone }: { zeile: Zahlungszeile; onClose: () => void; onDone: (meldung: string) => Promise<unknown> }) {
  const beleg = zeile.beleg!;
  const speichern = useServerFn(speichereBelegzahlungFn);
  const verwerfen = useServerFn(loescheVorbereiteteFn);
  const { busy, notice, run } = useAction();
  const [betrag, setBetrag] = useState(formatDecimal(zeile.betrag));
  const [faellig, setFaellig] = useState(zeile.faellig ?? "");
  const [zweck, setZweck] = useState(zeile.zweck);
  const [notiz, setNotiz] = useState(zeile.notiz);
  const cent = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    betrag: cent === null || cent <= 0 ? amountError("einen Betrag über 0") : cent > beleg.offen ? `Offen sind nur ${formatEuro(beleg.offen)}.` : null,
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: { documentId: beleg.documentId, betrag: cent!, faellig: faellig || null, zweck, notiz } });
      await onDone("Angaben zur Überweisung gespeichert.");
    });
  }

  const stand = [
    { label: "Rechnungsbetrag", wert: beleg.gesamt },
    { label: "Bezahlt", wert: beleg.bezahlt },
    { label: "Unterwegs", wert: beleg.unterwegs },
    { label: "Rest", wert: beleg.offen - beleg.unterwegs },
  ];
  const titel = `Überweisung an ${zeile.titel}`;
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <dl className="zahlung-stand" aria-label={`Stand von ${zeilenName(zeile)}`}>
          {stand.map(({ label, wert }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{formatEuro(wert)}</dd>
            </div>
          ))}
        </dl>
        <div className="form-row cols-2">
          <Field label="Zu überweisen in €" error={error("betrag")}>
            {(control) => (
              <input {...control} required inputMode="decimal" className="num" autoComplete="off" value={betrag} onChange={(e) => setBetrag(e.target.value)} />
            )}
          </Field>
          <Field label="Termin (optional)">{(control) => <DatumFeld {...control} value={faellig} onChange={setFaellig} />}</Field>
        </div>
        <Zweckfeld wert={zweck} onChange={setZweck} hint="Leer steht dort die Rechnungsnummer" />
        <Field label="Notiz (optional)" hint="Nur für dich, steht nicht auf der Überweisung">
          {(control) => <input {...control} maxLength={500} autoComplete="off" value={notiz} onChange={(e) => setNotiz(e.target.value)} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {zeile.id && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await verwerfen({ data: { ids: [zeile.id!] } });
                  await onDone(beleg.gebucht ? "Eigene Angaben verworfen, es gilt wieder der offene Betrag." : "Überweisung gelöscht.");
                })
              }
            >
              Verwerfen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

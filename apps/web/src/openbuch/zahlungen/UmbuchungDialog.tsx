import { amountError, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { groupedIban } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { speichereUmbuchungFn } from "../../server/functions/zahlungen.ts";
import { Zweckfeld } from "./UeberweisungDialog.tsx";

export interface UmbuchungEingabe {
  id: string | null;
  vonKontoId: string | null;
  nachKontoId: string | null;
  betrag: string;
  faellig: string;
  zweck: string;
}

/** Fehler je Feld, dieselben Regeln wie `umbuchungSchema` am Server */
export function umbuchungFehler(e: UmbuchungEingabe) {
  const cent = parseEuro(e.betrag);
  return {
    von: e.vonKontoId ? null : "Wähle das Konto, von dem das Geld abgeht.",
    nach: !e.nachKontoId ? "Wähle das Konto, auf das das Geld geht." : e.nachKontoId === e.vonKontoId ? "Wähle ein anderes Konto als das abgebende." : null,
    betrag: cent === null || cent <= 0 ? amountError("einen Betrag über 0") : null,
  };
}

/** Geld zwischen zwei eigenen Konten bewegen */
export function UmbuchungDialog({
  vorgabe,
  konten,
  onClose,
  onDone,
}: {
  vorgabe: UmbuchungEingabe;
  konten: { id: string; name: string; iban: string }[];
  onClose: () => void;
  onDone: (meldung: string) => Promise<unknown>;
}) {
  const speichern = useServerFn(speichereUmbuchungFn);
  const { busy, notice, run } = useAction();
  const [eingabe, setEingabe] = useState(vorgabe);
  const { form, error, check } = useSubmitCheck(umbuchungFehler(eingabe));
  const setze = (teil: Partial<UmbuchungEingabe>) => setEingabe({ ...eingabe, ...teil });
  const auswahl = konten.map((k) => ({ value: k.id, label: k.name, description: groupedIban(k.iban) }));
  const titel = vorgabe.id ? "Umbuchung ändern" : "Umbuchung zwischen eigenen Konten";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const { id, vonKontoId, nachKontoId, betrag, faellig, zweck } = eingabe;
    void run(async () => {
      await speichern({ data: { id, vonKontoId: vonKontoId!, nachKontoId: nachKontoId!, betrag: parseEuro(betrag)!, faellig: faellig || null, zweck } });
      await onDone(id ? "Umbuchung geändert." : "Umbuchung vorbereitet.");
    });
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <Field label="Vom Konto" error={error("von")}>
          {(control) => (
            <Select {...control} value={eingabe.vonKontoId} placeholder="Konto wählen …" options={auswahl} onChange={(vonKontoId) => setze({ vonKontoId })} />
          )}
        </Field>
        <Field label="Auf das Konto" error={error("nach")}>
          {(control) => (
            <Select
              {...control}
              value={eingabe.nachKontoId}
              placeholder="Konto wählen …"
              options={auswahl}
              onChange={(nachKontoId) => setze({ nachKontoId })}
            />
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label="Betrag in €" error={error("betrag")}>
            {(control) => (
              <input
                {...control}
                required
                inputMode="decimal"
                className="num"
                autoComplete="off"
                value={eingabe.betrag}
                onChange={(e) => setze({ betrag: e.target.value })}
              />
            )}
          </Field>
          <Field label="Termin (optional)">{(control) => <DatumFeld {...control} value={eingabe.faellig} onChange={(faellig) => setze({ faellig })} />}</Field>
        </div>
        <Zweckfeld wert={eingabe.zweck} onChange={(zweck) => setze({ zweck })} hint="Leer steht dort „Umbuchung“" />
        <p className="small muted" style={{ margin: 0 }}>
          Stehen Abgang und Eingang in den Kontoauszügen, schlägt der Bankabgleich beide über die Referenz als Geldtransit vor.
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {vorgabe.id ? "Speichern" : "Vorbereiten"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

import { formatEuro, parseEuro, SONDERBETRIEB_UNTERARTEN, VERGUETUNG_UNTERARTEN, type VerguetungUnterart } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bucheVerguetungFn, getAufwandskonten } from "../../server/functions/gesellschafter-steuer.ts";
import type { Steuern } from "./Steuertabelle.tsx";

type Konto = Awaited<ReturnType<typeof getAufwandskonten>>[number];

/** Bucht eine Vergütung auf das Konto für Mitunternehmer: aus einem Aufwandskonto heraus oder als Gutschrift */
export function VerguetungDialog({ steuern, tag, onClose, onDone }: { steuern: Steuern; tag: string; onClose: () => void; onDone: () => Promise<unknown> }) {
  const buchen = useServerFn(bucheVerguetungFn);
  const laden = useServerFn(getAufwandskonten);
  const { busy, notice, run } = useAction();
  const [konten, setKonten] = useState<Konto[]>([]);
  const [werte, setWerte] = useState({
    partner: String(steuern.rows[0]?.number ?? ""),
    art: "taetigkeit" as VerguetungUnterart,
    konto: "",
    betrag: "",
    text: "",
  });
  const [datum, setDatum] = useState(tag);
  useEffect(() => {
    void laden({ data: steuern.year }).then(setKonten);
  }, [laden, steuern.year]);
  const setze = (neu: Partial<typeof werte>) => setWerte((w) => ({ ...w, ...neu }));
  const cent = parseEuro(werte.betrag);
  const { form, error, check } = useSubmitCheck({
    date: datum ? null : "Wähle den Tag.",
    amount: cent !== null && cent > 0 ? null : "Betrag wie 1.250,00 eintragen.",
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await buchen({
        data: { partnerNumber: Number(werte.partner), date: datum, art: werte.art, amount: cent!, konto: werte.konto || null, text: werte.text },
      });
      await onDone();
    }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title="Vergütung buchen" onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label="Vergütung buchen">
        <div className="form-row cols-2">
          <Field label="Gesellschafter">
            {(control) => (
              <select {...control} value={werte.partner} onChange={(e) => setze({ partner: e.target.value })}>
                {steuern.rows.map((r) => (
                  <option key={r.number} value={r.number}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Wofür">
            {(control) => (
              <select {...control} value={werte.art} onChange={(e) => setze({ art: e.target.value as VerguetungUnterart })}>
                {VERGUETUNG_UNTERARTEN.map((art) => (
                  <option key={art} value={art}>
                    {SONDERBETRIEB_UNTERARTEN[art]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field
          label="Schon bezahlt?"
          hint="Steht die Zahlung schon als Ausgabe in den Büchern, wähle ihr Konto: Der Betrag wird von dort umgebucht. Sonst bekommt der Gesellschafter ihn gutgeschrieben."
        >
          {(control) => (
            <select {...control} value={werte.konto} onChange={(e) => setze({ konto: e.target.value })}>
              <option value="">Nein, gutschreiben</option>
              {konten.map((k) => (
                <option key={k.account} value={k.account}>
                  {k.account} {k.name} ({formatEuro(k.saldo)})
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label="Datum" error={error("date")}>
            {(control) => <DatumFeld {...control} value={datum} onChange={setDatum} />}
          </Field>
          <Field label="Betrag (€)" hint="Ohne Umsatzsteuer." error={error("amount")}>
            {(control) => <input {...control} className="num" inputMode="decimal" value={werte.betrag} onChange={(e) => setze({ betrag: e.target.value })} />}
          </Field>
        </div>
        <Field label="Buchungstext (optional)">
          {(control) => (
            <input
              {...control}
              value={werte.text}
              maxLength={200}
              placeholder="Vergütung an Gesellschafter"
              onChange={(e) => setze({ text: e.target.value })}
            />
          )}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

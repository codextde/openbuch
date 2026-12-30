import { compactIban, isValidBic, isValidIban } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bankWechselnFn } from "../../server/functions/bankwechsel.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Neue IBAN eines Kontos ab einem Tag, auf Wunsch auch für Rechnungen */
export function WechselFormular({
  konto,
  aufRechnungen,
  heute,
  onDone,
}: {
  konto: { id: string; name: string };
  /** Die bisherige IBAN steht auf Rechnungen: Dann bietet das Formular an, auch sie umzustellen */
  aufRechnungen: boolean;
  heute: string;
  onDone: () => Promise<unknown>;
}) {
  const wechseln = useServerFn(bankWechselnFn);
  const { busy, notice, run } = useAction();
  const [iban, setIban] = useState("");
  const [ab, setAb] = useState(heute);
  const [rechnungen, setRechnungen] = useState(true);
  const [bank, setBank] = useState("");
  const [bic, setBic] = useState("");
  const mitRechnungen = aufRechnungen && rechnungen;
  const { form, error, check } = useSubmitCheck({
    iban: isValidIban(compactIban(iban)) ? null : "Prüfe die IBAN: Prüfziffer oder Länge stimmt nicht.",
    ab: datumFehler(ab, "", heute),
    bic: mitRechnungen && bic.trim() && !isValidBic(bic.trim().toUpperCase()) ? "Die BIC hat 8 oder 11 Zeichen." : null,
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await wechseln({ data: { id: konto.id, iban, ab, rechnungen: mitRechnungen, bank: mitRechnungen ? bank : "", bic: mitRechnungen ? bic : "" } });
      await onDone();
    });
  }
  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="stack" aria-label={`Neue IBAN für ${konto.name}`}>
      <div className="form-grid">
        <Field label="Neue IBAN" error={error("iban")}>
          {(control) => (
            <input
              {...control}
              className="mono"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              value={iban}
              onChange={(e) => setIban(e.target.value)}
            />
          )}
        </Field>
        <Field label="Gilt ab" error={error("ab")}>
          {(control) => <DatumFeld {...control} max={heute} value={ab} onChange={setAb} />}
        </Field>
      </div>
      {aufRechnungen && (
        <label className="checkbox">
          <input type="checkbox" checked={rechnungen} onChange={(e) => setRechnungen(e.target.checked)} />
          Auch auf neuen Rechnungen und in den Firmendaten ändern
        </label>
      )}
      {mitRechnungen && (
        <div className="form-grid">
          <Field label="Name der neuen Bank">
            {(control) => <input {...control} maxLength={100} value={bank} onChange={(e) => setBank(e.target.value)} />}
          </Field>
          <Field label="BIC" error={error("bic")}>
            {(control) => (
              <input
                {...control}
                className="mono"
                spellCheck={false}
                autoCapitalize="off"
                maxLength={11}
                value={bic}
                onChange={(e) => setBic(e.target.value)}
              />
            )}
          </Field>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          IBAN ändern
        </button>
      </div>
    </form>
  );
}

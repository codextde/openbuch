import { formatEuro, wegeNachListenpreis } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bookArbeitswegFn } from "../../server/functions/arbeitsweg.ts";
import type { WegeZeile } from "../../server/modules/arbeitsweg/index.ts";
import { ergebnisZeilen, type KostenForm, kostenFehler, kostenForm, wegeErgebnis } from "./eingabe.ts";
import { Ergebnis, Gedeckelt } from "./FahrzeugWege.tsx";

type Props = { jahr: number; f: WegeZeile; onClose: () => void; onDone: () => void };

const KOSTEN = "Kraftstoff oder Strom, Wartung, Versicherung, Steuer, AfA und Leasingraten.";

function kostenHinweis({ entnahme, wege, fahrtenbuch }: WegeZeile): string {
  if (entnahme)
    return `Nur nötig, wenn das Auto weniger gekostet hat als Privatnutzung (${formatEuro(entnahme.imJahr)}) und Wege (${formatEuro(wegeNachListenpreis(entnahme.jeMonat, wege))}) zusammen. Dann zählen höchstens die Kosten: ${KOSTEN}`;
  return fahrtenbuch?.gesamtkosten
    ? "Aus dem Privatanteil, den du gebucht hast."
    : `${KOSTEN} Ohne abgezogene Vorsteuer und ohne Kosten nur für Privatfahrten.`;
}

function Kilometer({ form, setForm, error }: { form: KostenForm; setForm: (f: KostenForm) => void; error: (feld: keyof KostenForm) => string | undefined }) {
  const feld = (name: "kmWege" | "kmGesamt", label: string, hint?: string) => (
    <Field label={label} hint={hint} error={error(name)}>
      {(control) => (
        <input
          {...control}
          className="num"
          inputMode="numeric"
          autoComplete="off"
          value={form[name]}
          onChange={(e) => setForm({ ...form, [name]: e.target.value.replace(/[^\d.]/g, "") })}
        />
      )}
    </Field>
  );
  return (
    <div className="form-row cols-2">
      {feld("kmWege", "Kilometer der Wege", "Hin und zurück")}
      {feld("kmGesamt", "Alle gefahrenen Kilometer")}
    </div>
  );
}

/** Bucht die Wege eines Jahres; der Server rechnet nach und bucht nur, was hier steht */
export function BuchenDialog({ jahr, f, onClose, onDone }: Props) {
  const router = useRouter();
  const buchen = useServerFn(bookArbeitswegFn);
  const { busy, notice, run } = useAction();
  const [form, setForm] = useState(() => kostenForm(f));
  const nachListenpreis = f.entnahme !== null;
  const { form: ref, error, check } = useSubmitCheck(kostenFehler(form, nachListenpreis));
  const rechnung = wegeErgebnis(jahr, f, form);
  const titel = `Wege ${jahr} mit ${f.name} buchen`;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || !rechnung) return;
    const { ergebnis, gesamtkosten, km } = rechnung;
    const { kosten, abziehbar, entnahmeMinderung } = ergebnis;
    void run(async () => {
      await buchen({ data: { fahrzeug: { art: f.art, id: f.id }, jahr, gesamtkosten, km, gezeigt: { kosten, abziehbar, entnahmeMinderung } } });
      await router.invalidate({ sync: true });
      onClose();
      onDone();
    });
  };
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={ref} className="stack" onSubmit={onSubmit} noValidate aria-label={titel}>
        <Field label={`Kosten des Autos ${jahr} (€${nachListenpreis ? ", optional" : ""})`} hint={kostenHinweis(f)} error={error("gesamtkosten")}>
          {(control) => (
            <input
              {...control}
              className="num"
              inputMode="decimal"
              autoComplete="off"
              value={form.gesamtkosten}
              onChange={(e) => setForm({ ...form, gesamtkosten: e.target.value })}
            />
          )}
        </Field>
        {!nachListenpreis && <Kilometer form={form} setForm={setForm} error={error} />}
        {rechnung && (
          <>
            <Ergebnis zeilen={ergebnisZeilen(rechnung.ergebnis)} />
            {rechnung.ergebnis.abziehbar < rechnung.ergebnis.pauschale && <Gedeckelt pauschale={rechnung.ergebnis.pauschale} />}
          </>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Gebucht wird zum 31.12.{jahr}. An der Umsatzsteuer ändert sich nichts.
        </p>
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

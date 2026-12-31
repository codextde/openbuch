import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { reiseBarFn, reiseUeberweisenFn } from "../../server/functions/reisen.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import type { Reise } from "./ReiseAnsicht.tsx";

/* Was eine beschäftigte Person für ihre Reise bekommt: überweisen, bar auszahlen oder in der Bank zuordnen */

const STAND = {
  vorbereitet: "Vorbereitet unter „Überweisungen“",
  erzeugt: "Überweisung erzeugt",
  gefunden: "Im Kontoauszug gefunden",
  ausgefuehrt: "Überwiesen",
  nicht_ausgefuehrt: "Nicht ausgeführt",
  zurueck: "Zurückgekommen",
} as const;

function BarDialog({ d, onClose }: { d: Reise; onClose: () => void }) {
  const router = useRouter();
  const zahlen = useServerFn(reiseBarFn);
  const { busy, notice, run } = useAction();
  const [date, setDate] = useState(d.today);
  const { form, error, check } = useSubmitCheck({ date: datumFehler(date, d.reise.ende, d.today) });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await zahlen({ data: { id: d.reise.id, date } });
      await router.invalidate();
      onClose();
    });
  };
  return (
    <FormDialog open title={`${formatEuro(d.offen)} bar auszahlen`} onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <p className="small muted">Bucht den Betrag als Ausgang im Kassenbuch. Lass dir den Empfang auf der Abrechnung unterschreiben.</p>
        <Field label="Ausgezahlt am" error={error("date")}>
          {(control) => <DatumFeld {...control} value={date} min={d.reise.ende} max={d.today} onChange={setDate} required />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Auszahlen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function Wege({ d }: { d: Reise }) {
  const router = useRouter();
  const ueberweisen = useServerFn(reiseUeberweisenFn);
  const { busy, notice, run } = useAction();
  const [bar, setBar] = useState(false);
  const [lohn, zahlungen, kasse] = [useRecht("lohn"), useRecht("zahlungen"), useRecht("kasse")];
  if (d.offen <= 0) return null;
  if (d.ueberweisung)
    return (
      <p className="small muted" style={{ margin: 0 }}>
        {d.ueberweisung.eigene ? STAND[d.ueberweisung.stand] : `${STAND[d.ueberweisung.stand]} für ${d.ueberweisung.nummer}`}:{" "}
        {formatEuro(d.ueberweisung.betrag)}. <Link to="/ueberweisungen">Zu den Überweisungen</Link>. Ist sie auf dem Konto, ordnest du sie in der{" "}
        <Link to="/bank">Bank</Link> dieser Reise zu.
        {d.ueberweisung.hinweise.map((h) => (
          <strong key={h} className="reise-hinweis">
            {h}.
          </strong>
        ))}
      </p>
    );
  return (
    <>
      {d.ibanFehlt && lohn && zahlungen && (
        <p className="small muted" style={{ margin: 0 }}>
          Zum Überweisen fehlt die IBAN in den <Link to="/lohn">Angaben zur Person</Link>.
        </p>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        {lohn && kasse && (
          <button type="button" className="btn" disabled={busy} onClick={() => setBar(true)}>
            Bar auszahlen
          </button>
        )}
        {lohn && zahlungen && !d.ibanFehlt && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => run(() => ueberweisen({ data: d.reise.id }).then(() => router.invalidate()), "Überweisung vorbereitet.")}
          >
            Überweisung vorbereiten
          </button>
        )}
      </div>
      {bar && <BarDialog d={d} onClose={() => setBar(false)} />}
    </>
  );
}

export function ReiseAuszahlung({ d }: { d: Reise }) {
  if (d.postenId === null || d.stand !== "gebucht") return null;
  return (
    <section className="card stack" aria-labelledby="reise-auszahlung">
      <div className="reise-auszahlung-kopf">
        <h2 id="reise-auszahlung" style={{ margin: 0 }}>
          Auszahlung
        </h2>
        {d.offen > 0 ? (
          <Status tone="warn" emphasis="notice" detail={formatEuro(d.offen)}>
            Offen
          </Status>
        ) : (
          <Status tone="ok">Ausgezahlt</Status>
        )}
      </div>
      {d.zahlungen.length > 0 && (
        <ul className="reise-zahlungen">
          {d.zahlungen.map((z) => (
            <li key={`${z.id}-${z.gegen}`}>
              <span>
                {formatDate(z.datum)} · {z.quelle === "bank" ? "Bank" : z.text}
                {z.gegen && " (aufgehoben)"}
              </span>
              <span className="amount">{formatEuro(-z.betrag)}</span>
            </li>
          ))}
        </ul>
      )}
      <Wege d={d} />
    </section>
  );
}

import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { Formular } from "../../components/sv-meldeportal/Formular.tsx";
import { formatDate } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { nimmKapestVermerkZurueckFn, vermerkeKapestFn } from "../../server/functions/ausschuettung.ts";
import type { KapestPortal } from "../../server/modules/ausschuettung/index.ts";
import { MEIN_ELSTER } from "./mein-elster.ts";

/** Kapitalertragsteuer-Anmeldung in Mein ELSTER: Ausfüllliste und Vermerk der Abgabe, oder der Vermerk mit seinem Rückweg */
export function KapestMeinElster({ id, beschluss, portal }: { id: string; beschluss: string; portal: KapestPortal }) {
  const router = useRouter();
  const zuruecknehmen = useServerFn(nimmKapestVermerkZurueckFn);
  const { busy, notice, run } = useAction();
  const [vermerken, setVermerken] = useState(false);
  const titel = useId();
  if (portal.vermerk) {
    return (
      <section className="stack" aria-labelledby={titel} style={{ gap: 8 }}>
        <h3 id={titel} style={{ margin: 0 }}>
          Außerhalb von OpenBuch angemeldet
        </h3>
        <Status tone="ok" inline>
          Abgegeben am {formatDate(portal.vermerk.abgegebenAm)}
        </Status>
        {portal.vermerk.transferticket && (
          <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
            Transferticket {portal.vermerk.transferticket}
          </p>
        )}
        <div className="actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await zuruecknehmen({ data: { id } });
                await router.invalidate();
              }, "Vermerk zurückgenommen.")
            }
          >
            Vermerk zurücknehmen
          </button>
        </div>
        <NoticeBanner notice={notice} />
      </section>
    );
  }
  return (
    <section className="stack" aria-labelledby={titel} style={{ gap: 8 }}>
      <h3 id={titel} style={{ margin: 0 }}>
        In Mein ELSTER anmelden
      </h3>
      <p className="small muted" style={{ margin: 0 }}>
        Ohne eigene Hersteller-ID gibst du in <NewTabLink href={MEIN_ELSTER}>Mein ELSTER</NewTabLink> ab: Formular „Kapitalertragsteuer-Anmeldung“ öffnen, die
        Werte übertragen, prüfen, absenden und hier vermerken. Die Liste nennt die Felder ohne Zeilennummern, denn die ließen sich an keinem öffentlichen
        Vordruck prüfen.
      </p>
      {portal.liste ? <Formular abschnitte={portal.liste} /> : <p style={{ margin: 0 }}>{portal.problem}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={() => setVermerken(true)}>
          Abgabe vermerken …
        </button>
      </div>
      <NoticeBanner notice={notice} />
      {vermerken && <VermerkDialog id={id} beschluss={beschluss} onClose={() => setVermerken(false)} />}
    </section>
  );
}

function VermerkDialog({ id, beschluss, onClose }: { id: string; beschluss: string; onClose: () => void }) {
  const heute = useHeute();
  const router = useRouter();
  const speichern = useServerFn(vermerkeKapestFn);
  const { busy, notice, run } = useAction();
  const [am, setAm] = useState(heute);
  const [ticket, setTicket] = useState("");
  const { form, error, check } = useSubmitCheck({ am: datumFehler(am, beschluss, heute) });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: { id, abgegebenAm: am, transferticket: ticket.trim() || undefined } });
      await router.invalidate();
      onClose();
    });
  }

  return (
    <FormDialog open title="Kapitalertragsteuer-Anmeldung als abgegeben vermerken" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <Field label="Abgegeben am" error={error("am")}>
          {(control) => <DatumFeld {...control} value={am} min={beschluss} max={heute} onChange={setAm} required />}
        </Field>
        <Field label="Transferticket (optional)" hint="Steht im Übertragungsprotokoll.">
          {(control) => <input {...control} value={ticket} maxLength={60} onChange={(e) => setTicket(e.target.value)} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Vermerken
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

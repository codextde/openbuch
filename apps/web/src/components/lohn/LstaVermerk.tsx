import type { LstaZeitraum } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { vermerkeLstaFn } from "../../server/functions/lsta.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Vermerk einer in Mein ELSTER abgegebenen Lohnsteuer-Anmeldung */
export function LstaVermerk({ zeitraum, heute, berichtigt }: { zeitraum: LstaZeitraum; heute: string; berichtigt: boolean }) {
  const router = useRouter();
  const vermerke = useServerFn(vermerkeLstaFn);
  const { busy, notice, run } = useAction();
  const [datum, setDatum] = useState(heute);
  const [ticket, setTicket] = useState("");
  function absenden(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await vermerke({ data: { zeitraum, datum, transferTicket: ticket } });
      await router.invalidate();
    });
  }
  return (
    <form noValidate className="stack" style={{ gap: 8 }} onSubmit={nachPruefung(absenden)} aria-label="Abgabe in Mein ELSTER vermerken">
      <h3 style={{ margin: 0 }}>{berichtigt ? "Berichtigung" : "Abgabe"} vermerken</h3>
      <p className="small muted" style={{ margin: 0 }}>
        Tag und Transferticket stehen in der Bestätigung. OpenBuch hält die Werte oben fest; ändern sich die Abrechnungen danach, zeigt es die Berichtigung an.
      </p>
      <div className="actions" style={{ alignItems: "end" }}>
        <Field label="Abgegeben am">{(control) => <DatumFeld {...control} value={datum} max={heute} onChange={setDatum} required />}</Field>
        <Field label="Transferticket">
          {(control) => <input {...control} value={ticket} onChange={(e) => setTicket(e.target.value)} required maxLength={100} autoComplete="off" />}
        </Field>
        <button type="submit" className="btn" disabled={busy}>
          Abgabe vermerken
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}

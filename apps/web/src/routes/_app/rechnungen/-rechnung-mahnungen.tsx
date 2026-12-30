import { useRouter } from "@tanstack/react-router";
import { RechtLink } from "../../../openbuch/rechte/use-recht.tsx";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { MahnsperreDialog } from "../../../components/MahnsperreDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { SendMailForm } from "../../../components/SendMail.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { MahnungZeile } from "../../../openbuch/mahnen/MahnungZeile.tsx";
import { liftDunningHoldFn } from "../../../server/functions/dunning.ts";
import type { Detail } from "./-rechnung-daten.ts";

/** Mahnungen der Rechnung, der Weg zur nächsten Stufe und „Nicht mahnen bis …“ (#4051) */
export function Mahnverlauf({
  data,
  inhaber,
  mahnwesen,
  primaer,
  mailing,
  onMail,
  onMailDone,
}: {
  data: Detail;
  inhaber: boolean;
  mahnwesen: boolean;
  /** Mahnen ist der nächste Schritt: der Knopf ist die Hauptaktion */
  primaer: boolean;
  mailing: { kind: "mahnung" | "ruecknahme"; id: string } | undefined;
  onMail: (kind: "mahnung" | "ruecknahme", id: string) => void;
  onMailDone: (message: string) => void;
}) {
  const [holding, setHolding] = useState(false);
  const router = useRouter();
  const lift = useServerFn(liftDunningHoldFn);
  // Ausnehmen und Aufheben tauschen den Auslöser aus: Die Meldung steht in der Karte und bekommt den Fokus
  const { busy, notice, setNotice, run } = useAction();
  const melden = (text: string) => setNotice({ tone: "ok", text, fokus: true });

  async function aufheben() {
    const ok = await run(async () => {
      await lift({ data: data.invoice.id });
      await router.invalidate();
    });
    if (ok) melden("Die Ausnahme ist aufgehoben.");
  }
  // Bezahlt oder storniert ist nichts mehr auszunehmen; eine frühere Mahnung bleibt trotzdem gesperrt, solange die Ausnahme gilt
  const hold = data.overdue ? data.dunningHold : null;
  if (data.dunnings.length === 0 && !hold && !(mahnwesen && data.overdue)) return null;
  const mahnbar = inhaber && mahnwesen && data.overdue && !data.invoice.factoring && !hold;
  return (
    <section className="card" aria-labelledby="dunning-heading">
      <h2 id="dunning-heading">Mahnungen</h2>
      {data.dunnings.map((d) => (
        <MahnungZeile
          key={d.id}
          mahnung={d}
          // Wie der Versand ruht das Teilen, solange die Rechnung vom Mahnen ausgenommen ist
          teilbar={!data.dunningHold}
          bedienbar={inhaber && mahnwesen}
          onMail={(kind) => onMail(kind, d.id)}
          onZurueckgenommen={melden}
        />
      ))}
      {mahnwesen && mailing && (mailing.kind === "ruecknahme" || !data.dunningHold) && (
        <SendMailForm key={mailing.id} kind={mailing.kind} id={mailing.id} onDone={onMailDone} />
      )}
      <NoticeBanner notice={notice} />
      {hold && (
        <>
          <p style={{ margin: 0, overflowWrap: "anywhere" }}>
            {hold.zahlung ? "Nicht mahnen" : `Nicht mahnen bis ${formatDate(hold.until)}`}: {hold.reason}
          </p>
          {inhaber && mahnwesen && !hold.zahlung && (
            <div className="actions">
              <button type="button" className="btn" disabled={busy} onClick={() => void aufheben()}>
                Aufheben
              </button>
            </div>
          )}
        </>
      )}
      {inhaber && mahnwesen && data.overdue && data.invoice.factoring && (
        <p className="small muted">Die Forderung ist abgetreten. Kläre die Mahnung mit dem Zahlungsempfänger.</p>
      )}
      {mahnbar && (
        <div className="actions">
          <RechtLink to="/rechnungen/mahnwesen/$id" params={{ id: data.invoice.id }} className={primaer ? "btn btn-primary" : "btn"}>
            {data.gemahnt ? "Nächste Mahnstufe" : "Zahlungserinnerung erstellen"}
          </RechtLink>
          <button type="button" className="btn" onClick={() => setHolding(true)}>
            Nicht mahnen bis …
          </button>
        </div>
      )}
      {holding && <MahnsperreDialog invoice={data.invoice} onClose={() => setHolding(false)} onDone={melden} />}
    </section>
  );
}

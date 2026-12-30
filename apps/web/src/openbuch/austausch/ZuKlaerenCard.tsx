import { formatEuro } from "@haben/core";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getRueckfragen } from "../../server/functions/austausch.ts";
import { reverseTransactionAllocation } from "../../server/functions/bank.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { RueckfragenKarte } from "./RueckfragenKarte.tsx";

type Geparkt = Awaited<ReturnType<typeof getRueckfragen>>["geparkt"][number];

/** Umsätze, die in der Bank als „Zu klären“ gebucht sind: fragen oder neu zuordnen */
export function ZuKlaerenCard({ umsaetze }: { umsaetze: Geparkt[] }) {
  if (umsaetze.length === 0) return null;
  return (
    <section className="card" aria-labelledby="zu-klaeren-heading">
      <h2 id="zu-klaeren-heading">Zu klären</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Diese Umsätze stehen auf „Durchlaufende Posten“ und fehlen in Gewinn und Umsatzsteuer. Ordne sie vor der nächsten Meldung richtig zu.
      </p>
      {umsaetze.map((umsatz) => (
        <Zeile key={umsatz.id} umsatz={umsatz} />
      ))}
    </section>
  );
}

function Zeile({ umsatz }: { umsatz: Geparkt }) {
  const navigate = useNavigate();
  const aufheben = useServerFn(reverseTransactionAllocation);
  const { busy, notice, run } = useAction();
  const darfZuordnen = useRecht("bank");
  const [fragen, setFragen] = useState(false);
  const wer = umsatz.gegenpartei || umsatz.zweck || "Umsatz";
  return (
    <article className="rueckfrage" aria-label={`${wer} vom ${formatDate(umsatz.datum)}`}>
      <div className="rueckfrage-kopf">
        <strong>{wer}</strong>
        <span className="num">{formatEuro(umsatz.betrag)}</span>
      </div>
      <span className="small muted">
        {[formatDate(umsatz.datum), umsatz.konto, umsatz.gegenpartei && umsatz.zweck].filter(Boolean).join(" · ")}
        {umsatz.notiz && (
          <>
            <br />
            {umsatz.notiz}
          </>
        )}
      </span>
      {fragen ? (
        <RueckfragenKarte bezug={{ art: "umsatz", id: umsatz.umsatzId }} className="stack rueckfragen-panel" />
      ) : (
        <div className="actions">
          {darfZuordnen && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await aufheben({ data: { id: umsatz.id, date: umsatz.datum } });
                  await navigate({ to: "/bank", search: { filter: "alle", umsatz: umsatz.umsatzId } });
                })
              }
            >
              Neu zuordnen
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setFragen(true)}>
            {umsatz.fragen > 0 ? "Rückfragen ansehen" : "Rückfrage stellen"}
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
    </article>
  );
}

import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { getOffeneBelege } from "../../server/functions/posten.ts";
import type { Direktauszahlung } from "../../server/modules/bank/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { BelegUeberDialog, type OffenerBeleg } from "./BelegUeber.tsx";

/** Darlehen, das die Bank gleich an den Verkäufer auszahlt, etwa bei einer Finanzierung: Kein Umsatz nennt diese Auszahlung */
export function DarlehenDirekt({ loanId, direkt }: { loanId: string; direkt: readonly Direktauszahlung[] }) {
  const heute = useHeute();
  const laden = useServerFn(getOffeneBelege);
  const { busy, notice, setNotice, run } = useAction();
  const [belege, setBelege] = useState<OffenerBeleg[] | null>(null);
  const [buchen, sichtbar] = [useRecht("buchen"), useRecht("belege", "lesen")];
  const oeffnen = () =>
    void run(async () => {
      const offene = await laden();
      if (offene.length === 0) setNotice({ tone: "info", text: "Es gibt keinen offenen Beleg. Buch ihn zuerst, Zahlungsart „Bank“." });
      else setBelege(offene);
    });
  if (direkt.length === 0 && !buchen) return null;
  return (
    <section className="card stack" aria-labelledby="direkt-heading">
      <h2 id="direkt-heading">Direkt an Lieferanten ausgezahlt</h2>
      {direkt.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Geht das Geld der Bank gleich an den Verkäufer, etwa beim Autokauf, steht die Auszahlung auf keinem Kontoauszug. Dann trägst du sie hier ein.
        </p>
      ) : (
        <div>
          {direkt.map((z) => (
            <div key={z.id} className="history-row">
              <div>
                {sichtbar ? (
                  <Link to="/belege/$id" params={{ id: z.documentId }}>
                    {z.beleg}
                  </Link>
                ) : (
                  z.beleg
                )}
                <div className="small muted">{formatDate(z.datum)}</div>
              </div>
              <span className="amount" style={{ marginLeft: "auto" }}>
                {formatEuro(z.betrag)}
              </span>
            </div>
          ))}
        </div>
      )}
      <NoticeBanner notice={notice} />
      {buchen && (
        <div className="actions">
          <button type="button" className="btn" onClick={oeffnen} disabled={busy}>
            Beleg damit bezahlt
          </button>
        </div>
      )}
      {belege && (
        <BelegUeberDialog
          title="Gleich an den Lieferanten ausgezahlt"
          erklaerung="Der Beleg ist damit bezahlt, das Darlehen wächst um den Betrag. Aufheben lässt sich das am Beleg."
          ziel={{ loanId }}
          belege={belege}
          heute={heute}
          hoechstens={null}
          onClose={() => setBelege(null)}
        />
      )}
    </section>
  );
}

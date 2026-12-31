import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { PrivatUmsatz } from "../../components/BankPrivat.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { NaechsterKnopf, UmsatzKopf } from "../../routes/_app/-bank-zuordnung-teile.tsx";
import type { Zuordnung } from "../../routes/_app/-bank-zuordnung-zustand.ts";
import { andersZuordnenFn } from "../../server/functions/bank-abgleich.ts";
import type { WartetAufBeleg } from "../../server/modules/bank/index.ts";

/** Die Abbuchung bezahlt einen Beleg, der noch nicht gebucht ist: erst buchen, dann ordnet sie sich zu; anders nur nach Rückfrage */
function Wartet({ z, beleg }: { z: Zuordnung; beleg: WartetAufBeleg }) {
  const anders = useServerFn(andersZuordnenFn);
  const [fragt, setFragt] = useState(false);
  const { documentId, name, nummer } = beleg;
  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="section-label">Wartet auf den Beleg</div>
        <p className="small muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          Diese Abbuchung bezahlt {nummer ? `den Beleg ${nummer}` : "einen Beleg ohne Nummer"} von {name}. Er ist noch nicht gebucht. Buche ihn, dann ordnet
          OpenBuch die Zahlung von selbst zu.
        </p>
      </div>
      <div className="actions">
        <Link to="/belege/$id" params={{ id: documentId }} className="btn btn-primary">
          Beleg öffnen
        </Link>
        <button type="button" className="btn" disabled={z.busy} onClick={() => setFragt(true)}>
          Trotzdem anders zuordnen
        </button>
      </div>
      <NoticeBanner notice={z.notice} />
      <ConfirmDialog
        open={fragt}
        title="Anders zuordnen?"
        confirmLabel="Anders zuordnen"
        danger
        onConfirm={() => {
          setFragt(false);
          void z.run(() => anders({ data: { transactionId: z.tx.id, documentId } }));
        }}
        onClose={() => setFragt(false)}
      >
        <p>
          Buchst du diese Abbuchung als eigene Ausgabe und später auch den Beleg, steht die Ausgabe zweimal in deiner Buchhaltung, und der Beleg bleibt offen.
        </p>
        <p>Danach wählst du selbst, wohin die Zahlung gehört. Gebucht wird jetzt noch nichts.</p>
      </ConfirmDialog>
    </>
  );
}

/**
 * Der Umsatz ohne „Zuordnen“, „Direkt buchen“ und „Aufteilen“: Auf einem privaten Konto gekennzeichnet (#1088), wären sie eine zweite
 * Aussage zum selben Vorgang und gelten erst nach dem Aufheben; oder er wartet auf einen Beleg, der noch nicht gebucht ist
 */
export function OhneZuordnung({
  z,
  konto,
  laedt,
  dublette,
  naechster,
}: {
  z: Zuordnung;
  konto: string | undefined;
  laedt: boolean;
  dublette: ReactNode;
  naechster: (() => void) | null;
}) {
  const { detail, tx, busy, notice, run, aufrufe } = z;
  return (
    <aside ref={z.panel} className="card" aria-label="Umsatz" aria-busy={laedt || undefined}>
      <UmsatzKopf tx={tx} konto={konto} auszug={detail.auszug} />
      <div className="tx-handeln">
        {detail.privat ? (
          <PrivatUmsatz busy={busy} notice={notice} onAufheben={() => void run(() => aufrufe.unmarkPrivatFn({ data: { transactionId: tx.id } }))} />
        ) : (
          detail.wartetAufBeleg && <Wartet key={tx.id} z={z} beleg={detail.wartetAufBeleg} />
        )}
        {dublette}
      </div>
      {naechster && <NaechsterKnopf onClick={naechster} />}
    </aside>
  );
}

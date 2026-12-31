import type { ReactNode } from "react";
import { PrivatUmsatz } from "../../components/BankPrivat.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { useAusblenden } from "../../routes/_app/-bank-ausblenden.tsx";
import { NaechsterKnopf, UmsatzKopf } from "../../routes/_app/-bank-zuordnung-teile.tsx";
import { HauptAktion } from "../../routes/_app/-bank-zuordnung-wege.tsx";
import type { Zuordnung } from "../../routes/_app/-bank-zuordnung-zustand.ts";
import { ZahlungFuer } from "./ZahlungFuer.tsx";

/**
 * Der Umsatz ohne „Zuordnen“, „Direkt buchen“ und „Aufteilen“: Auf einem privaten Konto gekennzeichnet (#1088), wären sie eine zweite
 * Aussage zum selben Vorgang und gelten erst nach dem Aufheben; oder er bezahlt einen Beleg, der noch nicht gebucht ist
 */
export function OhneZuordnung({
  z,
  konto,
  laedt,
  dublette,
  ausblenden,
  naechster,
}: {
  z: Zuordnung;
  konto: string | undefined;
  laedt: boolean;
  dublette: ReactNode;
  ausblenden: ReturnType<typeof useAusblenden>;
  naechster: (() => void) | null;
}) {
  const { detail, tx, busy, notice, run, aufrufe } = z;
  return (
    <aside ref={z.panel} className="card" aria-label={detail.privat ? "Umsatz" : "Zuordnung"} aria-busy={laedt || undefined}>
      <UmsatzKopf tx={tx} konto={konto} auszug={detail.auszug} />
      <div className="tx-handeln">
        {detail.privat ? (
          <PrivatUmsatz busy={busy} notice={notice} onAufheben={() => void run(() => aufrufe.unmarkPrivatFn({ data: { transactionId: tx.id } }))} />
        ) : (
          <>
            <ZahlungFuer key={tx.id} z={z} />
            <HauptAktion punkte={ausblenden.punkte} />
            {ausblenden.bereich}
            <NoticeBanner notice={notice} />
          </>
        )}
        {dublette}
      </div>
      {naechster && <NaechsterKnopf onClick={naechster} />}
    </aside>
  );
}

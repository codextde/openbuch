import { formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { bucheBarzahlungUmFn } from "../../server/functions/beleg-zahlung.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { useRecht } from "../rechte/use-recht.tsx";

type Barzahlung = NonNullable<NonNullable<Awaited<ReturnType<typeof getDocumentDetail>>>["barzahlung"]>;

/** Karte am Beleg, auf den mehr als 10.000 € bar gezahlt sind: was gilt, und die Umbuchung des Aufwands oder ihr Zurücknehmen */
export function BarzahlungKarte({ documentId, barzahlung }: { documentId: string; barzahlung: Barzahlung }) {
  const { hinweis, betrag, umgebucht } = barzahlung;
  const bucht = useRecht("buchen");
  const buche = useServerFn(bucheBarzahlungUmFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [fragt, setFragt] = useState(false);
  const offen = betrag !== umgebucht;

  const buchen = (aufheben: boolean) =>
    run(
      async () => {
        await buche({ data: { documentId, aufheben } });
        await router.invalidate();
      },
      aufheben ? "Umbuchung aufgehoben." : `${formatEuro(betrag)} als nicht abziehbar umgebucht.`,
    );

  return (
    <section className="card" aria-labelledby="barzahlung-heading">
      <h2 id="barzahlung-heading">Mehr als 10.000 € bar bezahlt</h2>
      <p style={{ margin: 0 }}>
        {umgebucht !== 0 && !offen ? `${formatEuro(umgebucht)} sind als nicht abziehbar umgebucht. Sie mindern den Gewinn nicht.` : hinweis}
      </p>
      <NoticeBanner notice={notice} />
      {bucht && (offen || umgebucht !== 0) && (
        <div className="actions">
          {offen && betrag !== 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => setFragt(true)}>
              Als nicht abziehbar umbuchen …
            </button>
          )}
          {umgebucht !== 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => void buchen(true)}>
              Umbuchung aufheben
            </button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={fragt}
        title="Als nicht abziehbar umbuchen?"
        confirmLabel="Umbuchen"
        onConfirm={() => {
          setFragt(false);
          void buchen(false);
        }}
        onClose={() => setFragt(false)}
      >
        <p>
          OpenBuch bucht {formatEuro(betrag)} am Tag der Zahlung auf das Konto für nicht abziehbare Barzahlungen um. Beleg, Zahlung und Vorsteuer bleiben, wie
          sie sind.
        </p>
      </ConfirmDialog>
    </section>
  );
}

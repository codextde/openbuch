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
  const { hinweis, offen, mitPrivat, umgebucht, heute } = barzahlung;
  const bucht = useRecht("buchen");
  const buche = useServerFn(bucheBarzahlungUmFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  /** Was zur Bestätigung ansteht: nur die Kasse, auch die privat gezahlten Teile, oder das Aufheben an einem anderen Tag */
  const [fragt, setFragt] = useState<"kasse" | "privat" | "aufheben" | null>(null);

  const warum = fragt === "privat" ? heute.mitPrivat : heute.umbuchen;

  const buchen = (aufheben: boolean, privatBar = false) =>
    run(
      async () => {
        await buche({ data: { documentId, aufheben, privatBar } });
        await router.invalidate();
      },
      aufheben ? "Umbuchung aufgehoben." : "Umbuchung gebucht.",
    );

  return (
    <section className="card" aria-labelledby="barzahlung-heading">
      <h2 id="barzahlung-heading">Mehr als 10.000 € bar bezahlt</h2>
      {umgebucht !== 0 && <p style={{ margin: 0 }}>{formatEuro(umgebucht)} sind als nicht abziehbar umgebucht. Sie mindern den Gewinn nicht.</p>}
      {(offen !== 0 || umgebucht === 0) && <p style={{ margin: 0 }}>{hinweis}</p>}
      <NoticeBanner notice={notice} />
      {bucht && (offen !== 0 || !!mitPrivat || umgebucht !== 0) && (
        <div className="actions">
          {offen !== 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => setFragt("kasse")}>
              Als nicht abziehbar umbuchen …
            </button>
          )}
          {!!mitPrivat && (
            <button type="button" className="btn" disabled={busy} onClick={() => setFragt("privat")}>
              {offen === 0 && umgebucht === 0 ? "Als nicht abziehbar umbuchen …" : "Mit dem privat bezahlten Teil umbuchen …"}
            </button>
          )}
          {umgebucht !== 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => (heute.aufheben ? setFragt("aufheben") : void buchen(true))}>
              {heute.aufheben ? "Umbuchung aufheben …" : "Umbuchung aufheben"}
            </button>
          )}
        </div>
      )}
      <ConfirmDialog
        open={fragt !== null}
        title={fragt === "aufheben" ? "Umbuchung aufheben?" : "Als nicht abziehbar umbuchen?"}
        confirmLabel={fragt === "aufheben" ? "Heute aufheben" : "Umbuchen"}
        onConfirm={() => {
          setFragt(null);
          void buchen(fragt === "aufheben", fragt === "privat");
        }}
        onClose={() => setFragt(null)}
      >
        {fragt === "aufheben" ? (
          <p>{heute.aufheben}</p>
        ) : (
          <>
            <p>
              OpenBuch bucht {formatEuro(fragt === "privat" ? (mitPrivat ?? 0) : offen)} am Tag der Zahlung auf das Konto für nicht abziehbare Barzahlungen um.
              Beleg, Zahlung und Vorsteuer bleiben, wie sie sind.
            </p>
            {fragt === "privat" && <p>Das gilt nur, wenn du auch privat bar gezahlt hast, nicht mit Karte oder Überweisung.</p>}
            {warum && <p>{warum}</p>}
          </>
        )}
      </ConfirmDialog>
    </section>
  );
}

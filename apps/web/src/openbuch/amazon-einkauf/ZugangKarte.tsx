import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { removeAmazonEinkauf, syncAmazonEinkauf } from "../../server/functions/amazon-einkauf.ts";
import type { EinkaufDaten } from "./ZugangFormular.tsx";

type Zugang = NonNullable<EinkaufDaten["zugang"]>;

function Stand({ zugang }: { zugang: Zugang }) {
  if (!zugang.verbunden) return <Status tone="neutral">Getrennt</Status>;
  if (zugang.letzterFehler) return <Status tone="warn">Abruf fehlgeschlagen</Status>;
  return (
    <Status tone="ok" inline detail={zugang.letzterAbruf ? `abgerufen ${formatDateTime(zugang.letzterAbruf)}` : "noch nicht abgerufen"}>
      Verbunden
    </Status>
  );
}

/** Stand der Verbindung, abrufen, ändern und trennen */
export function ZugangKarte({ daten, zugang, onBearbeiten }: { daten: EinkaufDaten; zugang: Zugang; onBearbeiten: () => void }) {
  const router = useRouter();
  const abrufen = useServerFn(syncAmazonEinkauf);
  const trennen = useServerFn(removeAmazonEinkauf);
  const { busy, notice, run } = useAction();
  const [weg, setWeg] = useState(false);
  const lieferant = daten.lieferanten.find((l) => l.id === zugang.contactId)?.name;
  const unterwegs = (daten.anzahl.offen ?? 0) + (daten.anzahl.angefordert ?? 0);

  return (
    <section className="card" aria-labelledby="einkauf-zugang">
      <h2 id="einkauf-zugang">Verbindung</h2>
      {zugang.verbunden && zugang.letzterFehler && (
        <div className="banner banner-warn" role="status">
          <span>{zugang.letzterFehler}</span>
        </div>
      )}
      <dl className="facts" style={{ maxWidth: 560 }}>
        <dt>Stand</dt>
        <dd>
          <Stand zugang={zugang} />
        </dd>
        <dt>Einkäufe ab</dt>
        <dd>{formatDate(zugang.ab)}</dd>
        <dt>Lieferant</dt>
        <dd>{lieferant ? `Immer ${lieferant}` : "Verkäufer laut Amazon"}</dd>
        <dt>Geholte Rechnungen</dt>
        <dd>
          {(daten.anzahl.uebernommen ?? 0).toLocaleString("de-DE")}
          {unterwegs > 0 && `, ${unterwegs.toLocaleString("de-DE")} unterwegs`}
        </dd>
      </dl>
      <NoticeBanner notice={notice} />
      <div className="actions">
        {zugang.verbunden && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setWeg(true)}>
            Trennen
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={onBearbeiten}>
          {zugang.verbunden ? "Bearbeiten" : "Wieder verbinden"}
        </button>
        {zugang.verbunden && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                try {
                  await abrufen();
                } finally {
                  await router.invalidate();
                }
              }, "Angefordert. Die Rechnungen kommen in den nächsten Minuten unter Belege.")
            }
          >
            {busy ? "Rufe ab …" : "Jetzt abrufen"}
          </button>
        )}
      </div>
      <ConfirmDialog
        open={weg}
        title="Amazon Business trennen?"
        confirmLabel="Trennen"
        danger
        onClose={() => setWeg(false)}
        onConfirm={() =>
          void run(async () => {
            await trennen();
            await router.invalidate();
          })
        }
      >
        <p>OpenBuch löscht den Zugang und holt keine Rechnungen mehr. Belege bleiben, und beim Wiederverbinden kommt nichts doppelt.</p>
      </ConfirmDialog>
    </section>
  );
}

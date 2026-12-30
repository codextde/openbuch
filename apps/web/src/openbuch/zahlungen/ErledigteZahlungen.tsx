import { formatEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { nimmUeberwiesenZurueckFn } from "../../server/functions/zahlungen.ts";
import type { ErledigteZahlung, Zahlungszeile } from "../../server/modules/zahlungen/index.ts";

/** Von Hand als überwiesen vermerkt: nicht mehr zu überweisen, bis jemand den Vermerk zurücknimmt */
export function ErledigteZahlungen({ erledigt, onFertig }: { erledigt: readonly ErledigteZahlung[]; onFertig: (meldung: string) => Promise<void> }) {
  const zuruecknehmen = useServerFn(nimmUeberwiesenZurueckFn);
  const { busy, notice, run } = useAction();
  if (erledigt.length === 0) return null;
  return (
    <section className="card" aria-label="Als überwiesen vermerkt">
      <h2 style={{ margin: 0, fontSize: 16 }}>Als überwiesen vermerkt</h2>
      <NoticeBanner notice={notice} />
      <div className="table">
        {erledigt.map((e) => (
          <div key={e.schluessel} className="table-row zahlung-erledigt-cols">
            <div className="zahlung-wer">
              <span className="ellipsis">{e.titel}</span>
              <span className="small muted">
                {e.untertitel} · vermerkt am {formatDate(e.createdAt)}
              </span>
            </div>
            <div className="num">{formatEuro(e.betrag)}</div>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              aria-label={`Vermerk zu ${e.titel} zurücknehmen`}
              onClick={() =>
                void run(async () => {
                  await zuruecknehmen({ data: { schluessel: e.schluessel } });
                  await onFertig("Vermerk zurückgenommen. Die Überweisung steht wieder in der Liste.");
                })
              }
            >
              Zurücknehmen
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Rückfrage vor „Als überwiesen vermerken“ */
export function ErledigtDialog({ zeile, onConfirm, onClose }: { zeile: Zahlungszeile; onConfirm: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      open
      title="Als überwiesen vermerken?"
      confirmLabel="Vermerken"
      facts={[
        { label: zeile.titel, value: zeile.untertitel },
        { label: "Betrag", value: formatEuro(zeile.betrag), strong: true },
      ]}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        Für alles, was du ohne OpenBuch bezahlt hast, etwa mit dem GiroCode oder vom privaten Konto, oder was das Finanzamt verrechnet. Die Überweisung
        verschwindet aus der Liste, bis du den Vermerk zurücknimmst. Gebucht wird nichts.
      </p>
    </ConfirmDialog>
  );
}

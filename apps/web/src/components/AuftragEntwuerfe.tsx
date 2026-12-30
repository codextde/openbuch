import { formatCurrency } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useRecht } from "../openbuch/rechte/use-recht.tsx";
import { auftragVerwerfenFn, type getAuftragEntwuerfe } from "../server/functions/auftrag-entwuerfe.ts";
import { NoticeBanner } from "./NoticeBanner.tsx";

/** Vom KI-Assistenten vorbereitete Auftragsbestätigungen über der Liste; ohne welche steht hier nichts */
export function AuftragEntwuerfe({ entwuerfe }: { entwuerfe: Awaited<ReturnType<typeof getAuftragEntwuerfe>> }) {
  const router = useRouter();
  const verwerfen = useServerFn(auftragVerwerfenFn);
  const { busy, notice, run } = useAction();
  const bearbeitet = useRecht("verkauf");
  if (entwuerfe.length === 0 && !notice) return null;
  return (
    <section className="card" aria-labelledby="auftrag-entwuerfe">
      <h2 id="auftrag-entwuerfe">Vom KI-Assistenten vorbereitet</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Noch keine Auftragsbestätigung: Prüf die Angaben und schreib sie fest, erst dann gibt es Nummer und PDF.
      </p>
      {entwuerfe.map((entwurf) => (
        <div className="history-row" key={entwurf.id}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{entwurf.kunde}</span>
            <span className="small muted" style={{ overflowWrap: "anywhere" }}>
              {formatCurrency(entwurf.brutto, "EUR")} brutto · {formatDate(entwurf.geaendertAm)} · von „{entwurf.assistent}“
            </span>
          </div>
          {bearbeitet && (
            <div className="actions">
              <button
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`Verwerfen: ${entwurf.kunde}`}
                onClick={() =>
                  void run(async () => {
                    await verwerfen({ data: entwurf.id });
                    await router.invalidate();
                  }, "Vorschlag verworfen.")
                }
              >
                Verwerfen
              </button>
              <Link to="/auftragsbestaetigungen/neu" search={{ vorschlag: entwurf.id }} className="btn" aria-label={`Prüfen: ${entwurf.kunde}`}>
                Prüfen
              </Link>
            </div>
          )}
        </div>
      ))}
      <NoticeBanner notice={notice} />
    </section>
  );
}

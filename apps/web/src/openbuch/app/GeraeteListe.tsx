import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { trenneGeraetFn } from "../../server/functions/openbuch-app.ts";

interface Geraet {
  id: string;
  geraet: string;
  verbundenAt: Date;
  zuletztAt: Date;
  /** Person oder Firma, wenn die Liste mehrere zeigt */
  wo: string | null;
}

/** Verbundene Geräte mit letzter Benutzung und „Trennen“ */
export function GeraeteListe({ geraete }: { geraete: readonly Geraet[] }) {
  const router = useRouter();
  const trennen = useServerFn(trenneGeraetFn);
  const { busy, notice, run } = useAction();
  return (
    <div>
      {geraete.map(({ id, geraet, verbundenAt, zuletztAt, wo }) => (
        <div key={id} className="history-row">
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{geraet}</span>
            <span className="small muted">
              {wo && `${wo}, `}verbunden seit {formatDate(verbundenAt)}, zuletzt benutzt {formatDateTime(zuletztAt)}
            </span>
          </div>
          <button
            type="button"
            className="btn"
            disabled={busy}
            aria-label={`${geraet} trennen`}
            onClick={() =>
              void run(async () => {
                await trennen({ data: { id } });
                await router.invalidate();
              }, `${geraet} ist getrennt und kann ab sofort nichts mehr.`)
            }
          >
            Trennen
          </button>
        </div>
      ))}
      <NoticeBanner notice={notice} />
    </div>
  );
}

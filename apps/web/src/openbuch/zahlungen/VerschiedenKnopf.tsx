import { useServerFn } from "@tanstack/react-start";
import { useRouter } from "@tanstack/react-router";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { zahlungenVerschiedenFn } from "../../server/functions/zahlungen.ts";
import type { Zahlungszeile } from "../../server/modules/zahlungen/index.ts";
import { zeilenName } from "./art.ts";

/** Unter „Sieht aus wie …“: Es sind zwei. Danach fragt keine der beiden mehr nach der anderen, überwiesen wird dabei nichts */
export function VerschiedenKnopf({ zeile, frage, onFertig }: { zeile: Zahlungszeile; frage: string; onFertig?: () => void }) {
  const merken = useServerFn(zahlungenVerschiedenFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const mit = (zeile.paare ?? []).filter((p) => p.frage === frage).map((p) => p.mit);
  if (mit.length === 0) return null;
  const was = [zeile.key, ...mit].every((key) => key.startsWith("beleg:")) ? "Rechnungen" : "Zahlungen";
  return (
    <>
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy}
        aria-label={`${zeilenName(zeile)}: Das sind ${mit.length === 1 ? "zwei " : ""}verschiedene ${was}`}
        onClick={() =>
          void run(async () => {
            await merken({ data: { key: zeile.key, mit } });
            await router.invalidate({ sync: true });
            onFertig?.();
          })
        }
      >
        Das sind {mit.length === 1 && "zwei "}verschiedene {was}
      </button>
      <NoticeBanner notice={notice} />
    </>
  );
}

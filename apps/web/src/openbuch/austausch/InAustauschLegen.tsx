import { Link, useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { AUSTAUSCH_HEADER, holeDatei } from "../../lib/download.ts";
import { useAction } from "../../lib/use-action.ts";
import { uploadExchangeFilesFn } from "../../server/functions/austausch-dateien.ts";
import { useIstKanzlei, useRecht } from "../rechte/use-recht.tsx";

/** Ob die Firma Exporte in den Austausch legt: mit einem Zugang der Steuerberatung und dem Recht darauf; die Kanzlei selbst lädt sie herunter */
export function useKannAblegen(): boolean {
  const darf = useRecht("austausch");
  const kanzlei = useIstKanzlei();
  return useRouteContext({ from: "/_app" }).mitKanzlei && darf && !kanzlei;
}

/**
 * Knopf neben einem Export: legt die Datei, die der Download liefert, in den Austausch mit der Steuerberatung, ohne Namen zum
 * Lohn und ohne Angaben zu Zugängen (AUSTAUSCH_HEADER). Fehlt, wo `useKannAblegen` nein sagt.
 */
export function InAustauschLegen({
  url,
  filename,
  headers,
  text = "In den Austausch legen",
  className = "btn",
  onFertig,
}: {
  url: string;
  /** Name, wenn der Server keinen schickt */
  filename: string;
  headers?: Record<string, string>;
  text?: string;
  className?: string;
  onFertig?: () => void;
}) {
  const kann = useKannAblegen();
  const hochladen = useServerFn(uploadExchangeFilesFn);
  const { busy, notice, run } = useAction();
  /** Adresse, die schon dort liegt; ein anderes Jahr oder ein anderer Filter ist wieder eine neue Datei */
  const [abgelegt, setAbgelegt] = useState<string | null>(null);
  if (!kann) return null;

  const ablegen = () =>
    void run(async () => {
      const datei = await holeDatei(url, filename, undefined, { ...headers, [AUSTAUSCH_HEADER]: "1" });
      const form = new FormData();
      form.append("files", new File([datei.blob], datei.filename));
      const [ergebnis] = await hochladen({ data: form });
      if (ergebnis?.fehler) throw new Error(ergebnis.fehler);
      setAbgelegt(url);
      onFertig?.();
    });

  return (
    <>
      {abgelegt === url ? (
        <Link to="/austausch" className={className}>
          Liegt im Austausch
        </Link>
      ) : (
        <button type="button" className={className} disabled={busy} onClick={ablegen}>
          {busy ? "Wird abgelegt …" : text}
        </button>
      )}
      {notice && (
        <div style={{ flexBasis: "100%" }}>
          <NoticeBanner notice={notice} />
        </div>
      )}
    </>
  );
}

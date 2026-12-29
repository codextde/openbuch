import { Link, useRouteContext } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { holeDatei } from "../../lib/download.ts";
import { useAction } from "../../lib/use-action.ts";
import { uploadExchangeFilesFn } from "../../server/functions/austausch-dateien.ts";
import { useRecht } from "../rechte/use-recht.tsx";

/**
 * Knopf neben einem Export: legt genau die Datei, die der Download liefert, in den Austausch mit der Steuerberatung. Fehlt
 * ohne Zugang der Steuerberatung und ohne das Recht auf den Austausch.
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
  const darf = useRecht("austausch");
  const { mitKanzlei } = useRouteContext({ from: "/_app" });
  const hochladen = useServerFn(uploadExchangeFilesFn);
  const { busy, notice, run } = useAction();
  /** Adresse, die schon dort liegt; ein anderes Jahr oder ein anderer Filter ist wieder eine neue Datei */
  const [abgelegt, setAbgelegt] = useState<string | null>(null);
  if (!darf || !mitKanzlei) return null;

  const ablegen = () =>
    void run(async () => {
      const datei = await holeDatei(url, filename, undefined, headers);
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

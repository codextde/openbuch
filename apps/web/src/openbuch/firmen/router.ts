import { type AnyRouter, createMemoryHistory } from "@tanstack/react-router";
import { firmenPfad } from "./pfad.ts";

/**
 * Mit mehreren Firmen steht vor jeder Adresse des Routers /f/<kennung>. TanStack Start setzt `basepath` nach dem Anlegen noch einmal,
 * im Browser wie beim Server; jede dieser Änderungen bekommt hier den Anfang zurück. Beim Server kommt die Anfrage schon ohne ihn an
 * (server/firmen/anfrage.ts), deshalb steht er dort auch wieder im Verlauf: Links und Weiterleitungen sind dieselben wie im Browser.
 */
export function mitFirmenanfang<R extends AnyRouter>(router: R): R {
  const basepath = firmenPfad();
  if (!basepath) return router;
  const { update } = router;
  router.update = (optionen) => {
    const { history } = optionen;
    const verlauf = import.meta.env.SSR && history ? { history: createMemoryHistory({ initialEntries: [basepath + history.location.href] }) } : {};
    update({ ...optionen, basepath, ...verlauf });
  };
  if (!import.meta.env.SSR) router.update({ ...router.options });
  return router;
}

import { type AnyRouter, createMemoryHistory } from "@tanstack/react-router";
import { firmenPfad } from "./pfad.ts";

/**
 * Mit mehreren Firmen steht vor jeder Adresse des Routers /f/<kennung>. Im Browser reicht `basepath`. Beim Server kommt die
 * Anfrage schon ohne den Anfang an (server/firmen/anfrage.ts), und TanStack Start setzt Verlauf und `basepath` danach selbst; beides
 * bekommt den Anfang hier zurück, damit Links und Weiterleitungen der ersten Ausgabe dieselben sind wie im Browser.
 */
export function mitFirmenanfang<R extends AnyRouter>(router: R): R {
  const basepath = firmenPfad();
  if (!basepath) return router;
  if (!import.meta.env.SSR) {
    router.update({ ...router.options, basepath });
    return router;
  }
  const { update } = router;
  router.update = (optionen) => {
    const { history } = optionen;
    update({ ...optionen, basepath, ...(history ? { history: createMemoryHistory({ initialEntries: [basepath + history.location.href] }) } : {}) });
  };
  return router;
}

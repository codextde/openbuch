import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../lib/tab-titel.ts";
import { ALLE_FIRMEN, mitFirmenpfad } from "../openbuch/firmen/pfad.ts";
import { reicht, wirksameRechte } from "../openbuch/rechte/bereiche.ts";
import { besitzerAus } from "../openbuch/scanner/besitzer.ts";
import { Scanner } from "../openbuch/scanner/Scanner.tsx";
import { getAuthState } from "../server/functions/setup.ts";
import scannerStile from "../styles/scanner.css?url";

/** Belege scannen (openbuch/scanner), eine eigene Seite ohne Navigation wie eine Kamera-App */
export const Route = createFileRoute("/belege/scannen")({
  // `liste`: aus dem Hinweis „warten auf diesem Gerät“ gleich zur Liste statt zur Kamera
  validateSearch: z.object({ liste: z.optional(z.literal(true)) }),
  beforeLoad: async ({ location }) => {
    const state = await getAuthState();
    const { user } = state;
    if (state.ohneFirma) throw redirect({ href: ALLE_FIRMEN, reloadDocument: true });
    if (!user) throw redirect({ href: `/login?weiter=${encodeURIComponent(mitFirmenpfad(location.href))}` });
    if (user.role !== "inhaber" && !reicht(wirksameRechte(user.role, user.rechte), "belege", "bearbeiten")) throw redirect({ to: "/" });
    return { wer: besitzerAus(state, user.id) };
  },
  head: () => ({ meta: [{ title: tabTitel("Beleg scannen") }], links: [{ rel: "stylesheet", href: scannerStile }] }),
  component: Scannen,
});

function Scannen() {
  const router = useRouter();
  const { wer } = Route.useRouteContext();
  const { liste } = Route.useSearch();
  return <Scanner wer={wer} mitListe={liste === true} onSchliessen={() => void router.navigate({ to: "/belege" })} />;
}

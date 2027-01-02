import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../lib/tab-titel.ts";
import { ALLE_FIRMEN, mitFirmenpfad } from "../openbuch/firmen/pfad.ts";
import { AppSperre } from "../openbuch/handy/AppSperre.tsx";
import { Verkaufen } from "../openbuch/ladenkasse/Verkaufen.tsx";
import { reicht, wirksameRechte } from "../openbuch/rechte/bereiche.ts";
import { KontoKontext } from "../openbuch/rechte/use-recht.tsx";
import { getLadenkasse } from "../server/functions/ladenkasse.ts";
import { getAuthState } from "../server/functions/setup.ts";
import styles from "../styles/ladenkasse.css?url";

/** Verkaufen an der Ladenkasse (openbuch/ladenkasse), eine eigene Seite ohne Navigation: Im Laden zählt jeder Zentimeter */
export const Route = createFileRoute("/ladenkasse/verkaufen")({
  validateSearch: z.object({ kasse: z.optional(z.uuid()) }),
  beforeLoad: async ({ location }) => {
    const { ohneFirma, user } = await getAuthState();
    if (ohneFirma) throw redirect({ href: ALLE_FIRMEN, reloadDocument: true });
    if (!user) throw redirect({ href: `/login?weiter=${encodeURIComponent(mitFirmenpfad(location.href))}` });
    if (user.role !== "inhaber" && !reicht(wirksameRechte(user.role, user.rechte), "ladenkasse", "bearbeiten")) throw redirect({ to: "/" });
    return { user };
  },
  loaderDeps: ({ search }) => ({ kasse: search.kasse }),
  loader: async ({ deps }) => {
    const daten = await getLadenkasse({ data: { kasseId: deps.kasse } });
    // Ohne Kasse gibt es hier nichts zu verkaufen; die Übersicht sagt, wie es losgeht
    if (!daten.stand) throw redirect({ to: "/ladenkasse" });
    return { ...daten, stand: daten.stand };
  },
  head: () => ({ meta: [{ title: tabTitel("Verkaufen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: Verkaufsseite,
});

function Verkaufsseite() {
  const { stand, ...daten } = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  return (
    <KontoKontext konto={{ konto: user.role, rechte: user.rechte }}>
      {/* Ist der Beleg nach einem Absturz fertig, beginnt der Bildschirm neu: Der bezahlte Korb darf nicht noch einmal zum Kassieren dastehen */}
      <Verkaufen key={`${stand.id}:${stand.verkauf?.bezahlt ?? false}`} daten={{ ...daten, stand }} stand={stand} />
      {user.appSperre && <AppSperre konto={user.id} />}
    </KontoKontext>
  );
}

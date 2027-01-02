import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import type { getMcpSettings } from "../../server/functions/mcp.ts";
import { erlaubeAppFn } from "../../server/functions/openbuch-app.ts";
import { Wahl } from "../handy/Wahl.tsx";
import { GeraeteListe } from "./GeraeteListe.tsx";
import { appErhaeltlich } from "./vertrag.ts";

/** Einstellungen › KI-Assistenten und API: ob sich Handys verbinden dürfen, und alle verbundenen Geräte der Firma */
export function AppEinstellungCard({ data: { erlaubt, geraete } }: { data: Awaited<ReturnType<typeof getMcpSettings>>["handyApp"] }) {
  const router = useRouter();
  const erlauben = useServerFn(erlaubeAppFn);
  const { busy, notice, run } = useAction();
  return (
    <section className="card" aria-labelledby="app-einstellung-heading">
      <h2 id="app-einstellung-heading">OpenBuch-App</h2>
      {!appErhaeltlich() && (
        <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
          Die App für Handys ist noch nicht veröffentlicht. Den Schalter brauchst du nur, wenn du sie vorab testest.
        </p>
      )}
      <Wahl
        label="OpenBuch-App erlauben"
        hinweis="Jede Person verbindet ihr Handy selbst unter „Am Handy“ und sieht in der App nur, was ihr Zugang erlaubt. Ausgeschaltet bleiben die Geräte verbunden, kommen aber an nichts mehr heran. Der Zugang für die API hat damit nichts zu tun."
        an={erlaubt}
        gesperrt={busy}
        onAendern={(an) =>
          run(
            async () => {
              await erlauben({ data: { erlaubt: an } });
              await router.invalidate();
            },
            an ? "Handys dürfen sich verbinden." : "Die App kommt nicht mehr an Daten dieser Firma.",
          )
        }
      />
      <NoticeBanner notice={notice} />
      {geraete.length > 0 && (
        <>
          <h3 style={{ margin: "8px 0 0", fontSize: 16 }}>Verbundene Geräte</h3>
          <GeraeteListe geraete={geraete} />
        </>
      )}
    </section>
  );
}

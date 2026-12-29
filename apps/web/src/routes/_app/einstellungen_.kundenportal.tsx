import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { PortalEinstellungenCard } from "../../components/kundenportal/PortalEinstellungenCard.tsx";
import { RechtstextCard } from "../../components/kundenportal/RechtstextCard.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { getMusterWiderruf, getPortalEinstellungen } from "../../server/functions/kundenportal.ts";

export const Route = createFileRoute("/_app/einstellungen_/kundenportal")({
  loader: () => getPortalEinstellungen(),
  head: () => ({ meta: [{ title: tabTitel("Kundenportal") }] }),
  component: Kundenportal,
});

function Kundenportal() {
  const data = Route.useLoaderData();
  const muster = useServerFn(getMusterWiderruf);
  const { busy, notice, run } = useAction();
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/einstellungen" search={{ bereich: "rechnungen" }}>
            ‹ Rechnungen
          </Link>
          <h1>Kundenportal</h1>
        </div>
      </div>
      <div className="stack">
        <PortalEinstellungenCard data={data} />
        {data.settings.active && (
          <>
            {(!data.widerruf || !data.mail) && (
              <div className="banner banner-info">
                <span>
                  Privatkunden können Angebote erst online annehmen, wenn {!data.widerruf && "eine Widerrufsbelehrung hinterlegt"}
                  {!data.widerruf && !data.mail && " und "}
                  {!data.mail && "der E-Mail-Versand eingerichtet"} ist. Unternehmen können es schon jetzt.
                </span>
              </div>
            )}
            <RechtstextCard
              kind="widerruf"
              titel="Widerrufsbelehrung"
              stand={data.widerruf}
              vorlagen={(einsetzen) =>
                (["dienstleistung", "waren"] as const).map((art) => (
                  <button key={art} type="button" className="btn" disabled={busy} onClick={() => void run(async () => einsetzen(await muster({ data: art })))}>
                    {art === "dienstleistung" ? "Muster für Dienstleistungen" : "Muster für Waren"}
                  </button>
                ))
              }
            >
              <p className="small muted" style={{ margin: 0 }}>
                Privatkunden sehen sie vor der Annahme und bekommen sie mit der Bestätigung. Das Muster ist der amtliche Text mit deinen Firmendaten; prüf, ob
                er zu deinen Verträgen passt, etwa bei Waren die Kosten der Rücksendung.
              </p>
              <NoticeBanner notice={notice} />
            </RechtstextCard>
            <RechtstextCard kind="agb" titel="AGB" stand={data.agb}>
              <p className="small muted" style={{ margin: 0 }}>
                Mit AGB steht vor der Annahme ein Hinweis mit Link darauf (§ 305 Abs. 2 BGB). Ohne lässt du die Karte leer.
              </p>
            </RechtstextCard>
          </>
        )}
      </div>
    </>
  );
}

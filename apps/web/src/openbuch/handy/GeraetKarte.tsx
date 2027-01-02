import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, useSyncExternalStore } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { schalteAppSperre } from "../../server/functions/eigenes-konto.ts";
import { useIntern, useRecht } from "../rechte/use-recht.tsx";
import { type Besitzer, istAn, kannAufbewahren } from "../scanner/einstellung.ts";
import { OhneNetzSchalter } from "../scanner/OhneNetz.tsx";
import { abonniereLinkshand, istLinkshand, setzeLinkshand } from "./linkshand.ts";
import { SPERRE_MINUTEN } from "./sperre.ts";
import { Wahl } from "./Wahl.tsx";

/** Was nur für dieses Gerät gilt: App-Sperre, Scannen ohne Netz, Plus-Knopf links */
export function GeraetKarte({ wer, sperre }: { wer: Besitzer; sperre: boolean | null }) {
  const router = useRouter();
  const schalteSperre = useServerFn(schalteAppSperre);
  const { busy, notice, run } = useAction();
  const [erfasst, intern] = [useRecht("belege"), useIntern()];
  const links = useSyncExternalStore(abonniereLinkshand, istLinkshand, () => false);
  const [scannt, setScannt] = useState({ an: false, moeglich: true });
  // biome-ignore lint/correctness/useExhaustiveDependencies: Jede Seite bringt ein neues Objekt für denselben Zugang mit
  useEffect(() => setScannt({ an: istAn(wer), moeglich: kannAufbewahren() }), [wer.konto, wer.firma.nr]);
  return (
    <section className="card" aria-labelledby="geraet-heading">
      <h2 id="geraet-heading">Nur dieses Gerät</h2>
      {sperre !== null && (
        <Wahl
          label="App-Sperre"
          hinweis={`Nach ${SPERRE_MINUTEN} Minuten ohne Benutzung fragt OpenBuch hier nach deinem Passkey, also nach Gesicht, Finger oder Code des Geräts. Ohne Passkey meldest du dich mit Passwort neu an.`}
          an={sperre}
          gesperrt={busy}
          onAendern={(an) =>
            run(
              async () => {
                await schalteSperre({ data: { an } });
                await router.invalidate();
              },
              an ? "Die App-Sperre ist an." : "Die App-Sperre ist aus.",
            )
          }
        />
      )}
      {erfasst && (
        <div className="nicht-in-der-app">
          <OhneNetzSchalter
            an={scannt.an}
            moeglich={scannt.moeglich}
            onAendern={async (an) => {
              const umschalten = async () => (await import("../scanner/umschalten.ts")).schalteGeraet(wer, an);
              if (await run(umschalten, an ? "Scans warten hier, bis wieder Netz da ist." : undefined)) setScannt((stand) => ({ ...stand, an }));
            }}
          />
        </div>
      )}
      <Wahl
        label="Plus-Knopf links"
        hinweis="Am Handy sitzt der Knopf zum Anlegen unten rechts. Für die linke Hand geht es auch andersherum."
        an={links}
        onAendern={async (an) => setzeLinkshand(an)}
      />
      <NoticeBanner notice={notice} />
      {intern && (
        <p className="small muted nicht-in-der-app" style={{ margin: 0 }}>
          Mitteilungen auf dieses Gerät schaltest du unter <Link to="/benachrichtigungen">Benachrichtigungen</Link> ein.
        </p>
      )}
    </section>
  );
}

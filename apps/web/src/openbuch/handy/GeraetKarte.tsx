import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, useSyncExternalStore } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { schalteAppSperre } from "../../server/functions/eigenes-konto.ts";
import { useIntern, useRecht } from "../rechte/use-recht.tsx";
import { kannAufbewahren, ohneNetz, schalteOhneNetz } from "../scanner/einstellung.ts";
import { OhneNetzSchalter } from "../scanner/OhneNetz.tsx";
import { abonniereLinkshand, istLinkshand, setzeLinkshand } from "./linkshand.ts";
import { SPERRE_MINUTEN } from "./sperre.ts";
import { Wahl } from "./Wahl.tsx";

/** Was nur für dieses Gerät gilt: App-Sperre, Scannen ohne Netz, Plus-Knopf links */
export function GeraetKarte({ konto, sperre }: { konto: string; sperre: boolean | null }) {
  const router = useRouter();
  const schalteSperre = useServerFn(schalteAppSperre);
  const { busy, notice, run } = useAction();
  const [erfasst, intern] = [useRecht("belege"), useIntern()];
  const links = useSyncExternalStore(abonniereLinkshand, istLinkshand, () => false);
  const [scannt, setScannt] = useState({ an: false, moeglich: true });
  useEffect(() => setScannt({ an: ohneNetz()?.konto === konto, moeglich: kannAufbewahren() }), [konto]);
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
        <OhneNetzSchalter
          an={scannt.an}
          moeglich={scannt.moeglich}
          onAendern={async (an) => {
            if (await run(() => schalteOhneNetz(an ? konto : null), an ? "Scans warten hier, bis wieder Netz da ist." : undefined))
              setScannt((stand) => ({ ...stand, an }));
          }}
        />
      )}
      <Wahl
        label="Plus-Knopf links"
        hinweis="Am Handy sitzt der Knopf zum Anlegen unten rechts. Für die linke Hand geht es auch andersherum."
        an={links}
        onAendern={async (an) => setzeLinkshand(an)}
      />
      <NoticeBanner notice={notice} />
      {intern && (
        <p className="small muted" style={{ margin: 0 }}>
          Mitteilungen auf dieses Gerät schaltest du unter <Link to="/benachrichtigungen">Benachrichtigungen</Link> ein.
        </p>
      )}
    </section>
  );
}

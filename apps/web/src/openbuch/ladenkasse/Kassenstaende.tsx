import { datumDeutsch, formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { useAction } from "../../lib/use-action.ts";
import type { getKassenuebersicht } from "../../server/functions/ladenkasse.ts";
import { merkeAusfallGesehenFn } from "../../server/functions/ladenkasse-einrichten.ts";
import { RechtLink, useIstInhaber, useRecht } from "../rechte/use-recht.tsx";

type Uebersicht = Awaited<ReturnType<typeof getKassenuebersicht>>;
type Kasse = Uebersicht["kassen"][number];

function Zustand({ kasse }: { kasse: Kasse }) {
  if (kasse.problem)
    return (
      <Status tone="danger" emphasis="urgent" detail={kasse.problem}>
        Gesperrt
      </Status>
    );
  if (!kasse.tag) return <Status detail="seit dem letzten Abschluss kein Verkauf">Abgeschlossen</Status>;
  if (!kasse.tag.vonHeute)
    return (
      <Status tone="warn" emphasis="notice" detail={`vom ${datumDeutsch(kasse.tag.tag)}, der nächste Verkauf schließt ihn ab`}>
        Tag noch offen
      </Status>
    );
  return <Status tone="ok">Offen</Status>;
}

/** Eine Kasse in Betrieb: was darin liegt und die beiden Dinge, die man täglich damit tut */
function Kassenkarte({ kasse }: { kasse: Kasse }) {
  const verkaufen = useRecht("ladenkasse");
  return (
    <section className="card lk-stand" aria-label={kasse.name}>
      <div>
        <h2>{kasse.test ? `${kasse.name} (Testkasse)` : kasse.name}</h2>
        <Zustand kasse={kasse} />
      </div>
      <dl>
        <div>
          <dt>Bargeld in der Kasse</dt>
          <dd>{formatEuro(kasse.bargeld)}</dd>
        </div>
      </dl>
      {verkaufen && (
        <div className="actions">
          {kasse.tag && (
            <Link to="/ladenkasse/abschluss" search={{ kasse: kasse.id }} className="btn">
              Abschließen
            </Link>
          )}
          <Link to="/ladenkasse/verkaufen" search={{ kasse: kasse.id }} className="btn btn-primary">
            Verkaufen
          </Link>
        </div>
      )}
    </section>
  );
}

const ZIEL = {
  mitteilung: "/ladenkasse/finanzamt",
  luecke: "/ladenkasse/finanzamt",
  uhr: "/ladenkasse/finanzamt",
  zertifikat: "/ladenkasse/einrichten",
  ausfall: "/ladenkasse/einrichten",
  unsigniert: "/ladenkasse/einrichten",
  differenz: "/kasse",
} as const;
const ZIEL_TEXT = { "/ladenkasse/finanzamt": "Angaben ansehen", "/ladenkasse/einrichten": "TSE ansehen", "/kasse": "Zum Kassenbuch" } as const;

/** Der Ausfall ist vorbei, seine Belege bleiben ohne Signatur: Der Hinweis geht, wenn der Inhaber ihn gesehen hat */
function AusfallVorbei({ ausfaelle }: { ausfaelle: string[] }) {
  const router = useRouter();
  const merke = useServerFn(merkeAusfallGesehenFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      <RechtLink to="/ladenkasse/finanzamt" hash="lk-ausfaelle" className="btn btn-sm">
        Liste der Ausfälle
      </RechtLink>
      {useIstInhaber() && (
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void run(() => merke({ data: ausfaelle }).then(() => router.invalidate()))}>
          Gesehen
        </button>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}

export function Kassenstaende({ kassen, hinweise }: Uebersicht) {
  return (
    <>
      {hinweise.map(({ art, text, dringend, ausfaelle }) => {
        const ziel = art in ZIEL ? ZIEL[art as keyof typeof ZIEL] : null;
        return (
          <div key={text} className={`banner banner-aktion lk-hinweis ${dringend ? "banner-danger" : "banner-info"}`} role={dringend ? "alert" : "status"}>
            <p style={{ margin: 0 }}>{text}</p>
            {ziel && (
              <RechtLink to={ziel} className="btn btn-sm">
                {ZIEL_TEXT[ziel]}
              </RechtLink>
            )}
            {ausfaelle && <AusfallVorbei ausfaelle={ausfaelle} />}
          </div>
        );
      })}
      {kassen.map((kasse) => (
        <Kassenkarte key={kasse.id} kasse={kasse} />
      ))}
    </>
  );
}

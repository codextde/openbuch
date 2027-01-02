import { datumDeutsch, formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { Status } from "../../components/Status.tsx";
import type { getKassenuebersicht } from "../../server/functions/ladenkasse.ts";
import { RechtLink, useRecht } from "../rechte/use-recht.tsx";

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

export function Kassenstaende({ kassen, hinweise }: Uebersicht) {
  return (
    <>
      {hinweise.map(({ art, text, dringend }) => {
        const ziel = art in ZIEL ? ZIEL[art as keyof typeof ZIEL] : null;
        return (
          <div key={text} className={`banner banner-aktion ${dringend ? "banner-danger" : "banner-info"}`} role={dringend ? "alert" : "status"}>
            <p style={{ margin: 0 }}>{text}</p>
            {ziel && (
              <RechtLink to={ziel} className="btn btn-sm">
                {ZIEL_TEXT[ziel]}
              </RechtLink>
            )}
          </div>
        );
      })}
      {kassen.map((kasse) => (
        <Kassenkarte key={kasse.id} kasse={kasse} />
      ))}
    </>
  );
}

import { Link } from "@tanstack/react-router";
import { formatDate } from "../../lib/format.ts";
import type { getAssets } from "../../server/functions/assets.ts";
import { Icon } from "../Icon.tsx";

type Daten = Awaited<ReturnType<typeof getAssets>>;
type Stornierte = Daten["stornierte"];

/** Was im Verzeichnis fehlt: Anlagen, deren Beleg noch auf dem Anlagekonto steht, und Fahrzeuge ohne Antrieb */
export function AnlagenHinweise({ anlagen, stornierte }: { anlagen: Daten["assets"]; stornierte: Stornierte }) {
  const fehlend = stornierte.filter((a) => a.fehlt);
  const ohneAntrieb = anlagen.filter((a) => a.kind === "kfz" && a.antrieb === null && a.disposalDate === null);
  return (
    <>
      {fehlend.map((a) => (
        <div key={a.id} className="banner banner-warn" role="status">
          <Icon name="alert" />
          <span>
            „{a.name}“ ist storniert, ihr Beleg steht aber noch auf dem Anlagekonto. Erfasse sie{" "}
            <Link to="/anlagen/$id" params={{ id: a.id }}>
              neu
            </Link>{" "}
            oder storniere den Beleg.
          </span>
        </div>
      ))}
      {ohneAntrieb.length > 0 && (
        <div className="banner banner-info" role="status">
          <Icon name="info" />
          <span>
            Der Antrieb fehlt bei{" "}
            {ohneAntrieb.map((a, i) => (
              <span key={a.id}>
                {i > 0 && ", "}
                <Link to="/anlagen/$id" params={{ id: a.id }}>
                  {a.name}
                </Link>
              </span>
            ))}
            . Ohne ihn meldet die Anlage AVEÜR kein Elektro- oder Hybridfahrzeug.
          </span>
        </div>
      )}
    </>
  );
}

export function StornierteAnlagen({ stornierte }: { stornierte: Stornierte }) {
  if (stornierte.length === 0) return null;
  return (
    <details className="card">
      <summary>Stornierte Anlagen ({stornierte.length})</summary>
      <ul className="stack" style={{ margin: "12px 0 0", paddingLeft: 20, gap: 6 }}>
        {stornierte.map((a) => (
          <li key={a.id} className="small">
            <Link to="/anlagen/$id" params={{ id: a.id }}>
              {a.name}
            </Link>
            , storniert am {formatDate(a.createdAt)}: {a.reason}
          </li>
        ))}
      </ul>
    </details>
  );
}

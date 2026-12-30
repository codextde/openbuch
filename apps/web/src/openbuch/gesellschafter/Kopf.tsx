import { Link, useNavigate, useRouteContext } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { JahrAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { jahrSchritt, laufendesJahr, naheJahre } from "../../lib/jahre.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";

const REITER = [
  { to: "/gesellschafter", label: "Gesellschafter" },
  { to: "/gesellschafter/kapital", label: "Kapitalkonten" },
  { to: "/gesellschafter/verteilung", label: "Gewinnverteilung" },
  { to: "/gesellschafter/steuern", label: "Steuern" },
] as const;

/** Reiter mit einem Jahr */
type JahrSeite = Exclude<(typeof REITER)[number]["to"], "/gesellschafter">;

/** Kopf und Reiter der Seiten unter Gesellschafter; mit `jahr` steht die Jahreswahl im Kopf */
export function GesellschafterKopf({ jahr, children }: { jahr?: { seite: JahrSeite; year: number }; children?: ReactNode }) {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/gesellschafter")}</div>
          <h1>Gesellschafter</h1>
        </div>
        <div className="actions">
          {children}
          {jahr && <Jahrwahl {...jahr} />}
        </div>
      </div>
      <nav className="tabs" aria-label="Bereiche der Gesellschafter">
        {REITER.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            search={jahr && tab.to !== "/gesellschafter" ? { jahr: jahr.year } : {}}
            className="tab"
            activeOptions={{ exact: true, includeSearch: false }}
            activeProps={{ className: "active" }}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

function Jahrwahl({ seite, year }: { seite: JahrSeite; year: number }) {
  const { wirtschaftsjahr, wirtschaftsjahrBeginn } = useRouteContext({ from: "/_app" });
  const navigate = useNavigate();
  const schritt = (richtung: 1 | -1) => {
    const s = jahrSchritt(year, richtung, wirtschaftsjahr);
    return s ? { label: s.label, link: { to: seite, search: { jahr: s.jahr } } } : null;
  };
  return (
    <Zeitraumwahl label="Jahr wählen" zurueck={schritt(-1)} vor={schritt(1)}>
      <JahrAuswahl
        jahr={year}
        jahre={naheJahre(year, laufendesJahr(wirtschaftsjahrBeginn))}
        wj={wirtschaftsjahr}
        onWahl={(jahr) => void navigate({ to: seite, search: { jahr } })}
      />
    </Zeitraumwahl>
  );
}

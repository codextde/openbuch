import type { ReactNode } from "react";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import { RechtLink } from "../rechte/use-recht.tsx";

const TABS = [
  { to: "/ueberweisungen", label: "Vorbereitet" },
  { to: "/ueberweisungen/erzeugt", label: "Erzeugt" },
  { to: "/ueberweisungen/bank", label: "An die Bank" },
  { to: "/ueberweisungen/vorlagen", label: "Vorlagen" },
  { to: "/ueberweisungen/einstellungen", label: "Einstellungen" },
] as const;

/** Kopf und Reiter der Überweisungen; beide bleiben beim Wechsel stehen */
export function UeberweisungenKopf({ aktion }: { aktion?: ReactNode }) {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/ueberweisungen")}</div>
          <h1>Überweisungen</h1>
        </div>
        {aktion && <div className="actions">{aktion}</div>}
      </div>
      <nav className="tabs" aria-label="Bereiche der Überweisungen">
        {TABS.map((tab) => (
          <RechtLink key={tab.to} to={tab.to} className="tab" activeOptions={{ exact: true, includeSearch: false }} activeProps={{ className: "active" }}>
            {tab.label}
          </RechtLink>
        ))}
      </nav>
    </>
  );
}

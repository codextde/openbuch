import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { menueGruppe } from "../../lib/menue-gruppe.ts";

const REITER = [{ to: "/gesellschafter", label: "Gesellschafter", exact: true }] as const;

/** Kopf und Reiter der Seiten unter Gesellschafter */
export function GesellschafterKopf({ children }: { children?: ReactNode }) {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/gesellschafter")}</div>
          <h1>Gesellschafter</h1>
        </div>
        <div className="actions">{children}</div>
      </div>
      {REITER.length > 1 && (
        <nav className="tabs" aria-label="Bereiche der Gesellschafter">
          {REITER.map((tab) => (
            <Link key={tab.to} to={tab.to} className="tab" activeOptions={{ exact: tab.exact }} activeProps={{ className: "active" }}>
              {tab.label}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

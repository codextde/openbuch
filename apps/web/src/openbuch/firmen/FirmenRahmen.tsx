import { inkOnAccent } from "@haben/core";
import type { ReactNode } from "react";
import { Zugangsmarke } from "../../components/Schriftzug.tsx";
import { produktname } from "../../lib/produktname.ts";
import { useAction } from "../../lib/use-action.ts";

/** Kachel mit dem Anfangsbuchstaben in der Farbe der Firma, wie im Umschalter; der Name steht immer daneben */
export function FirmenKachel({ name, farbe }: { name: string; farbe: string | null }) {
  return (
    <span className="firma-kachel firmen-kachel" style={farbe ? { background: farbe, color: inkOnAccent(farbe) } : undefined} aria-hidden="true">
      {Array.from(name)[0]?.toLocaleUpperCase("de")}
    </span>
  );
}

/** Seiten ohne Firma haben keine Navigation: Marke, Überschrift, Aktionen und Abmelden */
export function FirmenRahmen({ titel, person, aktionen, children }: { titel: string; person: string | null; aktionen?: ReactNode; children: ReactNode }) {
  const { busy, run } = useAction();
  const abmelden = () =>
    run(async () => {
      const { authClient } = await import("../../lib/auth-client.ts");
      await authClient.signOut();
      window.location.assign("/login");
    });
  return (
    <main className="firmen-seite" id="inhalt">
      <div className="firmen-kopf">
        <div className="brand">
          <Zugangsmarke>{produktname()}</Zugangsmarke>
        </div>
        {person && (
          <div className="actions">
            <span className="small muted">{person}</span>
            <button type="button" className="btn btn-sm" onClick={() => void abmelden()} disabled={busy}>
              Abmelden
            </button>
          </div>
        )}
      </div>
      <div className="firmen-titel">
        <h1>{titel}</h1>
        {aktionen}
      </div>
      {children}
    </main>
  );
}

import { isKapitalgesellschaft, type Rechtsform } from "@haben/core";
import { land } from "../../lib/land.ts";
import { RechtLink } from "../rechte/use-recht.tsx";

/** Verweis neben einem Auto des Betriebs: für Inhaber die Wege zur Betriebsstätte, in GmbH, UG und eG der Rechner für den Dienstwagen */
export function WegeLink({ jahr, rechtsform }: { jahr?: number; rechtsform: Rechtsform }) {
  if (!land.entfernungspauschale) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      {isKapitalgesellschaft(rechtsform) ? (
        <>
          Darf jemand das Auto auch privat fahren?{" "}
          <RechtLink to="/arbeitsweg" search={{ dienstwagen: 1 }}>
            Dienstwagen berechnen
          </RechtLink>
        </>
      ) : (
        <>
          Fährst du mit dem Auto auch zur Betriebsstätte?{" "}
          <RechtLink to="/arbeitsweg" search={jahr ? { jahr } : {}}>
            Wege eintragen
          </RechtLink>
        </>
      )}
    </p>
  );
}

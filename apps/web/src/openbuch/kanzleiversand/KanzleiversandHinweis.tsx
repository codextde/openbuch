import { Link } from "@tanstack/react-router";
import { useIstInhaber } from "../rechte/use-recht.tsx";

/** Beim Belegpaket: der Weg zum laufenden Versand, den nur der Inhaber einrichtet */
export function KanzleiversandHinweis() {
  if (!useIstInhaber()) return null;
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Ohne Paket geht es auch:{" "}
      <Link to="/einstellungen" search={{ bereich: "steuerberatung" }}>
        Belege von selbst per E-Mail weitergeben
      </Link>
    </p>
  );
}

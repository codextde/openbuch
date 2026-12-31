import { gewinnermittlungImJahr } from "@haben/core";
import { Link, useRouteContext } from "@tanstack/react-router";
import { laufendesJahr } from "../../lib/jahre.ts";

export type Auswertung =
  | "ueberblick"
  | "bwa"
  | "gewinn"
  | "kostenstellen"
  | "sphaeren"
  | "betriebe"
  | "kunden"
  | "liquiditaet"
  | "offene-posten"
  | "vertraege"
  | "vorpruefung"
  | "planung";

const JA = "ja" as const;

/** Reiter der Auswertungen, auf jeder ihrer Seiten gleich; das gewählte Jahr geht mit, wo die Seite eines hat */
export function AuswertungenReiter({ aktiv, jahr }: { aktiv: Auswertung; jahr?: number }) {
  const { rechtsform, bilanzAbJahr, bilanzEinstieg, wirtschaftsjahrBeginn, sphaeren, betriebe } = useRouteContext({ from: "/_app" });
  const firma = { rechtsform, bilanzAbJahr, bilanzEinstieg };
  const laufend = laufendesJahr(wirtschaftsjahrBeginn);
  const bilanz = gewinnermittlungImJahr(firma, jahr ?? laufend) === "bilanz";
  // Planen lässt sich das letzte, das laufende und das nächste Jahr
  const planjahr = jahr !== undefined && Math.abs(jahr - laufend) <= 1 ? jahr : undefined;
  const reiter = (art: Auswertung) =>
    ({ className: aktiv === art ? "tab active" : "tab", activeOptions: { exact: true }, "aria-current": aktiv === art ? "page" : undefined }) as const;
  return (
    <nav className="tabs" aria-label="Auswertungen">
      <Link to="/auswertungen" search={{ jahr }} {...reiter("ueberblick")}>
        Überblick
      </Link>
      <Link to="/auswertungen/bwa" search={{ jahr }} {...reiter("bwa")}>
        BWA
      </Link>
      <Link to="/auswertungen/gewinn" search={{ jahr }} {...reiter("gewinn")}>
        {bilanz ? "GuV" : "EÜR"}
      </Link>
      <Link to="/auswertungen/offene-posten" {...reiter("offene-posten")}>
        Offene Posten
      </Link>
      <Link to="/auswertungen/liquiditaet" {...reiter("liquiditaet")}>
        Liquidität
      </Link>
      <Link to="/auswertungen/kunden" search={{ jahr }} {...reiter("kunden")}>
        Kunden
      </Link>
      <Link to="/auswertungen/vertraege" {...reiter("vertraege")}>
        Verträge
      </Link>
      <Link to="/auswertungen" search={{ jahr, kostenstellen: JA }} {...reiter("kostenstellen")}>
        Kostenstellen
      </Link>
      {sphaeren && (
        <Link to="/auswertungen" search={{ jahr, sphaeren: JA }} {...reiter("sphaeren")}>
          Sphären
        </Link>
      )}
      {betriebe && (
        <Link to="/auswertungen" search={{ jahr, betriebe: JA }} {...reiter("betriebe")}>
          Betriebe
        </Link>
      )}
      <Link to="/auswertungen/planung" search={{ jahr: planjahr }} {...reiter("planung")}>
        Planung
      </Link>
      <Link to="/auswertungen/vorpruefung" {...reiter("vorpruefung")}>
        Vorprüfung
      </Link>
    </nav>
  );
}

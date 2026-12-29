import { Link, useNavigate } from "@tanstack/react-router";
import { PERSONEN_ARTEN, PERSONEN_TITEL, type PersonenArt } from "../../lib/konten-auswahl.ts";

/* Was „Konten“, die Salden je Kontakt und das Kontenblatt teilen: Umschalter der Ansicht, Dateien und Anzeigeoptionen */

export function DateiKnoepfe({ adresse }: { adresse: (format: "csv" | "pdf") => string }) {
  return (["csv", "pdf"] as const).map((format) => (
    <a key={format} className="btn" href={adresse(format)} download>
      {format.toUpperCase()}
    </a>
  ));
}

/** Sachkonten, Kunden oder Lieferanten; der Zeitraum bleibt beim Wechsel */
export function KontenAnsicht({ jahr, zeitraum, art }: { jahr: number | undefined; zeitraum: string | undefined; art?: PersonenArt }) {
  const klasse = (aktiv: boolean) => ({ className: aktiv ? "chip active" : "chip", "aria-current": aktiv ? ("page" as const) : undefined });
  return (
    <nav aria-label="Sachkonten, Kunden oder Lieferanten" className="chip-row">
      <Link to="/konten" search={{ jahr, zeitraum }} activeOptions={{ exact: true, explicitUndefined: true }} {...klasse(art === undefined)}>
        Sachkonten
      </Link>
      {PERSONEN_ARTEN.map((a) => (
        <Link
          key={a}
          to="/konten/kontakte"
          search={{ jahr, zeitraum, art: a === "kunden" ? undefined : a }}
          activeOptions={{ explicitUndefined: true }}
          {...klasse(art === a)}
        >
          {PERSONEN_TITEL[a]}
        </Link>
      ))}
    </nav>
  );
}

/** Im ganzen Jahr gleichen die kumulierten Zahlen denen des Zeitraums, dann fehlt der Schalter */
export function SaldenOptionen({
  leere,
  kumuliert,
  ganzesJahr,
  leereText,
}: {
  leere: "ja" | undefined;
  kumuliert: "ja" | undefined;
  ganzesJahr: boolean;
  leereText: string;
}) {
  const navigate = useNavigate();
  const setze = (feld: "leere" | "kumuliert", an: boolean) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, [feld]: an ? "ja" : undefined }), resetScroll: false });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px" }}>
      <label className="checkbox">
        <input type="checkbox" checked={leere === "ja"} onChange={(e) => setze("leere", e.target.checked)} />
        {leereText}
      </label>
      {!ganzesJahr && (
        <label className="checkbox">
          <input type="checkbox" checked={kumuliert === "ja"} onChange={(e) => setze("kumuliert", e.target.checked)} />
          Kumuliert ab Jahresbeginn
        </label>
      )}
    </div>
  );
}

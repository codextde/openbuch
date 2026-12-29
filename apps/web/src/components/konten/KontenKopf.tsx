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
  leer,
  kumuliert,
  ganzesJahr,
  leerText,
  nummern,
}: {
  leer: "ja" | undefined;
  kumuliert: "ja" | undefined;
  ganzesJahr: boolean;
  leerText: string;
  /** Nur in einem Jahr aus dem früheren Kontenrahmen: der heutige und ob seine Nummern gezeigt werden */
  nummern?: { rahmen: string; heute: boolean };
}) {
  const navigate = useNavigate();
  const setze = (wahl: { leer?: "ja" } | { kumuliert?: "ja" } | { nummern?: "heute" }) =>
    void navigate({ to: ".", search: (prev) => ({ ...prev, ...wahl }), resetScroll: false });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 20px" }}>
      <label className="checkbox">
        <input type="checkbox" checked={leer === "ja"} onChange={(e) => setze({ leer: e.target.checked ? "ja" : undefined })} />
        {leerText}
      </label>
      {!ganzesJahr && (
        <label className="checkbox">
          <input type="checkbox" checked={kumuliert === "ja"} onChange={(e) => setze({ kumuliert: e.target.checked ? "ja" : undefined })} />
          Kumuliert ab Jahresbeginn
        </label>
      )}
      {nummern && (
        <label className="checkbox">
          <input type="checkbox" checked={nummern.heute} onChange={(e) => setze({ nummern: e.target.checked ? "heute" : undefined })} />
          Nummern des {nummern.rahmen}
        </label>
      )}
    </div>
  );
}

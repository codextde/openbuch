import { formatEuro } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import type { KartenAngabe } from "../../server/modules/zahlungsdienstleister/index.ts";
import { ANDERSHERUM, benannt, ersteWahl, gewaehlterBetrag, nebenzeile, type Richtung, type Stand, standDer, type Wahl } from "./texte.ts";

const ZUERST = 6;
const RICHTUNGEN: { value: Richtung; label: string; name: string }[] = [
  { value: "raus", label: "Raus", name: "Geld ging hinaus" },
  { value: "rein", label: "Rein", name: "Geld kam herein" },
  { value: "aus", label: "Auslassen", name: "Nicht übernehmen" },
];

function Zeile({ z, wahl, gesperrt, onWahl }: { z: KartenAngabe; wahl: Wahl; gesperrt: boolean; onWahl: (w: Wahl) => void }) {
  const mitFeld = z.freierBetrag && (wahl.richtung === "raus" || wahl.richtung === "rein");
  const fehlt = mitFeld && wahl.betrag.trim() !== "" && gewaehlterBetrag(z, wahl) === null;
  return (
    <li style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 16px", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
      <span style={{ display: "flex", flex: "1 1 260px", justifyContent: "space-between", gap: 16, minWidth: 0 }}>
        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
          {z.name || z.text}
          <span className="small muted" style={{ display: "block" }}>
            {nebenzeile(z)}
          </span>
          {z.grund && (
            <span className="small" style={{ display: "block" }}>
              {z.grund}
            </span>
          )}
        </span>
        {z.genannt !== null && (
          <span className="num" style={{ whiteSpace: "nowrap" }}>
            {formatEuro(Math.abs(z.genannt))}
          </span>
        )}
      </span>
      {mitFeld && (
        <Field label={`Betrag in Euro: ${z.name || z.text}`} hideLabel error={fehlt ? "Betrag wie 12,50 eintragen." : undefined} style={{ width: 128 }}>
          {(control) => (
            <input
              {...control}
              className="num"
              inputMode="decimal"
              placeholder="Betrag in €"
              disabled={gesperrt}
              value={wahl.betrag}
              onChange={(e) => onWahl({ ...wahl, betrag: e.target.value })}
            />
          )}
        </Field>
      )}
      <Segmented
        label={`Richtung: ${benannt(z)}`}
        options={RICHTUNGEN}
        value={wahl.richtung}
        onChange={(richtung) => onWahl({ ...wahl, richtung })}
        disabled={gesperrt}
        disabledValues={z.ohneTag ? ["raus", "rein"] : []}
      />
    </li>
  );
}

/** Buchungen untereinander, je Zeile Raus, Rein oder Auslassen, vorbelegt mit dem Vorschlag */
export function KartenEntscheidung({
  zeilen,
  beschriftung,
  darf,
  busy,
  knopf,
  fuss,
  nurGeaendert = false,
  onEntscheiden,
}: {
  zeilen: readonly KartenAngabe[];
  beschriftung: string;
  darf: boolean;
  busy: boolean;
  knopf: string;
  /** Steht unter den Zeilen, etwa ob die Auswahl zum Guthaben passt */
  fuss?: (stand: Stand) => string;
  nurGeaendert?: boolean;
  onEntscheiden: (entscheidungen: Stand["entscheidungen"]) => void;
}) {
  const [alle, setAlle] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<ReadonlyMap<string, Wahl>>(new Map());
  const wahl = (z: KartenAngabe) => gewaehlt.get(z.id) ?? ersteWahl(z);
  const stand = standDer(zeilen, wahl);
  const vorher = new Map(zeilen.map((z) => [z.id, z.vorschlag]));
  const senden = nurGeaendert ? stand.entscheidungen.filter((e) => vorher.get(e.id) !== e.betrag) : stand.entscheidungen;
  const text = fuss?.(stand) ?? "";
  return (
    <>
      <ul aria-label={beschriftung} style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {(alle ? zeilen : zeilen.slice(0, ZUERST)).map((z) => (
          <Zeile key={z.id} z={z} wahl={wahl(z)} gesperrt={busy || !darf} onWahl={(w) => setGewaehlt(new Map([...gewaehlt, [z.id, w]]))} />
        ))}
      </ul>
      {zeilen.length > ZUERST && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} aria-expanded={alle} onClick={() => setAlle(!alle)}>
          {alle ? "Weniger anzeigen" : `Alle ${zeilen.length} anzeigen`}
        </button>
      )}
      <p className="small" role="status" style={{ margin: 0 }}>
        {text}
      </p>
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn btn-primary" disabled={busy || senden.length === 0} onClick={() => onEntscheiden(senden)}>
            {busy ? "Ruft ab …" : knopf}
          </button>
          {zeilen.length > 1 && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setGewaehlt(new Map(zeilen.map((z) => [z.id, { ...wahl(z), richtung: ANDERSHERUM[wahl(z).richtung] }])))}
            >
              Alle umdrehen
            </button>
          )}
        </div>
      )}
    </>
  );
}

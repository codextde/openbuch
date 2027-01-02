import { formatEuro } from "@haben/core";
import { type ReactNode, useState } from "react";
import { nebenzeile } from "./texte.ts";

const ZUERST = 6;

export interface Kartenzeile {
  id: string;
  tag: string | null;
  name: string;
  text: string;
  /** Betrag und was darunter steht, etwa „Geld raus“ */
  betrag: number | null;
  darunter?: string;
}

/** Buchungen eines Kartenanbieters untereinander, am Anfang die neuesten; `vorn` setzt etwa ein Kästchen vor die Zeile */
export function KartenZeilen({
  zeilen,
  beschriftung,
  vorn,
}: {
  zeilen: readonly Kartenzeile[];
  beschriftung: string;
  vorn?: (zeile: Kartenzeile, inhalt: ReactNode) => ReactNode;
}) {
  const [alle, setAlle] = useState(false);
  const inhalt = (z: Kartenzeile) => (
    <span style={{ display: "flex", flex: 1, justifyContent: "space-between", gap: 16, minWidth: 0 }}>
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {z.name || z.text}
        <span className="small muted" style={{ display: "block" }}>
          {nebenzeile(z)}
        </span>
      </span>
      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        {z.betrag !== null && <span className="num">{formatEuro(z.betrag)}</span>}
        {z.darunter && (
          <span className="small muted" style={{ display: "block" }}>
            {z.darunter}
          </span>
        )}
      </span>
    </span>
  );
  return (
    <>
      <ul aria-label={beschriftung} className="stack" style={{ margin: 0, padding: 0, listStyle: "none", gap: 0 }}>
        {(alle ? zeilen : zeilen.slice(0, ZUERST)).map((z) => (
          <li key={z.id} style={{ display: "flex", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
            {vorn ? vorn(z, inhalt(z)) : inhalt(z)}
          </li>
        ))}
      </ul>
      {zeilen.length > ZUERST && (
        <button type="button" className="btn btn-sm" style={{ alignSelf: "flex-start" }} aria-expanded={alle} onClick={() => setAlle(!alle)}>
          {alle ? "Weniger anzeigen" : `Alle ${zeilen.length} anzeigen`}
        </button>
      )}
    </>
  );
}

import type { ReactNode } from "react";

/** Überschrift einer Karte, rechts daneben Zustand oder Knopf */
export function KartenKopf({ id, titel, children }: { id: string; titel: string; children?: ReactNode }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
      <h2 id={id} style={{ margin: 0 }}>
        {titel}
      </h2>
      {children}
    </div>
  );
}

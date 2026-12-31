import { germanDay } from "@haben/core";
import { useState } from "react";
import type { PfaendungStand } from "../../server/modules/lohn/index.ts";
import { formatDate } from "../../lib/format.ts";
import { AddButton } from "../AddButton.tsx";
import { erklaerenBis, pfaendungText, pfaendungTitel } from "./pfaendung.ts";
import { PfaendungDialog } from "./PfaendungDialog.tsx";

/** Pfändungen, Abtretungen und Insolvenz einer Person mit dem Stand (docs/lohn-pfaendung.md); `monat` ist der erste offene Lohn */
export function Pfaendungen({ person, pfaendungen, monat }: { person: { id: string; name: string }; pfaendungen: readonly PfaendungStand[]; monat: string }) {
  const [offen, setOffen] = useState<{ pfaendung: PfaendungStand | null } | null>(null);
  const heute = germanDay(new Date());
  return (
    <section className="card stack" aria-labelledby="pfaendungen-heading" id="pfaendungen">
      <h2 id="pfaendungen-heading" style={{ margin: 0 }}>
        Pfändungen
      </h2>
      {pfaendungen.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Kommt ein Pfändungsbeschluss oder eine Lohnabtretung, trag sie hier ein. OpenBuch rechnet dann jeden Monat, was an den Gläubiger geht.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {pfaendungen.map((p) => {
            const frist = erklaerenBis(p);
            return (
              <li key={p.id}>
                <div>
                  <strong>{pfaendungTitel(p)}</strong>
                  <p className="small">{pfaendungText(p)}</p>
                  {frist && (
                    <p className="small">
                      {frist < heute ? "Die Erklärung an den Gläubiger war fällig bis " : "Erklärung an den Gläubiger bis "}
                      {formatDate(frist)} (§ 840 ZPO).
                    </p>
                  )}
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ pfaendung: p })}>
                  Ändern<span className="visually-hidden">: {pfaendungTitel(p)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="actions">
        <AddButton flush onClick={() => setOffen({ pfaendung: null })}>
          Pfändung eintragen
        </AddButton>
      </div>
      {offen && (
        <PfaendungDialog
          key={offen.pfaendung?.id ?? "neu"}
          person={person}
          pfaendung={offen.pfaendung}
          andere={pfaendungen.filter((p) => p.id !== offen.pfaendung?.id)}
          monat={monat}
          onClose={() => setOffen(null)}
        />
      )}
    </section>
  );
}

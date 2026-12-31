import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { getSvMeldeportal } from "../../server/functions/sv-meldungen.ts";
import { AddButton } from "../AddButton.tsx";
import { ANLASS_ARTEN, anlassText } from "./anlass.ts";
import { type Anlass, AnlassDialog } from "./AnlassDialog.tsx";

/** Was OpenBuch aus Stammdaten und Abrechnungen nicht wissen kann: Elternzeit, Krankengeld, Freistellung, Entsendung */
export function Anlaesse({ data }: { data: Awaited<ReturnType<typeof getSvMeldeportal>> }) {
  const [offen, setOffen] = useState<{ anlass: Anlass | null } | null>(null);
  const name = (id: string) => data.mitarbeiter.find((m) => m.id === id)?.name ?? "";
  return (
    <section className="card stack" aria-labelledby="anlaesse-heading">
      <h2 id="anlaesse-heading" style={{ margin: 0 }}>
        Elternzeit, Krankengeld, Ausland
      </h2>
      {data.anlaesse.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Nichts eingetragen für {data.name}. Beginn, Ende und Wechsel der Kasse erkennt OpenBuch selbst, Krankheit und Elternzeit aus den Abwesenheiten; alles
          andere trägst du hier ein.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {data.anlaesse.map((a) => (
            <li key={a.id}>
              <div>
                <strong>{name(a.employeeId)}</strong>
                <p className="small">
                  {ANLASS_ARTEN[a.art].name}: {anlassText(a)}
                </p>
              </div>
              {a.abwesenheitId ? (
                <Link to="/lohn/abwesenheiten/$id" params={{ id: a.employeeId }} className="btn btn-ghost btn-sm">
                  Abwesenheit<span className="visually-hidden">: {name(a.employeeId)}</span>
                </Link>
              ) : a.endeId ? (
                <Link to="/lohn/ende" className="btn btn-ghost btn-sm">
                  Lohn beenden<span className="visually-hidden">: {name(a.employeeId)}</span>
                </Link>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ anlass: a })}>
                  Ändern<span className="visually-hidden">: {name(a.employeeId)}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddButton flush onClick={() => setOffen({ anlass: null })}>
        Anlass eintragen
      </AddButton>
      {offen && <AnlassDialog key={offen.anlass?.id ?? "neu"} mitarbeiter={data.mitarbeiter} anlass={offen.anlass} onClose={() => setOffen(null)} />}
    </section>
  );
}

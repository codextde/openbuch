import { currentMonth, formatEuro, kalenderjahr } from "@haben/core";
import { useState } from "react";
import { formatMonthValue } from "../../lib/month-picker.ts";
import { AddButton } from "../AddButton.tsx";
import { type Vortrag, type VortragPerson, vortragTitel } from "./vortrag.ts";
import { VorarbeitgeberDialog, VortragDialog } from "./VortragDialog.tsx";

/** Vorgetragene Werte einer Person: aus dem bisherigen Programm und von früheren Arbeitgebern */
export function Vortraege({ person, vortraege }: { person: VortragPerson; vortraege: readonly Vortrag[] }) {
  const [offen, setOffen] = useState<{ art: Vortrag["art"]; vortrag: Vortrag | null } | null>(null);
  const { year, month } = currentMonth();
  const zuletzt = month === 1 ? formatMonthValue(year - 1, 12) : formatMonthValue(year, month - 1);
  const eintrittsjahr = kalenderjahr(person.eintritt);
  const ohneVorarbeitgeber = person.art !== "minijob" && !vortraege.some((v) => v.art === "vorarbeitgeber" && v.jahr === eintrittsjahr);
  const schliessen = () => setOffen(null);
  return (
    <section className="card stack" aria-labelledby="vortraege-heading" id="vortraege">
      <h2 id="vortraege-heading" style={{ margin: 0 }}>
        Vorträge
      </h2>
      {vortraege.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          Nur nötig, wenn im Eintrittsjahr oder beim Umstieg ein anderes Programm oder ein anderer Arbeitgeber Lohn abgerechnet hat.
        </p>
      ) : (
        <ul className="lohn-verlauf">
          {vortraege.map((v) => (
            <li key={v.id}>
              <div>
                <strong>{vortragTitel(v)}</strong>
                <p className="small">
                  {v.werte.arbeitslohn > 0 || v.art === "vorarbeitgeber"
                    ? `Bruttoarbeitslohn ${formatEuro(v.werte.arbeitslohn)}`
                    : "Werte zur Sozialversicherung"}
                  {v.art === "system" &&
                    v.bisMonat !== 12 &&
                    person.art !== "minijob" &&
                    (v.bescheinigung === "gemeinsam" ? ", eine Bescheinigung" : ", zwei Bescheinigungen")}
                </p>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ art: v.art, vortrag: v })}>
                Ändern<span className="visually-hidden">: {vortragTitel(v)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="actions" style={{ flexWrap: "wrap" }}>
        <AddButton flush onClick={() => setOffen({ art: "system", vortrag: null })}>
          Werte aus dem bisherigen Programm
        </AddButton>
        {ohneVorarbeitgeber && (
          <AddButton flush onClick={() => setOffen({ art: "vorarbeitgeber", vortrag: null })}>
            {`Früherer Arbeitgeber ${eintrittsjahr}`}
          </AddButton>
        )}
      </div>
      {offen?.art === "system" && (
        <VortragDialog
          key={offen.vortrag?.id ?? "neu"}
          person={person}
          vortrag={offen.vortrag}
          monat={[zuletzt, person.eintritt.slice(0, 7)].sort().at(-1)!}
          onClose={schliessen}
        />
      )}
      {offen?.art === "vorarbeitgeber" && (
        <VorarbeitgeberDialog
          key={offen.vortrag?.id ?? "neu"}
          person={person}
          vortrag={offen.vortrag}
          jahr={offen.vortrag?.jahr ?? eintrittsjahr}
          onClose={schliessen}
        />
      )}
    </section>
  );
}

import { istStundenlohn } from "@haben/core";
import { useId, useState } from "react";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import { AddButton } from "../AddButton.tsx";
import { type Bezug, bezugText, type Lohnart } from "./bezug.ts";
import { BezugDialog, type BezugPerson } from "./BezugDialog.tsx";

/** Bezüge und Abzüge einer Person: die eines Monats auf der Lohnseite, alle auf ihrer eigenen */
export function Bezuege({
  person,
  arten,
  bezuege,
  monat,
  gesperrt = false,
  mitMonat = false,
}: {
  person: BezugPerson;
  arten: readonly Lohnart[];
  bezuege: readonly Bezug[];
  monat: string;
  /** Der Monat ist festgeschrieben */
  gesperrt?: boolean;
  /** Den Beginn nennen */
  mitMonat?: boolean;
}) {
  const headingId = useId();
  const [offen, setOffen] = useState<{ bezug: Bezug | null; lohnart: string } | null>(null);
  const stundenFehlen = person.stundenlohn !== null && !bezuege.some((b) => istStundenlohn(b.lohnart));
  if (gesperrt && bezuege.length === 0) return null;
  const artVon = (key: string) => arten.find((a) => a.key === key);
  return (
    <div className="stack" style={{ gap: 8 }} role="group" aria-labelledby={headingId}>
      <h3 id={headingId} style={{ margin: 0 }}>
        Bezüge und Abzüge
      </h3>
      {bezuege.length > 0 && (
        <ul className="lohn-verlauf">
          {bezuege.map((b) => {
            const art = artVon(b.lohnart);
            const name = b.bezeichnung || art?.name || "Unbekannte Lohnart";
            return (
              <li key={b.id}>
                <div>
                  <strong>{name}</strong>
                  <p className="small">
                    {mitMonat && `${b.intervall === "einmal" ? "" : "Ab "}${formatMonthLabel(b.von.slice(0, 7))}: `}
                    {bezugText(b, art, person)}
                  </p>
                </div>
                {!gesperrt && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ bezug: b, lohnart: b.lohnart })}>
                    Ändern<span className="visually-hidden">: {name}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!gesperrt && (
        <AddButton flush onClick={() => setOffen({ bezug: null, lohnart: stundenFehlen ? "stunden" : "" })}>
          {stundenFehlen && !mitMonat ? "Stunden eintragen" : "Bezug oder Abzug hinzufügen"}
        </AddButton>
      )}
      {offen && (
        <BezugDialog
          key={offen.bezug?.id ?? "neu"}
          person={person}
          arten={arten}
          bezug={offen.bezug}
          lohnart={offen.lohnart}
          monat={monat}
          monatWaehlbar={mitMonat}
          onClose={() => setOffen(null)}
        />
      )}
    </div>
  );
}

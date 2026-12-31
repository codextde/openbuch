import { type Blatt, SCHRIFT_BEREICHE, type SchriftBereich, type SchriftSchnitt, schriftGroessen } from "@haben/core";
import { Select } from "../../components/Select.tsx";
import { Gruppe, vorgabeFuer, weichtAb } from "./Gruppe.tsx";

const BEREICHE: Record<SchriftBereich, string> = {
  sender: "Absenderzeile",
  recipient: "Empfänger",
  meta: "Angaben zum Beleg",
  heading: "Überschrift",
  text: "Text",
  table: "Tabelle",
  tableHeader: "Tabellenkopf",
  itemTitle: "Bezeichnung",
  totals: "Summen",
  footer: "Fußzeile",
};

/** Eine Mahnung hat eine Tabelle, aber keine Positionen mit Bezeichnung */
const NUR_POSITIONEN: ReadonlySet<SchriftBereich> = new Set(["itemTitle"]);

const SCHNITTE: { value: SchriftSchnitt; label: string }[] = [
  { value: "layout", label: "Wie im Layout" },
  { value: "normal", label: "Normal" },
  { value: "fett", label: "Halbfett" },
];

const FELDER = ["schrift"] as const satisfies readonly (keyof Blatt)[];

/** Eigene Größe und eigener Schnitt je Bereich des Blatts */
export function SchriftFelder({ blatt, positions, onChange }: { blatt: Blatt; positions: boolean; onChange: (teil: Partial<Blatt>) => void }) {
  const aendern = (bereich: SchriftBereich, teil: Partial<Blatt["schrift"][SchriftBereich]>) =>
    onChange({ schrift: { ...blatt.schrift, [bereich]: { ...blatt.schrift[bereich], ...teil } } });
  return (
    <Gruppe titel="Schriftgrößen" geaendert={weichtAb(blatt, FELDER)} onReset={() => onChange(vorgabeFuer(FELDER))}>
      <div className="schrift-bereiche">
        {SCHRIFT_BEREICHE.filter((bereich) => positions || !NUR_POSITIONEN.has(bereich)).map((bereich) => (
          <div key={bereich} role="group" aria-label={BEREICHE[bereich]}>
            <span aria-hidden="true">{BEREICHE[bereich]}</span>
            <Select
              label={`${BEREICHE[bereich]}: Größe`}
              value={String(blatt.schrift[bereich].groesse)}
              options={schriftGroessen(bereich).map((groesse) => ({ value: String(groesse), label: `${groesse}\u00a0%` }))}
              onChange={(groesse) => aendern(bereich, { groesse: Number(groesse) })}
            />
            <Select
              label={`${BEREICHE[bereich]}: Schnitt`}
              value={blatt.schrift[bereich].schnitt}
              options={SCHNITTE}
              onChange={(schnitt) => aendern(bereich, { schnitt: schnitt as SchriftSchnitt })}
            />
          </div>
        ))}
      </div>
      <p className="small muted">
        In Prozent der Größe im Layout. Tabellenkopf{positions && " und Bezeichnung"} wachsen mit der Tabelle, ihre eigene Größe kommt dazu.
      </p>
    </Gruppe>
  );
}

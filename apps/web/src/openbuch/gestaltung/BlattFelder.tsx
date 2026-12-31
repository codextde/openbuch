import type { Blatt, Seitenzahl } from "@haben/core";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { layoutHint, LayoutHintText, layoutHintId, type LayoutHints } from "../../components/LayoutHint.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { AnschriftFelder } from "./AnschriftFelder.tsx";
import type { BlattFelderProps } from "./BlattZahlFeld.tsx";
import { Gruppe, vorgabeFuer, weichtAb } from "./Gruppe.tsx";
import { SchriftFelder } from "./SchriftFelder.tsx";
import { SpaltenFelder } from "./SpaltenFelder.tsx";

const FOLGESEITEN = [
  { key: "folgekopf", label: "Belegart, Nummer und Kunde oben auf jeder Folgeseite", positions: false },
  { key: "uebertrag", label: "Übertrag, wenn die Positionen auf der nächsten Seite weitergehen", positions: true },
  { key: "zusammenhalten", label: "Eine Position nicht auf zwei Seiten verteilen", positions: true },
] as const;

const SEITENZAHLEN: { value: Seitenzahl; label: string; name: string }[] = [
  { value: "rechts", label: "Rechts", name: "Unten rechts" },
  { value: "mitte", label: "Mitte", name: "Unten in der Mitte" },
  { value: "aus", label: "Ohne", name: "Ohne Seitenzahl" },
];

const FOLGE_FELDER = ["folgekopf", "uebertrag", "zusammenhalten", "seitenzahl"] as const satisfies readonly (keyof Blatt)[];

/** Feinheiten des Blatts: Folgeseiten, Spalten, Schriftgrößen, Absender und Anschrift; in den Einstellungen und neben der Vorschau */
export function BlattFelder({
  positions = true,
  hints,
  eigeneFusszeile = false,
  ...felder
}: BlattFelderProps & {
  positions?: boolean;
  hints?: LayoutHints | undefined;
  /** Eigene Fußzeile an: Sie bestimmt selbst, ob die Anschrift darin steht */
  eigeneFusszeile?: boolean;
}) {
  const { blatt, onChange } = felder;
  const [hinweis, spaltenHinweis] = [layoutHint(hints, "blatt"), layoutHint(hints, "tableColumns")];
  return (
    <>
      <Gruppe
        titel="Folgeseiten"
        geaendert={weichtAb(blatt, FOLGE_FELDER)}
        onReset={() => onChange(vorgabeFuer(FOLGE_FELDER))}
        describedBy={layoutHintId("blatt", hinweis)}
      >
        {FOLGESEITEN.filter((schalter) => positions || !schalter.positions).map(({ key, label }) => (
          <label key={key} className="checkbox">
            <input type="checkbox" checked={blatt[key]} onChange={(event) => onChange({ [key]: event.target.checked })} />
            {label}
          </label>
        ))}
        <FieldGroup label="Seitenzahl" className="blatt-seitenzahl" hint="Ab zwei Seiten.">
          <Segmented label="Seitenzahl" options={SEITENZAHLEN} value={blatt.seitenzahl} onChange={(seitenzahl) => onChange({ seitenzahl })} />
        </FieldGroup>
        <LayoutHintText option="blatt" hint={hinweis} />
      </Gruppe>
      {positions && <SpaltenFelder blatt={blatt} onChange={onChange} />}
      {positions && <LayoutHintText option="tableColumns" hint={spaltenHinweis} />}
      <SchriftFelder blatt={blatt} positions={positions} onChange={onChange} />
      <AnschriftFelder {...felder} eigeneFusszeile={eigeneFusszeile} />
    </>
  );
}

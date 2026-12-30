import { useId } from "react";
import { type Blatt, SCHRIFT_BEREICHE, SCHRIFT_GROESSEN, type SchriftBereich, type SchriftSchnitt, type Seitenzahl, stehtImFenster } from "@haben/core";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { layoutHint, LayoutHintText, layoutHintId, type LayoutHints } from "../../components/LayoutHint.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { Select } from "../../components/Select.tsx";
import { type BlattFelderProps, BlattZahlFeld } from "./BlattZahlFeld.tsx";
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

const BEREICHE: Record<SchriftBereich, string> = { text: "Text", heading: "Überschrift", table: "Tabelle", totals: "Summen" };

const GROESSEN = SCHRIFT_GROESSEN.map((groesse) => ({ value: String(groesse), label: `${groesse}\u00a0%` }));

const SCHNITTE: { value: SchriftSchnitt; label: string }[] = [
  { value: "layout", label: "Wie im Layout" },
  { value: "normal", label: "Normal" },
  { value: "fett", label: "Halbfett" },
];

/** Feinheiten des Blatts: Folgeseiten, Spalten, Schriftgrößen und die Stelle der Anschrift; in den Einstellungen und neben der Vorschau */
export function BlattFelder({ positions = true, hints, ...felder }: BlattFelderProps & { positions?: boolean; hints?: LayoutHints | undefined }) {
  const { blatt, onChange } = felder;
  const id = useId();
  const [hinweis, spaltenHinweis] = [layoutHint(hints, "blatt"), layoutHint(hints, "tableColumns")];
  const aendereSchrift = (bereich: SchriftBereich, teil: Partial<Blatt["schrift"][SchriftBereich]>) =>
    onChange({ schrift: { ...blatt.schrift, [bereich]: { ...blatt.schrift[bereich], ...teil } } });
  const imFenster = stehtImFenster(blatt);
  return (
    <>
      <section aria-describedby={layoutHintId("blatt", hinweis)}>
        <h3>Folgeseiten</h3>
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
      </section>
      {positions && <SpaltenFelder blatt={blatt} onChange={onChange} />}
      {positions && <LayoutHintText option="tableColumns" hint={spaltenHinweis} />}
      <section>
        <h3>Schriftgrößen</h3>
        <div className="schrift-bereiche">
          {SCHRIFT_BEREICHE.map((bereich) => (
            <div key={bereich} role="group" aria-label={BEREICHE[bereich]}>
              <span aria-hidden="true">{BEREICHE[bereich]}</span>
              <Select
                label={`${BEREICHE[bereich]}: Größe`}
                value={String(blatt.schrift[bereich].groesse)}
                options={GROESSEN}
                onChange={(groesse) => aendereSchrift(bereich, { groesse: Number(groesse) })}
              />
              <Select
                label={`${BEREICHE[bereich]}: Schnitt`}
                value={blatt.schrift[bereich].schnitt}
                options={SCHNITTE}
                onChange={(schnitt) => aendereSchrift(bereich, { schnitt: schnitt as SchriftSchnitt })}
              />
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3>Anschrift</h3>
        <div className="rand-felder-paar">
          <BlattZahlFeld {...felder} feld="anschriftLinks" label="Von links" describedBy={`${id}-fenster`} />
          <BlattZahlFeld {...felder} feld="anschriftOben" label="Von oben" describedBy={`${id}-fenster`} />
        </div>
        <div id={`${id}-fenster`} aria-live="polite">
          {!imFenster && <p className="banner banner-warn">So steht die Anschrift nicht mehr ganz im Fenster eines Umschlags nach DIN 5008, Form B.</p>}
        </div>
      </section>
    </>
  );
}

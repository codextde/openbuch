import { cashBookTotals, formatEuro, type Rechtsform } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import { artDerZeile, type Kassenzeile, type KassenFilter, OHNE_FILTER } from "./-kasse-filter.ts";

/** Suche und Filter über der Liste; was sie zeigt, steht mit Summe daneben */
export function Filterleiste({
  zeilen,
  gezeigt,
  filter,
  rechtsform,
  onChange,
}: {
  zeilen: readonly Kassenzeile[];
  gezeigt: readonly Kassenzeile[];
  filter: KassenFilter;
  rechtsform: Rechtsform;
  onChange: (filter: KassenFilter) => void;
}) {
  const setze = (teil: Partial<KassenFilter>) => onChange({ ...filter, ...teil });
  const arten = [...new Set(zeilen.map((z) => artDerZeile(z, rechtsform)))].sort((a, b) => a.localeCompare(b, "de"));
  const aktiv = gezeigt.length !== zeilen.length;
  const summen = cashBookTotals(gezeigt);
  return (
    <div className="kasse-filter" role="search" aria-label="Kassenbuch durchsuchen">
      <Field label="Suchen" hideLabel>
        {(control) => (
          <input {...control} type="search" placeholder="Text, Betrag oder Nummer" value={filter.suche} onChange={(e) => setze({ suche: e.target.value })} />
        )}
      </Field>
      <Field label="Einnahmen oder Ausgaben" hideLabel>
        {(control) => (
          <select {...control} value={filter.richtung} onChange={(e) => setze({ richtung: e.target.value as KassenFilter["richtung"] })}>
            <option value="">Ein- und Ausgänge</option>
            <option value="einnahmen">Nur Eingänge</option>
            <option value="ausgaben">Nur Ausgänge</option>
          </select>
        )}
      </Field>
      <Field label="Mit oder ohne Beleg" hideLabel>
        {(control) => (
          <select {...control} value={filter.nachweis} onChange={(e) => setze({ nachweis: e.target.value as KassenFilter["nachweis"] })}>
            <option value="">Mit und ohne Beleg</option>
            <option value="mit">Nur mit Beleg</option>
            <option value="ohne">Nur ohne Beleg</option>
          </select>
        )}
      </Field>
      <Field label="Art der Zeile" hideLabel>
        {(control) => (
          <select {...control} value={filter.art} onChange={(e) => setze({ art: e.target.value })}>
            <option value="">Alle Arten</option>
            {arten.map((art) => (
              <option key={art}>{art}</option>
            ))}
          </select>
        )}
      </Field>
      <label className="checkbox small">
        <input type="checkbox" checked={filter.storniertes} onChange={(e) => setze({ storniertes: e.target.checked })} />
        <span>Storniertes zeigen</span>
      </label>
      {aktiv && (
        <p className="small muted" role="status">
          {gezeigt.length} von {zeilen.length} Einträgen, +{formatEuro(summen.income)} / −{formatEuro(summen.expense)}.{" "}
          <button type="button" className="link-button" onClick={() => onChange(OHNE_FILTER)}>
            Alle zeigen
          </button>
        </p>
      )}
    </div>
  );
}

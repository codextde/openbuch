import { MONTHS } from "@haben/core";
import { Field } from "../Field.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../ListenFilter.tsx";
import { Select, type SelectOption } from "../Select.tsx";
import { type Filter, FILTER_GRUPPEN, type FilterWechsel, type Stand, zipFilter } from "./akte.ts";

/** Filter über der Akte: Suche, Person, Art, Jahr und darin der Monat */
export function AkteFilter({ stand, filter, setze }: { stand: Stand; filter: Filter; setze: (neu: FilterWechsel) => void }) {
  const [suche, setSuche] = useTextInAdresse(filter.suche, (wert) => setze({ suche: wert }));
  const [jahr = "", monat = ""] = (filter.zeit ?? "").split("-");
  const auswahl = (name: string, value: string, options: SelectOption[], wert: (value: string) => void) => (
    <Field label={name} hideLabel className="filter-halb">
      {(control) => <Select {...control} value={value} options={options} onChange={wert} />}
    </Field>
  );
  return (
    <FilterLeiste
      label="Personalakte filtern"
      zaehler={zaehlerText(stand.anzahl, stand.anzahl, ["Dokument", "Dokumente"])}
      aktion={
        stand.anzahl > 0 && !filter.papierkorb ? (
          <a className="btn btn-sm filter-zip" href={zipFilter(filter)} download>
            Als ZIP herunterladen ({stand.anzahl})
          </a>
        ) : undefined
      }
    >
      <FilterSuche label="Suche" placeholder="Suchen: Name, Art, Bezeichnung" value={suche} onChange={setSuche} maxLength={200} />
      {auswahl(
        "Person",
        filter.person ?? "",
        [{ value: "", label: "Alle Personen" }, ...stand.personen.map((p) => ({ value: p.id, label: p.name }))],
        (person) => setze({ person: person || undefined }),
      )}
      <Field label="Art" hideLabel className="filter-halb">
        {(control) => <Select {...control} value={filter.art ?? ""} groups={FILTER_GRUPPEN} onChange={(art) => setze({ art: art || undefined })} />}
      </Field>
      {auswahl("Jahr", jahr, [{ value: "", label: "Alle Jahre" }, ...stand.jahre.map((j) => ({ value: j, label: j }))], (wert) =>
        setze({ zeit: wert || undefined }),
      )}
      {jahr &&
        auswahl(
          "Monat",
          monat,
          [{ value: "", label: "Ganzes Jahr" }, ...MONTHS.map((name, i) => ({ value: String(i + 1).padStart(2, "0"), label: name }))],
          (wert) => setze({ zeit: wert ? `${jahr}-${wert}` : jahr }),
        )}
    </FilterLeiste>
  );
}

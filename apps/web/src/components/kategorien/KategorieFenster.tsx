import { EINNAHME_KATEGORIEN, EXPENSE_CATEGORIES, KATEGORIE_HILFE, type EinnahmeKategorie, type ExpenseCategory } from "@haben/core";
import { useEffect, useId, useState } from "react";
import { searchOptions } from "../../lib/combobox.ts";
import { getEuerZeilen } from "../../server/functions/kategorien.ts";
import type { CategoryChoice } from "../CategoryCombobox.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { Icon } from "../Icon.tsx";
import { kategorieSuchfelder } from "./suche.ts";

const istAusgabe = (value: string): value is ExpenseCategory => Object.hasOwn(KATEGORIE_HILFE, value);
const istEinnahme = (value: string): value is EinnahmeKategorie => Object.hasOwn(EINNAHME_KATEGORIEN, value);

const satz = (value: string) => (istAusgabe(value) ? KATEGORIE_HILFE[value].was : istEinnahme(value) ? EINNAHME_KATEGORIEN[value].hint : "");

/** Konto in beiden Kontenrahmen; beim Anlagegut hängt es an der Art der Anlage */
const konten = (value: string) => {
  if (!istAusgabe(value)) return null;
  if (value === "anlage") return "Anlagekonto je Art";
  return `SKR03 ${EXPENSE_CATEGORIES[value].SKR03} · SKR04 ${EXPENSE_CATEGORIES[value].SKR04}`;
};

/**
 * Alle Kategorien mit Erklärung, nach Gruppen und durchsuchbar; „Übernehmen“ setzt die Kategorie in das Feld, aus dem das
 * Fenster geöffnet wurde. Zeigt nur, was dort wählbar ist; eigene Konten stehen in der Auswahl des Feldes.
 */
export function KategorieFenster({
  categories,
  value,
  gruppe,
  onClose,
  onChoose,
}: {
  categories: readonly CategoryChoice[];
  value: string;
  gruppe: (value: string) => string;
  onClose: () => void;
  onChoose: (value: string) => void;
}) {
  const [suche, setSuche] = useState("");
  const [offen, setOffen] = useState(istAusgabe(value) || istEinnahme(value) ? value : "");
  const eintraege = categories.filter((c) => !c.eingerueckt && (istAusgabe(c.value) || istEinnahme(c.value)));
  const treffer = searchOptions(eintraege, suche, (c) => [...kategorieSuchfelder(c.label, gruppe(c.value), c.value), satz(c.value)], eintraege.length).hits;
  const gruppen = [...new Set(treffer.map((c) => gruppe(c.value)))];
  const [euer, setEuer] = useState<Awaited<ReturnType<typeof getEuerZeilen>>>({});
  useEffect(() => {
    // Ohne Verbindung fehlt nur die Zeile der Anlage EÜR
    void getEuerZeilen().then(setEuer, () => {});
  }, []);
  return (
    <FormDialog title="Alle Kategorien" open onClose={onClose}>
      <form
        className="kategorie-fenster"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (treffer[0]) setOffen(treffer[0].value);
        }}
      >
        <Field label="Kategorien durchsuchen">
          {(control) => (
            <input
              {...control}
              type="search"
              placeholder="Stichwort, Anbieter oder Konto, etwa Benzin"
              autoComplete="off"
              value={suche}
              onChange={(event) => setSuche(event.target.value)}
            />
          )}
        </Field>
        <p role="status" className="visually-hidden">
          {suche && `${treffer.length} Treffer`}
        </p>
        <div className="kategorie-liste">
          {treffer.length === 0 && <p className="muted">Keine Kategorie passt zu „{suche}“. Such nach einem anderen Wort für die Ausgabe.</p>}
          {gruppen.map((titel) => (
            <section key={titel}>
              <h3>{titel}</h3>
              <ul>
                {treffer
                  .filter((c) => gruppe(c.value) === titel)
                  .map((c) => (
                    <Eintrag
                      key={c.value}
                      choice={c}
                      gewaehlt={c.value === value}
                      offen={c.value === offen}
                      euerZeile={euer[c.value]}
                      onToggle={() => setOffen(c.value === offen ? "" : c.value)}
                      onChoose={() => onChoose(c.value)}
                    />
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="actions">
          <span className="small kategorie-dateien">
            Liste als <a href="/api/kategorien/pdf">PDF</a> oder <a href="/api/kategorien/csv">CSV</a>
          </span>
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

function Eintrag(props: {
  choice: CategoryChoice;
  gewaehlt: boolean;
  offen: boolean;
  euerZeile: string | undefined;
  onToggle: () => void;
  onChoose: () => void;
}) {
  const { choice, gewaehlt, offen, euerZeile, onToggle, onChoose } = props;
  const id = useId();
  const hilfe = istAusgabe(choice.value) ? KATEGORIE_HILFE[choice.value] : null;
  return (
    <li className="kategorie-eintrag">
      <button type="button" className="kategorie-kopf" aria-expanded={offen} aria-controls={offen ? id : undefined} onClick={onToggle}>
        <Icon name={offen ? "chevron-down" : "chevron-right"} size={16} />
        <span>
          <span className="kategorie-name">{choice.label}</span>
          <span className="small muted">{satz(choice.value)}</span>
        </span>
      </button>
      {offen && (
        <div id={id} className="kategorie-mehr">
          {hilfe && (
            <dl className="small">
              <dt>Beispiele</dt>
              <dd>{hilfe.beispiele.join("; ")}</dd>
              {hilfe.nicht && (
                <>
                  <dt>Gehört woandershin</dt>
                  <dd>{hilfe.nicht}</dd>
                </>
              )}
              <dt>Umsatzsteuer</dt>
              <dd>{hilfe.ust}</dd>
              <dt>Konto</dt>
              <dd>{konten(choice.value)}</dd>
              {euerZeile && (
                <>
                  <dt>Anlage EÜR</dt>
                  <dd>{euerZeile}</dd>
                </>
              )}
            </dl>
          )}
          <button type="button" className="btn btn-sm" aria-label={`${choice.label} übernehmen`} onClick={onChoose}>
            {gewaehlt ? "Behalten" : "Übernehmen"}
          </button>
        </div>
      )}
    </li>
  );
}

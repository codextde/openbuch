import { lazy, Suspense, useState } from "react";
import { searchOptions } from "../lib/combobox.ts";
import { Combobox } from "./Combobox.tsx";
import type { FieldControlProps } from "./Field.tsx";
import { gruppeVon, kategorieRang } from "./KategorieGruppen.ts";
import { kategorieSuchfelder } from "./kategorien/suche.ts";

// Mit den Erklärungen aller Kategorien; geladen erst, wenn jemand das Fenster öffnet
const ladeFenster = () => import("./kategorien/KategorieFenster.tsx");
const KategorieFenster = lazy(() => ladeFenster().then((modul) => ({ default: modul.KategorieFenster })));

export interface CategoryChoice {
  value: string;
  label: string;
  /** Eingerückt unter dem Eintrag davor, etwa ein eigenes Konto unter seiner Kategorie (#270) */
  eingerueckt?: boolean;
}

/**
 * Kategorie suchen und wählen, statt in einer langen Liste zu blättern. Wer die Eingabe stehen lässt, ohne zu wählen,
 * behält die bisherige Kategorie; ein geleertes Feld nimmt sie beim Verlassen oder bei Enter weg (onChoose mit leerem
 * Wert). Bei Enter, weil das Formular sonst die alte Kategorie speicherte, die nicht mehr im Feld steht; nicht schon beim
 * Leeren, denn wer danach dieselbe wieder wählt, behielte sonst Konto und Privatanteil nicht.
 */
export function CategoryCombobox({
  categories,
  value,
  onChoose,
  required = false,
  gruppe = gruppeVon,
  sortieren = true,
  ...control
}: FieldControlProps & {
  /** Zugänglicher Name ohne Feldnamen darüber, etwa in einer Zeile der Positionen */
  label?: string;
  categories: CategoryChoice[];
  value: string;
  onChoose: (value: string) => void;
  required?: boolean;
  /** Gruppe einer Kategorie; Vorgabe sind die Gruppen der Ausgaben, „Direkt buchen“ führt zusätzlich die Einnahmen */
  gruppe?: (value: string) => string;
  /** Nach den Gruppen sortieren; false lässt die Reihenfolge der Liste, wo sie schon feststeht */
  sortieren?: boolean;
}) {
  /** Was gerade getippt ist; null = es steht die gewählte Kategorie im Feld */
  const [query, setQuery] = useState<string | null>(null);
  const [fenster, setFenster] = useState(false);
  const [ladefehler, setLadefehler] = useState(false);
  const chosen = categories.find((c) => c.value === value);
  // Reihenfolge wie im bisherigen Auswahlfeld mit Gruppen (#1253)
  const sorted = sortieren ? [...categories].sort((a, b) => kategorieRang(a.value) - kategorieRang(b.value)) : categories;

  /** Erst laden, dann zeigen: Nach einem Update fehlt die alte Datei, und Suspense ersetzte die Seite samt Eingaben durch einen Fehler */
  function oeffnen() {
    ladeFenster().then(
      () => setFenster(true),
      () => setLadefehler(true),
    );
  }

  function leerUebernehmen() {
    // Ein Feld, das schon leer war, bleibt unberührt, sonst gälte der Beleg als geändert und der Privatanteil ginge verloren
    if (query !== null && query.trim() === "" && value !== "") onChoose("");
  }

  return (
    <>
      <Combobox
        {...control}
        commitOnTab
        value={query ?? chosen?.label ?? ""}
        onInput={setQuery}
        // Alle zeigen: Es sind mehr als die übliche Grenze einer Liste (COMBOBOX_LIMIT)
        search={() => searchOptions(sorted, query ?? "", (c) => kategorieSuchfelder(c.label, gruppe(c.value), c.value), sorted.length)}
        describe={(c) => ({
          key: c.value,
          label: c.label,
          meta: gruppe(c.value),
          selected: c.value === value,
          ...(c.eingerueckt ? { className: "combobox-option-einzug" } : {}),
        })}
        onPick={(c) => {
          setQuery(null);
          // Dieselbe Kategorie noch einmal: nichts ändern, sonst setzte der Beleg Konto und Privatanteil zurück
          if (c.value !== value) onChoose(c.value);
        }}
        actions={[{ key: "alle", label: "Alle Kategorien mit Erklärung", icon: "book", run: oeffnen }]}
        placeholder="Bitte wählen oder suchen"
        required={required}
        onKeyDown={(event) => {
          if (event.key === "Enter") leerUebernehmen();
        }}
        onBlur={() => {
          leerUebernehmen();
          setQuery(null);
        }}
      />
      {ladefehler && (
        <p className="small muted" role="status" style={{ margin: 0 }}>
          Die Erklärungen ließen sich nicht laden. Speichere deine Eingaben und lade die Seite neu.
        </p>
      )}
      {fenster && (
        <Suspense fallback={null}>
          <KategorieFenster
            categories={sorted}
            value={value}
            gruppe={gruppe}
            onClose={() => setFenster(false)}
            onChoose={(next) => {
              setFenster(false);
              if (next !== value) onChoose(next);
            }}
          />
        </Suspense>
      )}
    </>
  );
}

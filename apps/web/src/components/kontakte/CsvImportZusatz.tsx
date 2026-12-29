import { Field } from "../Field.tsx";

/* Teile des CSV-Imports (docs/csv-import.md): Vorlage, vorhandene Kontakte, Änderungen je Zeile und fehlende Einheiten */

/** Leere Tabelle zum Ausfüllen und dieselbe mit Beispielzeilen */
export function CsvVorlage({ art }: { art: string }) {
  return (
    <p className="small muted csv-vorlage">
      Noch keine Datei? <a href={`/api/import-vorlage/${art}.csv`}>Leere Vorlage</a> ·{" "}
      <a href={`/api/import-vorlage/${art}-beispiel.csv`}>Vorlage mit Beispielen</a>
    </p>
  );
}

export type VorhandeneKontakte = "ueberspringen" | "aktualisieren";

export function VorhandeneKontakteFeld({ value, onChange }: { value: VorhandeneKontakte; onChange: (value: VorhandeneKontakte) => void }) {
  return (
    <Field label="Vorhandene Kontakte" hint={value === "aktualisieren" ? "Gefüllte Zellen ersetzen, was am Kontakt steht; leere ändern nichts." : undefined}>
      {(control) => (
        <select {...control} value={value} onChange={(event) => onChange(event.target.value as VorhandeneKontakte)}>
          <option value="ueberspringen">Vorhandene überspringen</option>
          <option value="aktualisieren">Vorhandene aktualisieren</option>
        </select>
      )}
    </Field>
  );
}

/** Vorher und nachher je geändertem Feld */
export function CsvAenderungen({ aenderungen }: { aenderungen: readonly { feld: string; vorher: string; nachher: string }[] }) {
  return (
    <ul className="csv-aenderungen">
      {aenderungen.map(({ feld, vorher, nachher }) => (
        <li key={feld}>
          {feld}: {vorher && <del>{vorher}</del>} <ins>{nachher || "–"}</ins>
        </li>
      ))}
    </ul>
  );
}

/** Eine Frage für alle Einheiten, die es noch nicht gibt */
export function NeueEinheiten({ labels, busy, onAnlegen }: { labels: readonly string[]; busy: boolean; onAnlegen: () => void }) {
  if (labels.length === 0) return null;
  const eine = labels.length === 1;
  return (
    <div className="banner banner-info csv-einheiten">
      <span>
        {eine ? "Diese Einheit gibt es noch nicht" : `Diese ${labels.length} Einheiten gibt es noch nicht`}: {labels.join(", ")}. Soll der Import{" "}
        {eine ? "sie" : "alle"} mit anlegen?
      </span>
      <button type="button" className="btn btn-sm" disabled={busy} onClick={onAnlegen}>
        {eine ? "Einheit anlegen" : "Alle anlegen"}
      </button>
    </div>
  );
}

import { type Cents, formatEuro } from "@haben/core";

/** Unter der Liste: alle wählen, was gewählt ist und der Knopf für die SEPA-Datei */
export function Zahlungsauswahl(props: {
  /** Alles, was sich überweisen lässt */
  waehlbar: number;
  /** Davon steht noch in keiner Datei, und nichts ist vorher zu prüfen */
  neue: string[];
  chosen: number;
  total: Cents;
  busy: boolean;
  onSelectAll: (ids: string[]) => void;
}) {
  return (
    <div className="actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
      <div className="actions" style={{ alignItems: "center" }}>
        <button type="button" className="btn" onClick={() => props.onSelectAll(props.neue)} disabled={props.neue.length === 0}>
          {props.neue.length < props.waehlbar ? "Alle ohne Hinweis auswählen" : "Alle auswählen"}
        </button>
        <span className="small muted" aria-live="polite">
          {props.chosen} ausgewählt · {formatEuro(props.total)}
        </span>
      </div>
      <button type="submit" className="btn btn-primary" disabled={props.busy || props.chosen === 0}>
        SEPA-Datei erzeugen
      </button>
    </div>
  );
}

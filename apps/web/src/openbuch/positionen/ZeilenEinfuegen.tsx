import type { PriceMode } from "@haben/core";
import { type ClipboardEvent, type FormEvent, useState } from "react";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { ScrollBox } from "../../components/ScrollTable.tsx";
import { BELEG_POSITIONEN_MAX } from "../../lib/belegpositionsgrenze.ts";
import type { LineState } from "../../lib/editor-lines.ts";
import { useKuerzelText } from "../../lib/tastatur.ts";
import { POSITION_DARUNTER_KUERZEL, POSITIONEN_GRUPPE } from "../../lib/tastenkuerzel.ts";
import { unitOptions } from "../../lib/units.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useTastenkuerzel } from "../../lib/use-tastenkuerzel.ts";
import { anstelleEinfuegen, darunterEinfuegen, LEERE_MAX, positionAusZeile } from "./einfuegen.ts";
import { type GeleseneZeile, istTabelle, positionenAusTabelle } from "./tabelle.ts";

// Positionen an Ort und Stelle einfügen, für alle Editoren mit Positionen: eine darunter (Menü ⋯ und Tastenkürzel), mehrere
// leere oder die Zeilen einer Tabelle. Eine in ein Feld eingefügte Tabelle öffnet den Dialog, statt in einer Zeile zu landen

export interface EinfuegenProps {
  lines: LineState[];
  /** Ändert die Positionen und merkt den Entwurf als geändert vor */
  aendern: (update: (prev: LineState[]) => LineState[]) => void;
  /** Leere Position mit Einheit und Steuersatz wie `like` */
  neueZeile: (like: LineState | undefined) => LineState;
  /** Artikel in eine Position übernehmen wie beim Wählen aus dem Katalog */
  uebernehmen: (line: LineState, article: ArticleOption) => LineState;
  articles: ArticleOption[];
  units: readonly string[];
  quote: boolean;
  /** Preisart des Belegs; null ohne Umsatzsteuer */
  mode: PriceMode | null;
  aktiv?: boolean;
}

const bezeichnungsfeld = (key: number) => document.querySelector<HTMLElement>(`[data-line-key="${key}"] input[aria-label^="Bezeichnung"]`);

/** Position, in der oder in deren Überschrift oder Textzeile das Element steht */
function positionVon(element: Element | null): number | null {
  const ziel = element?.closest<HTMLElement>("[data-line-key], [data-heading-key], [data-text-key]");
  const key = ziel?.dataset.lineKey ?? ziel?.dataset.headingKey ?? ziel?.dataset.textKey;
  return key === undefined ? null : Number(key);
}

export function useZeilenEinfuegen({ lines, aendern, neueZeile, uebernehmen, articles, units, quote, mode, aktiv = true }: EinfuegenProps) {
  const [dialog, setDialog] = useState<{ key: number | null; text: string } | null>(null);
  const tasten = useKuerzelText(POSITION_DARUNTER_KUERZEL);
  const frei = BELEG_POSITIONEN_MAX - lines.length;
  /** Position, nach der sich die eingefügten bei Einheit und Steuersatz richten */
  const vorbild = () => lines.find((line) => line.key === dialog?.key) ?? lines.at(-1);

  /** Neue Position unter `key`; mit Überschrift beginnt sie einen Abschnitt */
  function darunter(key: number, patch: Partial<LineState> = {}) {
    const neu = { ...neueZeile(lines.find((line) => line.key === key)), ...patch };
    aendern((prev) => darunterEinfuegen(prev, [neu], key, quote));
    const ueberschrift = patch.heading !== undefined;
    // Das Feld steht erst nach dem Zeichnen da, und das Menü gibt den Fokus vorher an ⋯ zurück
    requestAnimationFrame(() => (ueberschrift ? document.querySelector<HTMLElement>(`[data-heading-key="${neu.key}"]`) : bezeichnungsfeld(neu.key))?.focus());
  }

  useTastenkuerzel(
    POSITIONEN_GRUPPE,
    {
      darunter: () => {
        const key = positionVon(document.activeElement) ?? lines.at(-1)?.key;
        if (key === undefined || frei <= 0) return false;
        darunter(key);
      },
    },
    { aktiv },
  );

  return {
    /** Für das Menü ⋯ einer Position, vor „Duplizieren“ */
    aktionen: (key: number): ActionMenuItem[] =>
      aktiv && frei > 0
        ? [
            { key: "darunter", label: "Position darunter einfügen", hinweis: tasten, onSelect: () => darunter(key) },
            { key: "abschnitt", label: "Überschrift darunter einfügen", onSelect: () => darunter(key, { heading: "" }) },
          ]
        : [],
    /** Für den Pfeil neben „Position hinzufügen“ */
    mehrere: (): ActionMenuItem[] =>
      aktiv && frei > 0 ? [{ key: "mehrere", label: "Mehrere Positionen einfügen", onSelect: () => setDialog({ key: null, text: "" }) }] : [],
    /** An der Liste der Positionen */
    onPaste: (event: ClipboardEvent) => {
      const text = event.clipboardData.getData("text/plain");
      if (!aktiv || frei <= 0 || !istTabelle(text)) return;
      event.preventDefault();
      setDialog({ key: positionVon(event.target as Element), text });
    },
    dialog: (
      <FormDialog open={dialog !== null} title="Mehrere Positionen einfügen" onClose={() => setDialog(null)}>
        <MehrerePositionen
          start={dialog?.text ?? ""}
          frei={frei}
          lesen={(text) => positionenAusTabelle(text, unitOptions(units), articles, { mode, taxRate: neueZeile(vorbild()).taxRate })}
          onAbbrechen={() => setDialog(null)}
          onEinfuegen={(zeilen) => {
            const key = dialog?.key ?? null;
            const like = vorbild();
            const neue =
              typeof zeilen === "number"
                ? Array.from({ length: zeilen }, () => neueZeile(like))
                : zeilen.map((zeile) => positionAusZeile(zeile, neueZeile(like), uebernehmen));
            aendern((prev) => (typeof zeilen === "number" ? darunterEinfuegen(prev, neue, key, quote) : anstelleEinfuegen(prev, neue, key, quote)));
            setDialog(null);
            requestAnimationFrame(() => neue[0] && bezeichnungsfeld(neue[0].key)?.focus());
          }}
        />
      </FormDialog>
    ),
  };
}

function MehrerePositionen(props: {
  start: string;
  frei: number;
  lesen: (text: string) => GeleseneZeile[];
  onEinfuegen: (zeilen: number | GeleseneZeile[]) => void;
  onAbbrechen: () => void;
}) {
  const { frei, lesen } = props;
  const [text, setText] = useState(props.start);
  const [anzahl, setAnzahl] = useState("3");
  const zeilen = lesen(text);
  const tabelle = text.trim() !== "";
  const zahl = /^\d+$/.test(anzahl.trim()) ? Number(anzahl) : 0;
  const hoechstens = Math.min(LEERE_MAX, frei);
  const check = useSubmitCheck({
    text: !tabelle
      ? null
      : zeilen.length === 0
        ? "Darin ist keine Position zu erkennen. Jede braucht eine Bezeichnung oder Artikelnummer."
        : zeilen.length > frei
          ? `Es passen noch ${frei} Positionen in den Beleg, eingefügt sind ${zeilen.length}.`
          : null,
    anzahl: tabelle || (zahl >= 1 && zahl <= hoechstens) ? null : `Gib eine Zahl von 1 bis ${hoechstens} ein.`,
  });
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (check.check()) props.onEinfuegen(tabelle ? zeilen : zahl);
  }
  return (
    <form ref={check.form} noValidate onSubmit={onSubmit} aria-label="Mehrere Positionen einfügen">
      <Field
        label="Zeilen aus einer Tabelle (optional)"
        hint="In Excel, Numbers oder LibreOffice kopieren und hier einfügen. Mit Spaltennamen wie Bezeichnung, Menge, Einheit, Einzelpreis, USt und Art.-Nr. ist die Reihenfolge egal."
        error={check.error("text")}
      >
        {(control) => <textarea {...control} rows={5} value={text} onChange={(event) => setText(event.target.value)} />}
      </Field>
      {zeilen.length > 0 && <Erkannt zeilen={zeilen} />}
      {!tabelle && (
        <Field label="Anzahl leerer Positionen" error={check.error("anzahl")} style={{ maxWidth: 240 }}>
          {(control) => (
            <input {...control} type="number" inputMode="numeric" min={1} max={hoechstens} value={anzahl} onChange={(e) => setAnzahl(e.target.value)} />
          )}
        </Field>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={props.onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary">
          {tabelle && zeilen.length > 0 ? `${zeilen.length === 1 ? "1 Position" : `${zeilen.length} Positionen`} einfügen` : "Einfügen"}
        </button>
      </div>
    </form>
  );
}

const VORSCHAU_MAX = 8;

/** Was aus der Tabelle gelesen wurde, damit eine vertauschte Spalte vor dem Einfügen auffällt */
function Erkannt({ zeilen }: { zeilen: GeleseneZeile[] }) {
  const mehr = zeilen.length - VORSCHAU_MAX;
  const aus = zeilen.find((zeile) => zeile.umgerechnetAus)?.umgerechnetAus;
  return (
    <ScrollBox label="Erkannte Positionen">
      <table className="positionen-erkannt" aria-label="Erkannte Positionen">
        <thead>
          <tr>
            <th>Art.-Nr.</th>
            <th>Bezeichnung</th>
            <th className="num">Menge</th>
            <th>Einheit</th>
            <th className="num">Einzelpreis</th>
          </tr>
        </thead>
        <tbody>
          {zeilen.slice(0, VORSCHAU_MAX).map((zeile, i) => (
            <tr key={i}>
              <td>{zeile.itemNumber || zeile.article?.number || ""}</td>
              <td>{zeile.description || zeile.article?.description || ""}</td>
              <td className="num">{zeile.quantity || "1"}</td>
              <td>{zeile.unit || zeile.article?.unit || ""}</td>
              <td className="num">{zeile.unitPrice || (zeile.article ? "aus dem Katalog" : "")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {mehr > 0 && <p className="small muted">und {mehr} weitere</p>}
      {aus && (
        <p className="small muted">
          {aus === "brutto" ? "Bruttopreise in Nettopreise umgerechnet, wie der Beleg." : "Nettopreise in Bruttopreise umgerechnet, wie der Beleg."}
        </p>
      )}
    </ScrollBox>
  );
}

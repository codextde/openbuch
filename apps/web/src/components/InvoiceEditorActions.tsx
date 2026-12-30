import { ActionBar } from "./ActionBar.tsx";
import type { DocumentPreview } from "./DocumentPreview.tsx";
import { ActionBarPreviewButton } from "./PreviewButton.tsx";
import { FINALIZE_HINT, FINALIZE_HINT_ID } from "./InvoiceEditorHinweise.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";
import { alsSerie } from "../openbuch/serien/menuepunkt.ts";
import { useFestschreibenAdresse } from "../lib/use-festschreiben-adresse.ts";
import { useRecht } from "../openbuch/rechte/use-recht.tsx";
import { useVertrieb } from "../lib/use-rolle.tsx";
import { verlaufPunkt } from "../openbuch/verlauf/VerlaufBlatt.tsx";

// Leiste unten im Editor: Weitere Aktionen, Vorschau, Speichern und Festschreiben

/**
 * Das Menü ⋯ von Kopf und Leiste: Entwurf als PDF, Kopieren und, nur für einen gespeicherten Entwurf, Entwurf löschen
 * (rot und abgesetzt)
 */
export function entwurfMenue(editor: InvoiceEditorModel, onCopy: (() => void) | null, mitVerlauf = false): ActionMenuItem[] {
  const { busy, copySource, dirty, id, onDraftPdf, setConfirmingDelete } = editor;
  return [
    // Sagt, was passiert: herunterladen, bei Änderungen vorher speichern (#355)
    {
      key: "pdf",
      label: dirty ? "Speichern und PDF herunterladen" : "Entwurf als PDF herunterladen",
      icon: "invoice" as const,
      disabled: busy,
      onSelect: onDraftPdf,
    },
    ...verlaufPunkt(editor, mitVerlauf),
    ...(onCopy ? [{ key: "kopieren", label: "Kopieren", icon: "plus" as const, disabled: busy, onSelect: onCopy }] : []),
    ...(copySource ? alsSerie(copySource, dirty) : []),
    ...(id
      ? [
          {
            key: "loeschen",
            label: "Entwurf löschen",
            icon: "trash" as const,
            danger: true,
            trenner: true,
            disabled: busy,
            onSelect: () => setConfirmingDelete(true),
          },
        ]
      : []),
  ];
}

export function InvoiceEditorActions({ editor, preview, onCopy }: { editor: InvoiceEditorModel; preview: DocumentPreview; onCopy: (() => void) | null }) {
  const { busy, dirty, onFinalize, quote } = editor;
  const vertrieb = useVertrieb();
  const mitVerlauf = useRecht("kontakte", "lesen");
  const darfFestschreiben = (useRecht("festschreiben") && !vertrieb) || quote;
  useFestschreibenAdresse();
  return (
    <ActionBar>
      <MoreActionsMenu items={entwurfMenue(editor, onCopy, mitVerlauf)} />
      <ActionBarPreviewButton preview={preview} />
      <button type="submit" form="invoice-form" className="btn" disabled={busy || !dirty}>
        Speichern
      </button>
      {darfFestschreiben && (
        <button
          type="button"
          className="btn btn-primary"
          data-festschreiben
          title={FINALIZE_HINT}
          aria-describedby={FINALIZE_HINT_ID}
          disabled={busy}
          onClick={onFinalize}
        >
          Festschreiben
        </button>
      )}
    </ActionBar>
  );
}

import { LINE_DETAIL_MAX } from "@haben/core";
import { createContext, useContext, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import { blocksFor, insertBlockWithin, type TextBlockOption } from "../../components/TextBlockField.tsx";

/** Textbausteine der Art „Textzeile“ für die Zeilen zwischen den Positionen; der Editor stellt sie für alle Textzeilen bereit */
export const TextzeilenBausteine = createContext<{ blocks: TextBlockOption[]; contactId: string | null }>({ blocks: [], contactId: null });

/** Auswahl unter einer Textzeile; ohne passende Bausteine steht nichts da */
export function TextzeilenBaustein({ nummer, value, onChange }: { nummer: string; value: string; onChange: (text: string) => void }) {
  const { blocks, contactId } = useContext(TextzeilenBausteine);
  // Der Grund gilt dem Text, bei dem er kam; ändert er sich, ist er fort
  const [abgelehnt, setAbgelehnt] = useState<{ grund: string; text: string } | null>(null);
  const { customer, general, other } = blocksFor(blocks, "zeile", contactId);
  const gruppen = [
    { title: "Für diesen Kunden", options: customer },
    { title: "Für alle Kunden", options: general },
    { title: "Andere Kunden", options: other },
  ].flatMap(({ title, options }) => (options.length > 0 ? [{ title, options: options.map((b) => ({ value: b.id, label: b.name })) }] : []));
  if (gruppen.length === 0) return null;
  return (
    <Field
      label={`Textbaustein in die Textzeile nach Position ${nummer} einfügen`}
      hideLabel
      error={abgelehnt?.text === value ? abgelehnt.grund : undefined}
      className="textzeile-baustein"
    >
      {(control) => (
        <Select
          {...control}
          value={null}
          placeholder="Textbaustein einfügen …"
          groups={gruppen}
          onChange={(id) => {
            const block = blocks.find((b) => b.id === id);
            if (!block) return;
            const ergebnis = insertBlockWithin(value, block.text, LINE_DETAIL_MAX);
            if ("text" in ergebnis) onChange(ergebnis.text);
            setAbgelehnt("text" in ergebnis ? null : { grund: ergebnis.refused, text: value });
          }}
        />
      )}
    </Field>
  );
}

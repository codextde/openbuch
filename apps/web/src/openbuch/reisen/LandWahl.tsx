import { auslandsorte, type Auslandsort, formatEuro, kalenderjahr, verpflegungSaetze } from "@haben/core";
import { useMemo, useState } from "react";
import { Combobox } from "../../components/Combobox.tsx";
import type { FieldControlProps } from "../../components/Field.tsx";
import { searchOptions } from "../../lib/combobox.ts";

const ortName = (o: Pick<Auslandsort, "name">) => o.name || "Deutschland";

/** Land oder Stadt der Auslandspauschalen des Jahres, Deutschland zuerst; leer gespeichert heißt Deutschland */
export function LandWahl(props: { control: Partial<FieldControlProps> & { label?: string }; datum: string; ort: string; onChange: (ort: string) => void }) {
  const { control, datum, ort, onChange } = props;
  const jahr = kalenderjahr(datum || new Date().toISOString());
  const orte = useMemo(() => [{ name: "", ...verpflegungSaetze(jahr) } as Auslandsort, ...auslandsorte(jahr)], [jahr]);
  const [suche, setSuche] = useState<string | null>(null);
  return (
    <Combobox
      {...control}
      commitOnTab
      value={suche ?? ortName({ name: ort })}
      onInput={setSuche}
      search={() => searchOptions(orte, suche ?? "", (o) => [ortName(o)])}
      describe={(o) => ({
        key: o.name || "inland",
        label: ortName(o),
        meta: `${formatEuro(o.gross)} voller Tag · ${formatEuro(o.klein)} An- und Abreisetag`,
        selected: o.name === ort,
      })}
      onPick={(o) => {
        setSuche(null);
        onChange(o.name);
      }}
      placeholder="Land oder Stadt suchen"
      onBlur={() => setSuche(null)}
    />
  );
}

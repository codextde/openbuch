import { type Cents, formatEuro } from "@haben/core";
import { Optionsfelder } from "../Optionsfelder.tsx";

/** Ob das Entgelt eines Monats mit Fehlzeit von Hand eingetragen war, wenn OpenBuch es damals nicht festhielt (docs/lohn-korrektur.md) */
export function EntgeltFrage(props: { bisher: Cents | null; entgelt: Cents | null | undefined; onEntgelt: (entgelt: Cents | null) => void }) {
  const { bisher, entgelt } = props;
  if (bisher === null) return null;
  return (
    <Optionsfelder<"eingetragen" | "gehalt">
      label={`Waren die ${formatEuro(bisher)} Entgelt für diesen Monat von Hand eingetragen?`}
      options={[
        { value: "eingetragen", label: "Ja, sie bleiben" },
        { value: "gehalt", label: "Nein, neu aus dem Gehalt rechnen" },
      ]}
      value={entgelt === null ? "gehalt" : entgelt === bisher ? "eingetragen" : null}
      onChange={(wahl) => props.onEntgelt(wahl === "gehalt" ? null : bisher)}
    />
  );
}

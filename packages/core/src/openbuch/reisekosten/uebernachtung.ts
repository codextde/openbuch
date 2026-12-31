import type { Cents } from "../../money.ts";
import { UEBERNACHTUNG_INLAND } from "./saetze.ts";
import n2023 from "./uebernachtung-ausland/2023.json" with { type: "json" };
import n2024 from "./uebernachtung-ausland/2024.json" with { type: "json" };
import n2025 from "./uebernachtung-ausland/2025.json" with { type: "json" };
import n2026 from "./uebernachtung-ausland/2026.json" with { type: "json" };
import n2027 from "./uebernachtung-ausland/2027.json" with { type: "json" };

/**
 * Pauschbeträge für Übernachtungen im Ausland aus denselben BMF-Schreiben wie die Verpflegung (auslandspauschalen.ts), gelesen von
 * `scripts/auslandspauschalen/uebernachtung.ts`. Sie gelten nur, wenn der Arbeitgeber sie erstattet; für Betriebsausgaben des
 * Unternehmers zählen die tatsächlichen Kosten (Text der Schreiben, R 4.12 Abs. 2 und 3 EStR).
 */
const NAECHTE: Record<number, Record<string, Cents>> = {
  2023: n2023.naechte,
  2024: n2024.naechte,
  2025: n2025.naechte,
  2026: n2026.naechte,
  2027: n2027.naechte,
};

// Im Fließtext der Schreiben zugeordnet, wie in auslandspauschalen.ts
const WIE: Record<string, string> = Object.fromEntries([
  ["Mikronesien", "Philippinen"],
  ...["Antigua und Barbuda", "Dominica", "Grenada", "Guyana", "St. Kitts und Nevis", "St. Lucia", "St. Vincent und Grenadinen", "Suriname"].map((land) => [
    land,
    "Trinidad und Tobago",
  ]),
]);

/** Pauschbetrag einer Übernachtung am Ort (leer = Deutschland); null, wenn OpenBuch Jahr oder Ort nicht kennt */
export function uebernachtungPauschale(jahr: number, ort: string): Cents | null {
  if (ort === "") return UEBERNACHTUNG_INLAND;
  return NAECHTE[jahr]?.[WIE[ort] ?? ort] ?? null;
}

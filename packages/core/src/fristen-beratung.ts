import { naechsterWerktag } from "./holidays.ts";
import type { Bundesland } from "./steuernummer.ts";

/**
 * Abgabefrist der Jahreserklärungen, die eine Steuerberatung abgibt (§ 149 Abs. 3 AO): letzter Februartag des zweiten
 * Folgejahres. Für 2020 bis 2024 galten verlängerte Fristen (Art. 97 § 36 Abs. 3 EGAO).
 */
export function abgabefristMitBeratung(veranlagungsjahr: number, bundesland: Bundesland | null): string {
  const verlaengert: Record<number, string> = {
    2020: "2022-08-31",
    2021: "2023-08-31",
    2022: "2024-07-31",
    2023: "2025-05-31",
    2024: "2026-04-30",
  };
  const februarende = new Date(Date.UTC(veranlagungsjahr + 2, 2, 0)).toISOString().slice(0, 10);
  return naechsterWerktag(verlaengert[veranlagungsjahr] ?? februarende, bundesland);
}

import { today } from "../../today.ts";
import type { Fenster } from "./adapter.ts";

/**
 * Fenster für Anbieter, deren Bewegungen OpenBuch nach dem deutschen Tag bucht: Es endet am deutschen Tag. Am UTC-Tag fehlten bis 1 Uhr
 * (im Sommer 2 Uhr) die Bewegungen des neuen Tages, oder der Importvertrag lehnte sie ab. Dazu gehört `berlinTimestamp` als Zeitpunkt des Abrufs.
 */
export function deutschesFenster(fetchFrom: string, now: Date): Fenster {
  const dateTo = today(now);
  return { dateFrom: [fetchFrom, dateTo].sort()[0]!, dateTo };
}

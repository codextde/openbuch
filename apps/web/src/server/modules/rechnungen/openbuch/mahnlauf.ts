import { berlinDateHour, isNonWorkingDay } from "@haben/core";
import { loadMailSettings } from "../../mail/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { gibErinnerungenFrei, type MahnBankstand, type Stand, staende, UNTERBROCHEN } from "../zahlungserinnerung.ts";

/*
 * Automatischer Mahnlauf: sendet stündlich, was nach dem Plan ohne Freigabe hinausgeht, nur werktags von 8 bis 18 Uhr. Alles andere
 * wartet auf der Seite. Die Prüfungen sind dieselben wie bei der Freigabe von Hand (zahlungserinnerung.ts).
 */

export const MAHNLAUF_ACTOR = "system:mahnlauf";
const VON_UHR = 8;
const BIS_UHR = 18;

/** Ein gescheiterter Versand geht am nächsten Tag noch einmal hinaus; ob ein unterbrochener ankam, sieht eine Person nach */
function geht({ automatisch, hindernis, fehler, versuchtAm }: Stand, today: string): boolean {
  if (!automatisch || hindernis || fehler === UNTERBROCHEN) return false;
  return !versuchtAm || berlinDateHour(versuchtAm).date < today;
}

export async function runDueMahnlauf(bank: MahnBankstand, now = new Date()): Promise<{ gesendet: number; fehler: string[] }> {
  const nichts = { gesendet: 0, fehler: [] };
  const { date: today, hour } = berlinDateHour(now);
  if (hour < VON_UHR || hour >= BIS_UHR) return nichts;
  const [{ bundesland }, zugang] = await Promise.all([loadCompany(), loadMailSettings()]);
  if (!zugang || isNonWorkingDay(today, bundesland)) return nichts;
  const auswahl = (await staende(today, bank)).filter((stand) => geht(stand, today));
  if (auswahl.length === 0) return nichts;
  const ergebnis = await gibErinnerungenFrei(MAHNLAUF_ACTOR, auswahl, today, bank);
  return {
    gesendet: ergebnis.filter((e) => e.versand?.status === "gesendet").length,
    fehler: ergebnis.flatMap(({ nummer, id, fehler, versand }) => {
      const grund = fehler ?? (versand?.status === "fehlgeschlagen" ? versand.fehler : null);
      return grund ? [`Mahnlauf, Rechnung ${nummer ?? id}: ${grund}`] : [];
    }),
  };
}

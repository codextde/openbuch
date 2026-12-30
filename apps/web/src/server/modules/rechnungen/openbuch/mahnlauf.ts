import { berlinDateHour, isNonWorkingDay, jeMahnmail, type Mahnplan } from "@haben/core";
import { loadMailSettings } from "../../mail/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { gibErinnerungenFrei, type MahnBankstand, type Stand, staende } from "../zahlungserinnerung.ts";
import { gespeichertePlaene } from "./mahnschritt.ts";

/*
 * Automatischer Mahnlauf: sendet stündlich, was nach dem Plan ohne Freigabe hinausgeht, nur werktags von 8 bis 18 Uhr. Alles andere
 * wartet auf der Seite. Die Prüfungen sind dieselben wie bei der Freigabe von Hand (zahlungserinnerung.ts).
 */

export const MAHNLAUF_ACTOR = "system:mahnlauf";
const VON_UHR = 8;
const BIS_UHR = 18;

/** Ein gescheiterter Versand geht am nächsten Tag noch einmal hinaus. `automatisch` ist nichts, was eine Person ansehen muss */
function geht({ automatisch, hindernis, versuchtAm }: Stand, today: string): boolean {
  if (!automatisch || hindernis) return false;
  return !versuchtAm || berlinDateHour(versuchtAm).date < today;
}

/** Je Lauf, also je Stunde: Wer sich im Plan vertut, soll es merken, bevor alle Kunden eine Mahnung haben. Der Rest folgt im nächsten Lauf */
export const MAILS_JE_LAUF = 25;

/** Wie viele E-Mails nach heutigem Stand von selbst hinausgingen, wenn dieser Plan gälte; mit `kontaktId` der eines Kunden */
export async function mahnlaufVorschau(plan: Mahnplan, kontaktId: string | null, bank: MahnBankstand, today: string) {
  const gespeichert = await gespeichertePlaene();
  const plaene = kontaktId ? { ...gespeichert, kunden: new Map([...gespeichert.kunden, [kontaktId, plan]]) } : { ...gespeichert, firma: plan };
  const auswahl = (await staende(today, bank, { plaene })).filter((stand) => geht(stand, today) && (!kontaktId || stand.kontaktId === kontaktId));
  return { mails: jeMahnmail(auswahl).length, kunden: new Set(auswahl.map((stand) => stand.kontaktId)).size, jeLauf: MAILS_JE_LAUF };
}

export async function runDueMahnlauf(bank: MahnBankstand, now = new Date(), hoechstens = MAILS_JE_LAUF): Promise<{ gesendet: number; fehler: string[] }> {
  const nichts = { gesendet: 0, fehler: [] };
  const { date: today, hour } = berlinDateHour(now);
  if (hour < VON_UHR || hour >= BIS_UHR) return nichts;
  const [{ bundesland }, zugang] = await Promise.all([loadCompany(), loadMailSettings()]);
  if (!zugang || isNonWorkingDay(today, bundesland)) return nichts;
  const faellig = (await staende(today, bank)).filter((stand) => geht(stand, today));
  const auswahl = jeMahnmail(faellig).slice(0, hoechstens).flat();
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

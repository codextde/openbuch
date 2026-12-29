import { abgabefristMitBeratung, addDays } from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
import { type Company, loadEinrichtung } from "../stammdaten/index.ts";
import type { Frist, FristArt } from "./fristen.ts";

/*
 * „Meldungen gibt die Steuerberatung ab“ (Funktion `elsterhinweise` in lib/bereiche.ts, #3248): Ob eine Voranmeldung,
 * Zusammenfassende Meldung oder Erklärung abgegeben ist, weiß OpenBuch dann nicht. Ihre Termine bleiben als Auskunft im
 * Kalender, werden nie überfällig und lösen keine Erinnerung aus.
 */

export async function meldetSteuerberatung(q: Db | Tx = db): Promise<boolean> {
  return (await loadEinrichtung(q))?.ausgeblendeteBereiche.includes("elsterhinweise") ?? false;
}

const MELDUNGEN: ReadonlySet<FristArt> = new Set(["ustva", "zm", "erklaerung"]);

/** Offene Meldungen als Auskunft; vergangene nur aus den letzten 60 Tagen */
export function alsAuskunft(fristen: readonly Frist[], company: Pick<Company, "bundesland">, fenster: { heute: string; bis: string }): Frist[] {
  return fristen.flatMap((frist): Frist[] => {
    if (!MELDUNGEN.has(frist.art) || frist.status !== "offen") return [frist];
    const erklaerung = frist.art === "erklaerung";
    const datum = erklaerung ? abgabefristMitBeratung(Number(frist.id.split("-").at(-1)), company.bundesland) : frist.datum;
    if (datum < addDays(fenster.heute, -60) || datum > fenster.bis) return [];
    const detail = `Gibt deine Steuerberatung ab${erklaerung ? " (Frist nach § 149 Abs. 3 AO)" : frist.art === "ustva" ? "; bis dahin ist auch die Zahllast fällig" : ""}`;
    return [{ ...frist, datum, detail, status: "hinweis", steuerberatung: true }];
  });
}

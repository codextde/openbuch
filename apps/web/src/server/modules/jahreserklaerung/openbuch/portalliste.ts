import type { Abschnitt } from "@haben/core";
import { gewstPortalliste, kstPortalliste } from "@haben/elster";
import { grundlagen, gewstInput, issuesFor, kstInput, type KapgForm } from "../kapg-erklaerung.ts";

/**
 * Ausfüllliste der Körperschaft- oder Gewerbesteuererklärung für Mein ELSTER, solange OpenBuch nicht selbst sendet: dieselben
 * Felder und Werte wie die Übermittlung. Mit offenen Fehlern gibt es keine, sonst tippte man falsche Werte ab.
 */
export async function kapgPortalliste(form: KapgForm, year: number, today: string): Promise<{ liste: Abschnitt[] | null; problem: string | null }> {
  const g = await grundlagen(year, today);
  if (!g) return { liste: null, problem: null };
  const fehler = issuesFor(form, year, g).filter((i) => i.tone === "fehler");
  if (fehler.length > 0 || !g.steuern || !g.steuerAngaben) return { liste: null, problem: fehler.map((i) => i.text).join(" ") };
  const bereit = { ...g, steuern: g.steuern, steuerAngaben: g.steuerAngaben };
  return { liste: form === "kst" ? kstPortalliste(kstInput(year, bereit, true, "")) : gewstPortalliste(gewstInput(year, bereit, true, "")), problem: null };
}

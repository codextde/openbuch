import { texteNachProfilwechsel } from "../../../lib/standard-texte.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { standardTexte } from "../stammdaten/index.ts";

type Texte = { intro: string; note: string };

/**
 * Texte eines Angebots im nächsten Beleg: Steht dort noch der Standard für Angebote (oder nichts, weil es keinen gibt), kommt
 * der Standard der neuen Belegart. Selbst Geschriebenes bleibt, ebenso der Text des Angebots, wenn die neue Art keinen hat.
 */
export async function fortgefuehrteTexte(
  angebot: Texte,
  belegart: "auftragsbestaetigung" | "rechnung",
  profil: string | null | undefined,
  q: Db | Tx = db,
): Promise<Texte> {
  const [bisher, neu] = await Promise.all([standardTexte("angebot", profil, q), standardTexte(belegart, profil, q)]);
  return texteNachProfilwechsel(angebot, bisher, { kopf: neu.kopf || angebot.intro, fuss: neu.fuss || angebot.note });
}

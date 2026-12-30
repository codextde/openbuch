import { mailAnrede } from "@haben/core";
import type { Buyer, Language } from "@haben/dokumente";
import { kundenNamen } from "../beleg-platzhalter.ts";

/** Kunde, Ansprechpartner und Anrede aus dem Beleg für die Platzhalter der E-Mail */
export const mailNamen = (buyer: Buyer | null, sprache: Language) => ({ ...kundenNamen(buyer), ...mailAnrede(buyer, sprache) });

/** Für eine E-Mail zu mehreren Belegen desselben Kunden: Nennen sie verschiedene Ansprechpartner, gilt keiner davon, sondern der Kunde */
export function gemeinsameNamen(buyers: readonly (Buyer | null)[], sprache: Language) {
  const [erste = null] = buyers;
  const namen = buyers.map((buyer) => JSON.stringify(mailNamen(buyer, sprache)));
  if (!erste || new Set(namen).size < 2) return mailNamen(erste, sprache);
  const { ansprechpartner: _, ...kunde } = erste;
  return mailNamen(kunde, sprache);
}

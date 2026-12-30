import { mailAnrede } from "@haben/core";
import type { Buyer, Language } from "@haben/dokumente";
import { kundenNamen } from "../beleg-platzhalter.ts";

/** Kunde, Ansprechpartner und Anrede aus dem Beleg für die Platzhalter der E-Mail */
export const mailNamen = (buyer: Buyer | null, sprache: Language) => ({ ...kundenNamen(buyer), ...mailAnrede(buyer, sprache) });

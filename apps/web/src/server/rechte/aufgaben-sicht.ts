import { and, eq, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import type { Bereich } from "../../openbuch/rechte/bereiche.ts";
import { BELEG_ARTEN, type BelegArt } from "../../openbuch/verlauf/arten.ts";
import { aufgaben as a } from "../db/openbuch/kontaktpflege.ts";
import type { Betrachter } from "./betrachter.ts";

/* Welche Aufgaben jemand sieht: für die Listen (kontaktpflege) und für das, was OpenBuch dazu meldet (benachrichtigung) */

/** Bereich, der einen Beleg zeigt; was dazu geschrieben wird, sieht nur, wer ihn auch sieht */
const BEREICH = {
  angebot: "verkauf",
  auftragsbestaetigung: "verkauf",
  lieferschein: "verkauf",
  rechnung: "verkauf",
  beleg: "belege",
} as const satisfies Record<BelegArt, Bereich>;

export const siehtBeleg = ({ sieht }: Betrachter, art: BelegArt): boolean => sieht(BEREICH[art]);

export const BELEG_SPALTE = {
  angebot: a.quoteId,
  auftragsbestaetigung: a.orderConfirmationId,
  lieferschein: a.deliveryNoteId,
  rechnung: a.invoiceId,
  beleg: a.documentId,
};

/** Eine ohne Bezug, die niemand hat, sehen nur Inhaber und wer sie angelegt hat */
export function sichtbareAufgaben(wer: Betrachter): SQL | undefined {
  if (!wer.intern) return sql`false`;
  if (wer.sieht("inhaber")) return undefined;
  return or(
    eq(a.zustaendig, wer.id),
    eq(a.erstelltVon, wer.id),
    ...BELEG_ARTEN.filter((art) => siehtBeleg(wer, art)).map((art) => isNotNull(BELEG_SPALTE[art])),
    wer.sieht("kontakte") ? and(isNotNull(a.contactId), ...BELEG_ARTEN.map((art) => isNull(BELEG_SPALTE[art]))) : undefined,
  );
}

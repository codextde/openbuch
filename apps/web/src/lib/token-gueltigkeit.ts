import { addMonthsAnchored, tageBis } from "@haben/core";

/** Wählbare Gültigkeit eines API-Tokens in Tagen; daneben geht ein Datum bis spaetestesEnde */
export const GUELTIG_TAGE = [30, 90, 365, 730] as const;
export type GueltigTage = (typeof GUELTIG_TAGE)[number];

/** Letzter Tag, bis zu dem ein Token gelten darf: heute in 24 Monaten */
export const spaetestesEnde = (heute: string) => addMonthsAnchored(heute, 24, Number(heute.slice(8, 10)));

/** An diese Tage vor dem Ende eines Tokens erinnern Mail und Webhook, unabhängig von den Tagen, die für Steuerfristen eingestellt sind */
const TOKEN_STUFEN = [30, 7] as const;

/** Eine Stufe zählt nur, wenn das Token mindestens eine Woche vor ihr angelegt ist: Eins für 30 Tage liefe sonst sofort „bald“ ab */
export const tokenStufen = (angelegt: string, ende: string): number[] => TOKEN_STUFEN.filter((stufe) => tageBis(ende, angelegt) >= stufe + 7);

/** Rechte, mit denen ein Zugang bucht, festschreibt, hinausschickt oder umlenkt, wohin Geld geht, ohne dass jemand in OpenBuch klickt */
export const WIRKT_SOFORT: readonly string[] = [
  "rechnungen:festschreiben",
  "rechnungen:mahnen",
  "rechnungen:stornieren",
  "angebote:festschreiben",
  "auftragsbestaetigungen:anlegen",
  "lieferscheine:festschreiben",
  "belege:buchen",
  "belege:stornieren",
  "einnahmen:buchen",
  "kontakte:bankdaten",
  "mandate:schreiben",
  "webhooks:intern",
];

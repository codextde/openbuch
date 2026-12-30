import { sql } from "drizzle-orm";
import { z } from "zod";
import { invoiceTitle } from "../../../lib/invoice.ts";
import { BELEG_ARTEN, type BelegArt, belegPfad, type Bezug, KOMMENTAR_ARTEN, type KommentarArt } from "../../../openbuch/verlauf/arten.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import type { Bereich } from "../../../openbuch/rechte/bereiche.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";

/** Spalte des Bezugs in openbuch_aufgaben und openbuch_kommentare, als Name des Felds in Drizzle */
export const FELD = {
  angebot: "quoteId",
  auftragsbestaetigung: "orderConfirmationId",
  lieferschein: "deliveryNoteId",
  rechnung: "invoiceId",
  beleg: "documentId",
  unterlage: "contactFileId",
  aufgabe: "aufgabeId",
} as const satisfies Record<KommentarArt, string>;

/** Bereich, der einen Beleg zeigt; was dazu geschrieben wird, sieht nur, wer ihn auch sieht */
const BEREICH = {
  angebot: "verkauf",
  auftragsbestaetigung: "verkauf",
  lieferschein: "verkauf",
  rechnung: "verkauf",
  beleg: "belege",
} as const satisfies Record<BelegArt, Bereich>;

export const siehtBeleg = ({ sieht }: Betrachter, art: BelegArt): boolean => sieht(BEREICH[art]);

/** Namen von Kontakten sieht, wer mit ihnen arbeitet, wie in deren Auswahl (contacts:getContacts) */
export const siehtKontakte = ({ sieht }: Betrachter): boolean => (["kontakte", "verkauf", "belege", "bank"] as const).some((bereich) => sieht(bereich));

export const belegBezugSchema = z.object({ art: z.enum(BELEG_ARTEN), id: z.uuid() });
export const kommentarBezugSchema = z.object({ art: z.enum(KOMMENTAR_ARTEN), id: z.uuid() });

/** Der gesetzte Bezug einer Zeile, höchstens einer der Arten */
export function bezugAus<A extends KommentarArt>(zeile: Partial<Record<(typeof FELD)[A], string | null>>, arten: readonly A[]): Bezug<A> | null {
  for (const art of arten) {
    const id = zeile[FELD[art]];
    if (id) return { art, id };
  }
  return null;
}

/** Setzt genau die Spalte des Bezugs, die übrigen auf null, damit eine Änderung den alten löst */
export const bezugSpalten = (bezug: Bezug | null) =>
  Object.fromEntries(BELEG_ARTEN.map((art) => [FELD[art], bezug?.art === art ? bezug.id : null])) as Record<(typeof FELD)[Bezug["art"]], string | null>;

export interface BezugAngaben {
  /** „Rechnung 2026-001“, „Unterlage „AVV““ */
  titel: string;
  /** Kontakt, zu dem der Beleg heute gehört */
  contactId: string | null;
  /** Seite des Belegs; bei Unterlage und Aufgabe die des Kontakts oder der Aufgabenliste */
  pfad: string;
}

type Zeile = {
  art: KommentarArt;
  id: string;
  nummer: string | null;
  zusatz: string | null;
  kind: string | null;
  variant: string | null;
  typ: string | null;
  contact_id: string | null;
};

/**
 * Titel, Kontakt und Seite zu Belegen, Unterlagen und Aufgaben; was es nicht gibt, fehlt in der Map. Dieselbe Abfrage für einen
 * und für viele Bezüge, damit eine Liste nicht je Zeile fragt.
 */
export async function bezugAngaben(bezuege: readonly Bezug<KommentarArt>[], q: Db | Tx = db): Promise<Map<string, BezugAngaben>> {
  if (bezuege.length === 0) return new Map();
  const ids = sql`= any(${sql.param([...new Set(bezuege.map(({ id }) => id))])}::uuid[])`;
  const zeilen = await q.execute<Zeile>(sql`
    select 'angebot' as art, id, number as nummer, null as zusatz, null as kind, null as variant, null as typ,
      haben_openbuch_kontakt(id, contact_id) as contact_id from quotes where id ${ids}
    union all select 'auftragsbestaetigung', id, number, null, null, null, null, haben_openbuch_kontakt(id, contact_id) from order_confirmations where id ${ids}
    union all select 'lieferschein', id, number, null, null, null, null, haben_openbuch_kontakt(id, contact_id) from delivery_notes where id ${ids}
    union all select 'rechnung', id, number, null, kind::text, variant, document_type, haben_openbuch_kontakt(id, contact_id) from invoices where id ${ids}
    union all select 'beleg', id, nullif(invoice_number, ''), coalesce(nullif(supplier_name, ''), filename), null, null, null,
      haben_openbuch_kontakt(id, supplier_contact_id) from documents where id ${ids}
    union all select 'unterlage', id, null, label, null, null, null, contact_id from contact_files where id ${ids}
    union all select 'aufgabe', id, null, titel, null, null, null, contact_id from openbuch_aufgaben where id ${ids}`);
  return new Map(zeilen.map((zeile) => [zeile.id, angaben(zeile)]));
}

function angaben({ art, id, nummer, zusatz, kind, variant, typ, contact_id: contactId }: Zeile): BezugAngaben {
  if (art === "unterlage") return { titel: `Unterlage „${zusatz}“`, contactId, pfad: `/kontakte/${contactId}` };
  if (art === "aufgabe") return { titel: `Aufgabe „${zusatz}“`, contactId, pfad: `/aufgaben?aufgabe=${id}` };
  return { titel: belegTitel(art, { nummer, zusatz, kind, variant, typ }), contactId, pfad: belegPfad({ art, id }) };
}

const NAME = { angebot: "Angebot", auftragsbestaetigung: "Auftragsbestätigung", lieferschein: "Lieferschein" } as const;

/** Name eines Belegs in einem Satz; ein Entwurf hat noch keine Nummer */
export function belegTitel(art: Bezug["art"], b: Pick<Zeile, "nummer" | "zusatz" | "kind" | "variant" | "typ">): string {
  if (art === "beleg") return `Beleg ${[b.zusatz, b.nummer].filter(Boolean).join(" ")}`;
  const name = art === "rechnung" ? invoiceTitle(...([b.kind, b.variant, b.typ] as Parameters<typeof invoiceTitle>)) : NAME[art];
  return b.nummer ? `${name} ${b.nummer}` : `${name} (Entwurf)`;
}

export async function bezugVon(bezug: Bezug<KommentarArt>, q: Db | Tx = db): Promise<BezugAngaben> {
  const gefunden = (await bezugAngaben([bezug], q)).get(bezug.id);
  if (!gefunden) throw new UserError("Das gibt es nicht mehr. Lade die Seite neu.");
  return gefunden;
}

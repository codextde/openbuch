/** Zuordnungen der Tags in der Zeitleiste eines Kontakts (drizzle-openbuch/crm_0001_verlauf.sql): je Objektart eine Spalte */
export const OBJEKT_TABELLE = "openbuch_tag_links";

export const OBJEKT_SPALTE = {
  notiz: "note_id",
  unterlage: "contact_file_id",
  aufgabe: "aufgabe_id",
  angebot: "quote_id",
  auftragsbestaetigung: "order_confirmation_id",
  lieferschein: "delivery_note_id",
  rechnung: "invoice_id",
} as const;

export type TagObjekt = keyof typeof OBJEKT_SPALTE;
export const OBJEKT_ARTEN = Object.keys(OBJEKT_SPALTE) as TagObjekt[];

export const OBJEKT_ZUORDNUNGEN = Object.values(OBJEKT_SPALTE).map((owner) => ({ table: OBJEKT_TABELLE, owner }));

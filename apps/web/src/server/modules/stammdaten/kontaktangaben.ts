import { anzeigename, glnProblem, istPersonenname, MAX_ANREDE, normalizeGln, type Personenname } from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { ContactError } from "./contact-feldpruefung.ts";
import { kontaktangaben as tabelle, personenangaben } from "../../db/openbuch/kontakte.ts";

/*
 * Angaben am Kontakt, die OpenBuch neben denen von Haben führt: Name in Teilen, Steuernummer und GLN. Der Name in Teilen
 * bestimmt `contacts.name` und `contact_persons.name`; Suche, Listen und E-Rechnung lesen weiter nur dieses eine Feld.
 */

export const personennameSchema = z
  .object({
    anrede: z.string().trim().max(MAX_ANREDE, `Anrede: höchstens ${MAX_ANREDE} Zeichen`).default(""),
    titel: z.string().trim().max(50, "Titel: höchstens 50 Zeichen").default(""),
    vorname: z.string().trim().max(100, "Vorname: höchstens 100 Zeichen").default(""),
    nachname: z.string().trim().max(100, "Nachname: höchstens 100 Zeichen").default(""),
  })
  .refine((person) => istPersonenname(person), { message: "Vor- oder Nachname fehlt", path: ["nachname"] });

export const glnSchema = z
  .string()
  .transform(normalizeGln)
  .superRefine((gln, ctx) => {
    const problem = glnProblem(gln);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });

/** Felder im Schema des Kontakts (contact-input.ts); fehlt eines, bleibt es unverändert */
export const kontaktangabenFelder = {
  person: z
    .optional(z.nullable(personennameSchema))
    .describe("Privatperson mit Anrede, Titel, Vor- und Nachname; daraus entsteht name. null: Firma oder Name in einem Feld, fehlt: unverändert"),
  steuernummer: z
    .optional(z.string().trim().max(50, "Steuernummer: höchstens 50 Zeichen"))
    .describe("Steuernummer des Kontakts, frei wie auf seinem Schreiben; leer: keine, fehlt: unverändert"),
  gln: z
    .optional(glnSchema)
    .describe("GLN des Kontakts, 13 Ziffern; in der E-Rechnung die Käuferkennung (BT-46, Schema 0088). leer: keine, fehlt: unverändert"),
};

export interface Kontaktangaben {
  person: Personenname | null;
  steuernummer: string;
  gln: string;
  systemkontakt: "laufkundschaft" | null;
  zusammengefuehrtIn: string | null;
}

export interface KontaktangabenEingabe {
  person?: Partial<Personenname> | null | undefined;
  steuernummer?: string | undefined;
  gln?: string | undefined;
}

export const OHNE_ANGABEN: Kontaktangaben = { person: null, steuernummer: "", gln: "", systemkontakt: null, zusammengefuehrtIn: null };

const namensteile = ({ anrede, titel, vorname, nachname }: Personenname): Personenname => ({ anrede, titel, vorname, nachname });
const personAus = (zeile: Personenname): Personenname | null => (istPersonenname(zeile) ? namensteile(zeile) : null);

const angabenAus = (zeile: typeof tabelle.$inferSelect): Kontaktangaben => ({
  person: personAus(zeile),
  steuernummer: zeile.steuernummer,
  gln: zeile.gln,
  systemkontakt: zeile.systemkontakt,
  zusammengefuehrtIn: zeile.zusammengefuehrtIn,
});

export async function kontaktangaben(contactId: string, q: Db | Tx = db): Promise<Kontaktangaben> {
  const [zeile] = await q.select().from(tabelle).where(eq(tabelle.id, contactId));
  return zeile ? angabenAus(zeile) : OHNE_ANGABEN;
}

/** Statt eines zusammengeführten Kontakts der, in dem er aufgegangen ist */
export async function heutigeKontaktId<I extends string | null>(contactId: I, q: Db | Tx = db): Promise<I> {
  if (contactId === null) return contactId;
  return ((await kontaktangaben(contactId, q)).zusammengefuehrtIn ?? contactId) as I;
}

/** Der Kontakt und alle, die in ihm aufgegangen sind: Was an ihnen geändert oder geleert wurde, gilt auch für ihn */
export async function mitAufgegangenen(contactId: string, q: Db | Tx = db): Promise<string[]> {
  const aufgegangen = await q.select({ id: tabelle.id }).from(tabelle).where(eq(tabelle.zusammengefuehrtIn, contactId));
  return [contactId, ...aufgegangen.map(({ id }) => id)];
}

/** Zusammengeführte Kontakte zählen als einer */
export async function gleicherKontakt(a: string | null, b: string | null, q: Db | Tx = db): Promise<boolean> {
  return a === b || (a !== null && b !== null && (await heutigeKontaktId(a, q)) === (await heutigeKontaktId(b, q)));
}

/** Kontakt von heute mit seinen Angaben; statt eines zusammengeführten der, in dem er aufgegangen ist */
export async function heutigerKontaktVon(contactId: string, q: Db | Tx = db) {
  const ziel = await heutigeKontaktId(contactId, q);
  const [contact] = await q.select().from(schema.contacts).where(eq(schema.contacts.id, ziel));
  if (!contact) return null;
  const { person, steuernummer, gln, systemkontakt } = await kontaktangaben(ziel, q);
  return { ...contact, person, steuernummer, gln, systemkontakt };
}

/** Angaben aller Kontakte, die welche haben, oder nur dieser; für Listen, Export und Auswahl */
export async function alleKontaktangaben(q: Db | Tx = db, ids?: readonly string[]): Promise<Map<string, Kontaktangaben>> {
  const zeilen = await q
    .select()
    .from(tabelle)
    .where(ids && inArray(tabelle.id, [...ids]));
  return new Map(zeilen.map((zeile) => [zeile.id, angabenAus(zeile)]));
}

const vollstaendig = (person: Partial<Personenname>): Personenname => ({ anrede: "", titel: "", vorname: "", nachname: "", ...person });

/** Der Name folgt den Teilen, wenn die Eingabe welche nennt */
export function mitAnzeigename<I extends KontaktangabenEingabe & { name: string }>(input: I): I {
  const name = input.person ? anzeigename(vollstaendig(input.person)) : "";
  return name ? { ...input, name } : input;
}

/** Wer nur den Namen ändert (REST-API, Adressbuch), nimmt ihm die Teile, die nicht mehr dazu passen */
const andererName = (person: Personenname | null, name: string) => person !== null && anzeigename(person) !== name;

/** Schreibt nur genannte Felder und nur, wenn sich etwas ändert; ein Kontakt ohne solche Angaben bekommt keine Zeile */
export async function kontaktangabenSpeichern(
  tx: Tx,
  contactId: string,
  { person: genannt, steuernummer, gln, name }: KontaktangabenEingabe & { name: string },
): Promise<void> {
  const glnFehler = gln === undefined ? null : glnProblem(normalizeGln(gln));
  if (glnFehler) throw new ContactError(glnFehler, { felder: ["gln"] });
  const bisher = await kontaktangaben(contactId, tx);
  const person = genannt === undefined && andererName(bisher.person, name) ? null : genannt;
  const neu = {
    ...namensteile(person === undefined ? vollstaendig(bisher.person ?? {}) : vollstaendig(person ?? {})),
    steuernummer: steuernummer ?? bisher.steuernummer,
    gln: gln === undefined ? bisher.gln : normalizeGln(gln),
  };
  const stand = { ...vollstaendig(bisher.person ?? {}), steuernummer: bisher.steuernummer, gln: bisher.gln };
  if (JSON.stringify(neu) === JSON.stringify(stand)) return;
  await tx
    .insert(tabelle)
    .values({ id: contactId, ...neu })
    .onConflictDoUpdate({ target: tabelle.id, set: neu });
}

/** Name in Teilen je Ansprechpartner; wer keinen hat, fehlt */
export async function personenangabenVon(personIds: readonly string[], q: Pick<Tx, "select"> = db): Promise<Map<string, Personenname>> {
  if (personIds.length === 0) return new Map();
  const zeilen = await q
    .select()
    .from(personenangaben)
    .where(inArray(personenangaben.id, [...personIds]));
  return new Map(zeilen.flatMap((zeile) => (istPersonenname(zeile) ? [[zeile.id, namensteile(zeile)] as const] : [])));
}

export async function personenangabenSpeichern(tx: Tx, personId: string, person: Partial<Personenname> | null | undefined, name: string): Promise<void> {
  const bisher = (await personenangabenVon([personId], tx)).get(personId) ?? null;
  if (person === undefined && !andererName(bisher, name)) return;
  if (!person) {
    await tx.delete(personenangaben).where(eq(personenangaben.id, personId));
    return;
  }
  const werte = namensteile(vollstaendig(person));
  await tx
    .insert(personenangaben)
    .values({ id: personId, ...werte })
    .onConflictDoUpdate({ target: personenangaben.id, set: werte });
}

/**
 * Kontakt der „Laufkundschaft“: Belege an Kunden, die niemand als Kontakt speichert, zählen in Listen und Auswertungen für
 * ihn. Er entsteht mit dem ersten solchen Beleg und bekommt keine Kundennummer von selbst.
 */
export async function laufkundschaftId(q: Db | Tx = db): Promise<string | null> {
  const [zeile] = await q.select({ id: tabelle.id }).from(tabelle).where(eq(tabelle.systemkontakt, "laufkundschaft"));
  return zeile?.id ?? null;
}

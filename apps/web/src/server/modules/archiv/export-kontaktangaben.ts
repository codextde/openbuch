import { asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { belegKontakte, kontaktangaben, personenangaben } from "../../db/openbuch/kontakte.ts";
import { csv } from "./csv.ts";
import type { ArchiveFile } from "./export-zip.ts";

/** Name in Teilen, Steuernummer, GLN, Zusammenführungen und nachträglich zugeordnete Belege; Dateien nur, wo es etwas gibt */
export async function* kontaktangabenFiles(): AsyncGenerator<ArchiveFile> {
  const { contacts, contactPersons } = schema;
  const angaben = await db
    .select({ name: contacts.name, a: kontaktangaben })
    .from(kontaktangaben)
    .innerJoin(contacts, eq(contacts.id, kontaktangaben.id))
    .orderBy(asc(contacts.name), asc(contacts.id));
  if (angaben.length > 0) {
    yield {
      path: "stammdaten/kontakt-angaben.csv",
      content: csv(
        ["Kontakt", "Anrede", "Titel", "Vorname", "Nachname", "Steuernummer", "GLN", "Zusammengeführt mit (Kontakt-ID)", "Kontakt-ID"],
        angaben.map(({ name, a }) => [name, a.anrede, a.titel, a.vorname, a.nachname, a.steuernummer, a.gln, a.zusammengefuehrtIn, a.id]),
      ),
      compress: true,
    };
  }
  const personen = await db
    .select({ name: contactPersons.name, p: personenangaben })
    .from(personenangaben)
    .innerJoin(contactPersons, eq(contactPersons.id, personenangaben.id))
    .orderBy(asc(contactPersons.name), asc(contactPersons.id));
  if (personen.length > 0) {
    yield {
      path: "stammdaten/ansprechpartner-angaben.csv",
      content: csv(
        ["Ansprechpartner", "Anrede", "Titel", "Vorname", "Nachname", "Ansprechpartner-ID"],
        personen.map(({ name, p }) => [name, p.anrede, p.titel, p.vorname, p.nachname, p.id]),
      ),
      compress: true,
    };
  }
  const zuordnungen = await db.select().from(belegKontakte).orderBy(asc(belegKontakte.id));
  if (zuordnungen.length > 0) {
    yield {
      path: "stammdaten/laufkundschaft-zuordnungen.csv",
      content: csv(
        ["Art", "Beleg-ID", "Kontakt-ID"],
        zuordnungen.map((z) => [z.tabelle === "invoices" ? "Rechnung" : "Angebot", z.id, z.contactId]),
      ),
      compress: true,
    };
  }
}

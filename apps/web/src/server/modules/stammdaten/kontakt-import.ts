import { anzeigename } from "@haben/core";
import { CONTACT_FIELDS, contactCandidates, type ImportPerson, type KontaktZeile, type KontaktZusatz, type ColumnMapping, type CsvTable } from "@haben/import";
import type { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { contactNoteTextSchema, insertContactNote } from "./contact-notes.ts";
import { contactPersonInputSchema, insertContactPerson } from "./contact-persons.ts";
import { type ContactInput, contactSchema } from "./contacts.ts";
import { insertImportedContacts, schemaErrors } from "./csv-import.ts";

/*
 * Kontakte aus einer Tabelle mit allem, was neben den Grundfeldern dazugehört (docs/csv-import.md): Kontaktwege,
 * Bankverbindung, Lieferanschrift, Notiz und Ansprechpartner. Geprüft wird jede Zeile mit denselben Schemas wie im Formular,
 * damit das Übernehmen danach an keiner scheitert.
 */

/** Ein Kontakt aus der Datei; die beiden Personenkonten liest auch markReservedPlan */
export interface ImportKontakt {
  eingabe: z.output<typeof contactSchema>;
  personen: ImportPerson[];
  notiz: string;
  debitorNr: number | null;
  kreditorNr: number | null;
}

export type GepruefteZeile = Omit<KontaktZeile, "value"> & { value: ImportKontakt | null };

const LABEL: Record<string, string> = {
  kommunikation: "Kontaktwege",
  lieferanschriften: "Lieferanschrift",
  bankverbindungen: "Bankverbindung",
  paymentTermDays: "Zahlungsziel",
  person: "Name",
};

const meldungen = (error: z.ZodError) =>
  schemaErrors(error, [...CONTACT_FIELDS, ...Object.entries(LABEL).map(([key, label]) => ({ key, label, aliases: [] }))]);

/** Was contactSchema aus den Zusatzfeldern bekommt; eine Lieferanschrift wird nicht von selbst zur Vorgabe neuer Belege */
const zusatzEingabe = ({ person, steuernummer, gln, kommunikation, bankverbindung, lieferanschrift, zahlungsziel }: KontaktZusatz): Partial<ContactInput> => ({
  person,
  steuernummer,
  gln,
  kommunikation,
  ...(bankverbindung ? { bankverbindungen: [bankverbindung] } : {}),
  ...(lieferanschrift ? { lieferanschriften: [{ ...lieferanschrift, vorgabe: false }] } : {}),
  ...(zahlungsziel === null ? {} : { paymentTermDays: zahlungsziel }),
});

export const personEingabe = ({ person, ...angaben }: ImportPerson) => ({ name: anzeigename(person), person, ...angaben });

function pruefe(zeile: KontaktZeile): GepruefteZeile {
  if (!zeile.value) return { ...zeile, value: null };
  const grund = { ...zeile.value, defaultFormat: null, language: "de" as const };
  // Erst die Grundfelder: Eine falsche E-Mail-Adresse stünde sonst ein zweites Mal unter „Kontaktwege“
  const einfach = contactSchema.safeParse(grund);
  const ganz = einfach.success ? contactSchema.safeParse({ ...grund, ...zusatzEingabe(zeile.zusatz) }) : einfach;
  const personen = zeile.personen.flatMap((p) => {
    const { error } = contactPersonInputSchema.safeParse(personEingabe(p));
    return error ? error.issues.map((issue) => `Ansprechpartner ${anzeigename(p.person)}: ${issue.message}`) : [];
  });
  const { notiz } = zeile.zusatz;
  const errors = [
    ...zeile.errors,
    ...(ganz.success ? [] : meldungen(ganz.error)),
    ...personen,
    ...(notiz ? (contactNoteTextSchema.safeParse(notiz).error?.issues ?? []).map((issue) => issue.message) : []),
  ];
  if (!ganz.success || errors.length > 0) return { ...zeile, value: null, errors };
  const { debitorNr = null, kreditorNr = null } = ganz.data;
  return { ...zeile, value: { eingabe: ganz.data, personen: zeile.personen, notiz, debitorNr, kreditorNr } };
}

export const gepruefteKontakte = (table: CsvTable, mapping: ColumnMapping): GepruefteZeile[] => contactCandidates(table, mapping).map(pruefe);

export async function importierteKontakteAnlegen(tx: Tx, actor: string, kontakte: readonly ImportKontakt[]): Promise<number> {
  const ids = await insertImportedContacts(
    tx,
    kontakte.map((k) => k.eingabe),
  );
  for (const { eingabe, personen, notiz } of kontakte) {
    const contactId = ids.get(eingabe)!;
    for (const person of personen) await insertContactPerson(tx, actor, contactId, personEingabe(person));
    if (notiz) await insertContactNote(tx, actor, contactId, { text: notiz });
  }
  return kontakte.length;
}

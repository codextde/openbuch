import { jeSchluessel, normalizeUstId, skontoProblem } from "@haben/core";
import type { PlannedRow } from "@haben/import";
import { eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { tagsOfContacts } from "../tags/index.ts";
import { insertContactNote } from "./contact-notes.ts";
import { insertContactPerson } from "./contact-persons.ts";
import { ContactError, updateContact } from "./contacts.ts";
import { planContactImport } from "./csv-import.ts";
import { type FeldAenderung, kontaktAenderung, type KontaktAenderung, type VorhandenerKontakt } from "./kontakt-aenderungen.ts";
import { type GepruefteZeile, importierteKontakteAnlegen, type ImportKontakt, personEingabe } from "./kontakt-import.ts";
import { alleKontaktangaben, OHNE_ANGABEN, personenangabenVon } from "./kontaktangaben.ts";

/*
 * Kontaktimport, der vorhandene Kontakte aktualisiert (docs/csv-import.md). Zugeordnet wird über Kunden- und Lieferantennummer
 * und Personenkonto, sonst über die USt-IdNr., sonst über den genau gleichen Namen; eine gleiche E-Mail-Adresse reicht nicht.
 * Führen die Merkmale zu verschiedenen Kontakten oder heißt nur eine andere Firma genauso, ist die Zeile ein Fehler, damit
 * nichts am falschen Kontakt landet.
 */

export type KontaktImportZeile =
  | PlannedRow<ImportKontakt>
  | { line: number; title: string; status: "geaendert"; value: KontaktAenderung; message: string | null; aenderungen: FeldAenderung[] }
  | { line: number; title: string; status: "unveraendert"; value: null; message: string | null };

/** Alle Kontakte mit dem, was die Datei ändern kann, ohne Laufkundschaft und zusammengeführte */
async function bestand(q: Db | Tx): Promise<VorhandenerKontakt[]> {
  const { contacts, contactPersons, contactNotes } = schema;
  const angaben = await alleKontaktangaben(q);
  const kontakte = (await q.select().from(contacts)).filter(({ id }) => {
    const { systemkontakt, zusammengefuehrtIn } = angaben.get(id) ?? OHNE_ANGABEN;
    return !systemkontakt && !zusammengefuehrtIn;
  });
  const personen = (await q.select().from(contactPersons)).filter((p) => p.deactivatedAt === null);
  const teile = await personenangabenVon(
    personen.map((p) => p.id),
    q,
  );
  const personenJe = jeSchluessel(personen, (p) => p.contactId);
  const notizenJe = jeSchluessel(await q.select({ contactId: contactNotes.contactId, text: contactNotes.text }).from(contactNotes), (n) => n.contactId);
  const tags = await tagsOfContacts(
    kontakte.map(({ id }) => id),
    q,
  );
  return kontakte.map((contact) => {
    const { person, steuernummer, gln } = angaben.get(contact.id) ?? OHNE_ANGABEN;
    return {
      contact: { ...contact, person, steuernummer, gln },
      personen: (personenJe.get(contact.id) ?? []).map((p) => ({ ...p, person: teile.get(p.id) ?? null })),
      notizen: (notizenJe.get(contact.id) ?? []).map((n) => n.text),
      tags: (tags.get(contact.id) ?? []).map((tag) => tag.name),
    };
  });
}

const NUMMERN = [
  ["kundennummer", "Kundennummer"],
  ["lieferantennummer", "Lieferantennummer"],
  ["debitorNr", "Debitor"],
  ["kreditorNr", "Kreditor"],
] as const;

const klein = (wert: string | number | null | undefined) =>
  String(wert ?? "")
    .trim()
    .toLowerCase();

/** Das Skonto des Kontakts gilt weiter; ein kürzeres Zahlungsziel lehnt erst das Speichern ab, und mit ihm die ganze Datei */
function zahlungszielProblem({ contact }: VorhandenerKontakt, { eingabe }: ImportKontakt): string | null {
  const problem = contact.skonto && eingabe.paymentTermDays != null ? skontoProblem(contact.skonto, eingabe.paymentTermDays) : null;
  return problem && `Zahlungsziel: ${problem}`;
}

/** Sucht den Kontakt einer Zeile; `fehler`, wenn es mehrere sein könnten */
function zuordnung(alle: readonly VorhandenerKontakt[]) {
  const nach = (wert: (k: VorhandenerKontakt["contact"]) => string) => jeSchluessel(alle, (k) => wert(k.contact));
  const nummern = NUMMERN.map(([key, label]) => ({ key, label, je: nach((c) => klein(c[key])) }));
  const ustIds = nach((c) => normalizeUstId(c.ustId));
  const namen = nach((c) => klein(c.name));
  return ({ value: { eingabe } }: GepruefteZeile & { value: ImportKontakt }): { kontakt: VorhandenerKontakt | null; fehler: string | null } => {
    const ueberNummer = nummern.flatMap(({ key, je }) => (klein(eingabe[key]) ? (je.get(klein(eingabe[key])) ?? []) : []));
    const ustId = normalizeUstId(eingabe.ustId);
    const ueberUstId = ustId ? (ustIds.get(ustId) ?? []) : [];
    const [stufe] = [ueberNummer, ueberUstId].filter((treffer) => treffer.length > 0);
    const verschiedene = [...new Set(stufe ?? namen.get(klein(eingabe.name)) ?? [])];
    if (verschiedene.length > 1) return { kontakt: null, fehler: `Passt zu mehreren Kontakten: ${verschiedene.map((k) => k.contact.name).join(", ")}` };
    const kontakt = verschiedene[0] ?? null;
    if (!stufe && kontakt && ustId && kontakt.contact.ustId && normalizeUstId(kontakt.contact.ustId) !== ustId) {
      return {
        kontakt: null,
        fehler: `Am Kontakt „${kontakt.contact.name}“ steht eine andere USt-IdNr. (${kontakt.contact.ustId}); lege eine zweite Firma mit diesem Namen von Hand an`,
      };
    }
    // Woran ein Kontakt zu erkennen ist, ändert keine Datei: Die Zeile meint dann wohl einen anderen
    const anders =
      kontakt && nummern.find(({ key }) => klein(kontakt.contact[key]) && klein(eingabe[key]) && klein(kontakt.contact[key]) !== klein(eingabe[key]));
    return anders
      ? { kontakt: null, fehler: `Am Kontakt „${kontakt.contact.name}“ steht ${anders.label} ${kontakt.contact[anders.key]}` }
      : { kontakt, fehler: null };
  };
}

export async function planContactUpdateImport(q: Db | Tx, zeilen: readonly GepruefteZeile[]): Promise<KontaktImportZeile[]> {
  const finde = zuordnung(await bestand(q));
  const zeileJe = new Map<string, number>();
  const rest: GepruefteZeile[] = [];
  const geplant: KontaktImportZeile[] = [];
  for (const zeile of zeilen) {
    const { line, title, value } = zeile;
    const { kontakt, fehler } = value ? finde({ ...zeile, value }) : { kontakt: null, fehler: null };
    if (!value || (!kontakt && !fehler)) {
      rest.push(zeile);
      continue;
    }
    const doppelt = kontakt ? zeileJe.get(kontakt.contact.id) : undefined;
    const problem = kontakt ? zahlungszielProblem(kontakt, value) : null;
    if (!kontakt || doppelt !== undefined || problem) {
      geplant.push({ line, title, status: "fehler", value: null, message: fehler ?? problem ?? `Derselbe Kontakt wie in Zeile ${doppelt}` });
      continue;
    }
    zeileJe.set(kontakt.contact.id, line);
    const aenderung = kontaktAenderung(kontakt, { ...zeile, value });
    const message = [kontakt.contact.archivedAt && "Der Kontakt ist archiviert", ...aenderung.hinweise, zeile.hint].filter(Boolean).join("; ") || null;
    geplant.push(
      aenderung.aenderungen.length === 0
        ? { line, title, status: "unveraendert", value: null, message }
        : {
            line,
            title,
            status: "geaendert",
            value: aenderung,
            message,
            aenderungen: aenderung.aenderungen,
          },
    );
  }
  return [...geplant, ...(await planContactImport(q, rest))].sort((a, b) => a.line - b.line);
}

export async function applyContactUpdateImport(tx: Tx, actor: string, rows: readonly KontaktImportZeile[]): Promise<{ created: number; updated: number }> {
  const { contactPersons } = schema;
  const geaendert = rows.filter((row) => row.status === "geaendert");
  for (const { line, title, value } of geaendert) {
    // Scheitert ein Kontakt, ändert sich keiner; die Meldung nennt, welcher es war
    await updateContact(actor, value.id, value.eingabe, undefined, [], value.version, tx).catch((error: unknown) => {
      throw error instanceof ContactError ? new ContactError(`Zeile ${line}, ${title}: ${error.message}`) : error;
    });
    for (const person of value.neuePersonen) await insertContactPerson(tx, actor, value.id, personEingabe(person));
    for (const { id, person } of value.geaendertePersonen) {
      const { telefon, email, funktion } = person;
      await tx.update(contactPersons).set({ telefon, email, funktion }).where(eq(contactPersons.id, id));
    }
    if (value.notiz) await insertContactNote(tx, actor, value.id, { text: value.notiz });
  }
  const created = await importierteKontakteAnlegen(
    tx,
    actor,
    rows.flatMap((row) => (row.status === "neu" ? [row.value] : [])),
  );
  return { created, updated: geaendert.length };
}

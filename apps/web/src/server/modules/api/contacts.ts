import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { gespeicherteKontaktVorgabe, kontaktBankverbindungen, kontaktwege } from "@haben/core";
import {
  alleKontaktangaben,
  alleKontaktVorgaben,
  contactSchema as contactInputSchema,
  createContact,
  contactsByIds,
  createContactForReference,
  findContactByReference,
  getContact,
  kontaktangaben,
  kontaktVorgaben,
  OHNE_ANGABEN,
  setContactArchived,
  setzeKontaktVorgaben,
  updateContact,
  type Contact,
  type ContactReference,
  type Kontaktangaben,
} from "../stammdaten/index.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import type { ContactDefaults } from "../../db/openbuch/zahlungsbedingungen.ts";
import { tagsOfContacts } from "../tags/index.ts";
import { repeatWhenDraftChanged } from "./draft-changed.ts";
import { fail, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { bankdatenAbsage, verdeckt } from "./openbuch/bankdaten.ts";
import { kontaktvorgabenAus, kontaktvorgabenOut } from "./openbuch/kontaktvorgaben.ts";
import { abgleichProblem, idsVon, inReihenfolge, seitenAntwort, verzeichnisSeite } from "./openbuch/verzeichnis.ts";
import { CONTACT_DEFAULTS, contactCreateSchema, contactPatchSchema, contactQuerySchema, type contactSchema } from "./contacts-schemas.ts";

/*
 * Kontakte über die REST-API: auflisten, lesen, anlegen, ändern. Löschen geht nur in Haben (#3830), Kontakte sind versioniert.
 * Mit externalSource und externalId findet ein Dienst seine Kontakte wieder (#3500), Anlegen damit ist idempotent.
 */

type ContactOut = z.output<typeof contactSchema>;

export function contactOut(
  contact: Contact,
  baseUrl: string,
  tags: readonly { name: string }[],
  angaben: Kontaktangaben = OHNE_ANGABEN,
  vorgaben?: ContactDefaults,
): ContactOut {
  return {
    id: contact.id,
    kundennummer: contact.kundennummer,
    name: contact.name,
    adresszusatz: contact.adresszusatz,
    strasse: contact.strasse,
    plz: contact.plz,
    ort: contact.ort,
    land: contact.land,
    email: contact.email,
    telefon: contact.telefon,
    kommunikation: kontaktwege(contact),
    ustId: contact.ustId,
    iban: contact.iban,
    bankverbindungen: kontaktBankverbindungen(contact).map((b) => ({ ...b })),
    leitwegId: contact.leitwegId,
    unsereLieferantennummer: contact.unsereLieferantennummer,
    anrede: contact.anrede,
    buyerOrderReference: contact.buyerOrderReference,
    contractReference: contact.contractReference,
    hourlyRateCents: contact.hourlyRateCents,
    isCustomer: contact.isCustomer,
    isSupplier: contact.isSupplier,
    isSammelkontakt: contact.isSammelkontakt,
    kundenart: contact.kundenart,
    defaultFormat: contact.defaultFormat,
    language: contact.language,
    paymentTermDays: contact.paymentTermDays,
    ...kontaktvorgabenOut(vorgaben),
    taxTreatment: gespeicherteKontaktVorgabe(contact.taxTreatment),
    taxExemption: contact.taxExemption,
    eInvoiceExemption: contact.eInvoiceExemption,
    paymentReminders: contact.paymentReminders,
    lieferanschriften: contact.lieferanschriften.map((address) => ({ adresszusatz: "", bezeichnung: "", art: "lieferung", email: "", gln: "", ...address })),
    person: angaben.person,
    steuernummer: angaben.steuernummer,
    gln: angaben.gln,
    tags: tags.map((tag) => tag.name),
    externalSource: contact.externalSource,
    externalId: contact.externalId,
    version: contact.version,
    archived: contact.archivedAt !== null,
    url: `${baseUrl}/kontakte/${contact.id}`,
    createdAt: contact.createdAt.toISOString(),
    updatedAt: contact.updatedAt.toISOString(),
  };
}

/**
 * Eingabe der Oberfläche aus einem gespeicherten Kontakt, für Änderungen einzelner Felder. Mit allen Feldern des
 * Schemas: Was hier fehlt, setzte contactSchema auf seine Vorgabe zurück (etwa einen Lieferanten wieder auf Kunde). Ohne
 * IBAN und Bankverbindungen: Sie bleiben, wenn der Aufruf sie nicht nennt.
 */
function inputOf(contact: Contact) {
  const { kundennummer, name, strasse, plz, ort, land, email, telefon, ustId, leitwegId, defaultFormat, language, isCustomer, isSupplier } = contact;
  return {
    kundennummer: kundennummer ?? "",
    name,
    adresszusatz: contact.adresszusatz,
    strasse,
    plz,
    ort,
    land,
    email,
    telefon,
    ustId,
    leitwegId,
    defaultFormat,
    language,
    isCustomer,
    isSupplier,
    lieferantennummer: contact.lieferantennummer ?? "",
    unsereLieferantennummer: contact.unsereLieferantennummer,
    // Die Vorschrift nur mit ihrer Behandlung (#2512): So ändert ein PATCH die eine, ohne die andere zu verlieren
    taxTreatment: gespeicherteKontaktVorgabe(contact.taxTreatment),
    taxExemption: contact.taxExemption,
  };
}

/** Eingabe für contactSchema: der Kontakt mit diesen geänderten Feldern */
export const kontaktMit = (contact: Contact, felder: object) => ({ ...inputOf(contact), ...felder });

/** Ein Kontakt samt seiner Tags für die Antwort */
async function contactWithTags(contact: Contact, { baseUrl, scopes }: ApiRequest): Promise<ContactOut> {
  const tags = await tagsOfContacts([contact.id]);
  const vorgaben = await kontaktVorgaben(db, contact.id);
  return verdeckt(contactOut(contact, baseUrl, tags.get(contact.id) ?? [], await kontaktangaben(contact.id), vorgaben), scopes);
}

/** Auswahl von GET /kontakte über die Tabelle contacts */
function auswahl({ q, archived, role, externalSource, externalId }: z.output<typeof contactQuerySchema>) {
  const { contacts } = schema;
  return and(
    archived === "true" ? undefined : isNull(contacts.archivedAt),
    role && eq(role === "kunde" ? contacts.isCustomer : contacts.isSupplier, true),
    q ? or(...[contacts.name, contacts.email, contacts.kundennummer].map((feld) => sql`strpos(lower(${feld}), lower(${q})) > 0`)) : undefined,
    externalSource ? eq(contacts.externalSource, externalSource) : undefined,
    externalId ? eq(contacts.externalId, externalId) : undefined,
  );
}

export async function listContactsHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(contactQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { limit, offset, number, updatedSince, cursor, sort } = query.data;
  const filter = { number, updatedSince, cursor, sort };
  const problem = abgleichProblem(filter, offset);
  if (problem) return problem;
  const seite = await verzeichnisSeite({ arten: ["kontakt"], filter, limit, offset, heute: request.today, wo: { kontakt: auswahl(query.data) } });
  const ids = idsVon(seite);
  const [rows, tags, angaben, vorgaben] = await Promise.all([
    contactsByIds(ids),
    tagsOfContacts(ids),
    alleKontaktangaben(db, ids),
    alleKontaktVorgaben(db, ids),
  ]);
  const data = inReihenfolge(seite, rows).map((c) =>
    verdeckt(contactOut(c, request.baseUrl, tags.get(c.id) ?? [], angaben.get(c.id), vorgaben.get(c.id)), request.scopes),
  );
  return ok(seitenAntwort(seite, data, query.data));
}

export async function getContactHandler(request: ApiRequest): Promise<ApiResult> {
  const found = await getContact(request.params.id!);
  return found ? ok(await contactWithTags(found.contact, request)) : notFound("Kontakt nicht gefunden.");
}

/** Schreibt die genannten Vorgaben an den Kontakt und liefert ihn mit seinem neuen Stand */
async function mitVorgaben(actor: string, contact: Contact, vorgaben: Partial<ContactDefaults>): Promise<Contact> {
  if (Object.keys(vorgaben).length === 0) return contact;
  await withActor(actor, (tx) => setzeKontaktVorgaben(tx, contact.id, vorgaben));
  return (await getContact(contact.id))?.contact ?? contact;
}

/** Referenz aus der geprüften Eingabe: undefined ohne Angabe, null zum Entfernen (nur PATCH) */
function referenceOf({ externalSource, externalId }: { externalSource?: string | null; externalId?: string | null }): ContactReference | null | undefined {
  if (externalSource === undefined || externalId === undefined) return undefined;
  return externalSource === null || externalId === null ? null : { externalSource, externalId };
}

/**
 * Neuer Kontakt. Mit externer Referenz idempotent wie POST /rechnungen: Gibt es sie schon, kommt dieser Kontakt
 * unverändert mit 200 zurück statt eines Duplikats.
 */
export async function createContactHandler(request: ApiRequest): Promise<ApiResult> {
  const shape = validate(contactCreateSchema, request.body);
  if ("failure" in shape) return shape.failure;
  const absage = bankdatenAbsage(request, true);
  if (absage) return absage;
  // Geprüft und bereinigt wird mit dem Schema der Oberfläche, auf den unveränderten Eingaben samt Vorgaben
  const bedingung = await kontaktvorgabenAus(shape.data);
  if ("failure" in bedingung) return bedingung.failure;
  const input = validate(contactInputSchema, { ...CONTACT_DEFAULTS, ...(request.body as object), ...bedingung.kontakt });
  if ("failure" in input) return input.failure;
  const reference = referenceOf(shape.data);
  const { contact, created } = reference
    ? await createContactForReference(request.actor, input.data, reference)
    : { contact: await createContact(request.actor, input.data), created: true };
  const fertig = created ? await mitVorgaben(request.actor, contact, bedingung.vorgaben) : contact;
  return ok(await contactWithTags(fertig, request), created ? 201 : 200, { Location: `/api/v1/kontakte/${contact.id}` });
}

export const updateContactHandler = repeatWhenDraftChanged(update, "Der Kontakt");

async function update(request: ApiRequest): Promise<ApiResult | null> {
  const shape = validate(contactPatchSchema, request.body);
  if ("failure" in shape) return shape.failure;
  const absage = bankdatenAbsage(request);
  if (absage) return absage;
  const found = await getContact(request.params.id!);
  if (!found) return notFound("Kontakt nicht gefunden.");
  const bedingung = await kontaktvorgabenAus(shape.data);
  if ("failure" in bedingung) return bedingung.failure;
  const input = validate(contactInputSchema, { ...inputOf(found.contact), ...(request.body as object), ...bedingung.kontakt });
  if ("failure" in input) return input.failure;
  const reference = referenceOf(shape.data);
  const owner = reference ? await findContactByReference(reference) : null;
  if (owner && owner.id !== found.contact.id) return fail("conflict", `Diese Referenz trägt schon der Kontakt „${owner.name}“.`, { existingId: owner.id });
  const { id, version } = found.contact;
  const { archived } = shape.data;
  // Nach den Feldern im Body, damit keine Vorgabe des Schemas aus dem Archivieren zwei Versionen macht
  const nurArchiv = archived !== undefined && Object.keys(request.body as object).length === 1;
  const saved = nurArchiv
    ? found.contact
    : await updateContact(request.actor, id, input.data, reference, [], version).catch(async (error: unknown) => {
        // Inzwischen geändert oder gelöscht: von vorn am neuen Stand, sonst kämen die alten Werte der übrigen Felder zurück (#3989)
        if ((await getContact(id))?.contact.version !== version) return null;
        throw error;
      });
  if (!saved) return null;
  const fertig = await mitVorgaben(request.actor, saved, bedingung.vorgaben);
  if (archived === undefined || archived === (found.contact.archivedAt !== null)) return ok(await contactWithTags(fertig, request));
  await setContactArchived(request.actor, id, archived);
  const danach = await getContact(id);
  return danach ? ok(await contactWithTags(danach.contact, request)) : notFound("Kontakt nicht gefunden.");
}

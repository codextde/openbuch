import { z } from "zod";
import {
  contactNoteTextSchema,
  contactPersonInputSchema,
  createContactNote,
  createContactPerson,
  deleteContactNote,
  deleteContactPerson,
  getContact,
  listContactNotes,
  listContactPersons,
  setContactPersonActive,
  updateContactNote,
  updateContactPerson,
  type ContactNote,
  type ContactPerson,
} from "../../stammdaten/index.ts";
import { fail, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas, responseSchemas, timestamp } from "../schemas.ts";

/*
 * Ansprechpartner und interne Notizen eines Kontakts. Notizen haben ein eigenes Recht: Sie sind nur für den Inhaber gedacht,
 * und wer Kontakte liest, bekommt sie nicht.
 */

const KONTAKT_FEHLT = "Kontakt nicht gefunden.";
const PERSON_FEHLT = "Ansprechpartner nicht gefunden.";
const NOTIZ_FEHLT = "Notiz nicht gefunden.";

const feld = contactPersonInputSchema.shape;
const personFelder = {
  name: feld.name.describe("Voller Name; mit person setzt OpenBuch ihn daraus zusammen"),
  email: feld.email,
  telefon: feld.telefon,
  funktion: feld.funktion.describe("Funktion im Unternehmen, steht nur in OpenBuch"),
  abteilung: feld.abteilung.describe("Eigene Zeile im Adressfeld zwischen Firma und Name"),
  anrede: feld.anrede.describe("Briefanrede für {anrede}, etwa „Sehr geehrte Frau Muster“"),
  isDefault: feld.isDefault.describe("Standard für neue Belege; löst den bisherigen ab"),
  person: feld.person.describe("Anrede, Titel, Vor- und Nachname einzeln; null = Name in einem Feld"),
};
const personCreateSchema = z.strictObject(personFelder).register(requestSchemas, { id: "ContactPersonCreate" });
const personPatchSchema = z
  .strictObject({
    name: personFelder.name.optional(),
    email: feld.email.unwrap().optional(),
    telefon: feld.telefon.unwrap().optional(),
    funktion: feld.funktion.unwrap().optional(),
    abteilung: feld.abteilung.unwrap().optional(),
    anrede: feld.anrede.unwrap().optional(),
    isDefault: feld.isDefault.unwrap().optional(),
    person: personFelder.person,
    active: z.boolean().optional().describe("false deaktiviert: nicht mehr wählbar, auf Belegen bleibt die Person"),
  })
  .register(requestSchemas, { id: "ContactPersonPatch" });

const personSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    telefon: z.string(),
    funktion: z.string(),
    abteilung: z.string(),
    anrede: z.string(),
    isDefault: z.boolean(),
    person: feld.person.unwrap(),
    active: z.boolean(),
  })
  .register(responseSchemas, { id: "ContactPerson" });
z.object({ data: z.array(personSchema) }).register(responseSchemas, { id: "ContactPersonList" });

const notizInput = z.strictObject({ text: contactNoteTextSchema }).register(requestSchemas, { id: "ContactNoteInput" });
const notizSchema = z
  .object({
    id: z.uuid(),
    text: z.string(),
    createdAt: timestamp,
    createdBy: z.string().nullable().describe("Name des Zugangs; null = ein Dienst oder eine Übernahme"),
    updatedAt: timestamp.nullable(),
  })
  .register(responseSchemas, { id: "ContactNote" });
z.object({ data: z.array(notizSchema) }).register(responseSchemas, { id: "ContactNoteList" });

const personOut = ({ contactId: _contactId, deactivatedAt, ...person }: ContactPerson): z.output<typeof personSchema> => ({
  ...person,
  active: deactivatedAt === null,
});

const notizOut = (n: ContactNote): z.output<typeof notizSchema> => ({
  id: n.id,
  text: n.text,
  createdAt: n.createdAt.toISOString(),
  createdBy: n.createdByName,
  updatedAt: n.updatedAt?.toISOString() ?? null,
});

const kontaktFehlt = async ({ params }: ApiRequest): Promise<ApiResult | null> => ((await getContact(params.id!)) ? null : notFound(KONTAKT_FEHLT));

/** Die Person, nur wenn sie zum Kontakt in der Adresse gehört */
const personVon = async ({ params }: ApiRequest) => (await listContactPersons(params.id!)).find((person) => person.id === params.personId);
const notizVon = async ({ params }: ApiRequest) => (await listContactNotes(params.id!)).find((notiz) => notiz.id === params.notizId);

async function listPersons(request: ApiRequest): Promise<ApiResult> {
  return (await kontaktFehlt(request)) ?? ok({ data: (await listContactPersons(request.params.id!)).map(personOut) });
}

async function createPerson(request: ApiRequest): Promise<ApiResult> {
  const input = validate(personCreateSchema, request.body);
  if ("failure" in input) return input.failure;
  const fehlt = await kontaktFehlt(request);
  if (fehlt) return fehlt;
  const personId = await createContactPerson(request.actor, request.params.id!, input.data);
  const person = await personVon({ ...request, params: { ...request.params, personId } });
  return person ? ok(personOut(person), 201) : notFound(PERSON_FEHLT);
}

async function updatePerson(request: ApiRequest): Promise<ApiResult> {
  const input = validate(personPatchSchema, request.body);
  if ("failure" in input) return input.failure;
  const bisher = await personVon(request);
  if (!bisher) return notFound(PERSON_FEHLT);
  const { active, ...felder } = input.data;
  if (active === false && felder.isDefault) return fail("unprocessable", "Ein deaktivierter Ansprechpartner kann nicht der Standard sein.");
  // Zuerst aktivieren: Nur eine aktive Person kann der Standard werden
  if (active) await setContactPersonActive(request.actor, bisher.id, true);
  if (Object.keys(felder).length > 0) {
    const { name, email, telefon, funktion, abteilung, anrede, isDefault } = bisher;
    await updateContactPerson(request.actor, bisher.id, { name, email, telefon, funktion, abteilung, anrede, isDefault, ...felder });
  }
  if (active === false) await setContactPersonActive(request.actor, bisher.id, false);
  const danach = await personVon(request);
  return danach ? ok(personOut(danach)) : notFound(PERSON_FEHLT);
}

async function deletePerson(request: ApiRequest): Promise<ApiResult> {
  if (!(await personVon(request))) return notFound(PERSON_FEHLT);
  await deleteContactPerson(request.actor, request.params.personId!);
  return noContent();
}

async function listNotes(request: ApiRequest): Promise<ApiResult> {
  return (await kontaktFehlt(request)) ?? ok({ data: (await listContactNotes(request.params.id!)).map(notizOut) });
}

async function createNote(request: ApiRequest): Promise<ApiResult> {
  const input = validate(notizInput, request.body);
  if ("failure" in input) return input.failure;
  const fehlt = await kontaktFehlt(request);
  if (fehlt) return fehlt;
  const notizId = await createContactNote(request.actor, request.params.id!, input.data.text);
  const notiz = await notizVon({ ...request, params: { ...request.params, notizId } });
  return notiz ? ok(notizOut(notiz), 201) : notFound(NOTIZ_FEHLT);
}

async function updateNote(request: ApiRequest): Promise<ApiResult> {
  const input = validate(notizInput, request.body);
  if ("failure" in input) return input.failure;
  if (!(await notizVon(request))) return notFound(NOTIZ_FEHLT);
  await updateContactNote(request.actor, request.params.notizId!, input.data.text);
  const danach = await notizVon(request);
  return danach ? ok(notizOut(danach)) : notFound(NOTIZ_FEHLT);
}

async function deleteNote(request: ApiRequest): Promise<ApiResult> {
  if (!(await notizVon(request))) return notFound(NOTIZ_FEHLT);
  await deleteContactNote(request.actor, request.params.notizId!);
  return noContent();
}

const tag = "Kontakte" as const;
const personen = "/kontakte/{id}/ansprechpartner";
const notizen = "/kontakte/{id}/notizen";
const NOTIZ_HINWEIS = "Interne Notizen stehen nie auf einem Beleg. Sie brauchen das eigene Recht kontakte:notizen.";

export const KONTAKT_DETAIL_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: personen,
    scope: "kontakte:lesen",
    tag,
    summary: "Ansprechpartner eines Kontakts",
    responses: { 200: { schema: "ContactPersonList", description: "Alle Ansprechpartner, aktive zuerst" } },
    handler: listPersons,
  },
  {
    method: "POST",
    path: personen,
    scope: "kontakte:schreiben",
    tag,
    summary: "Ansprechpartner anlegen",
    requestBody: "ContactPersonCreate",
    responses: { 201: { schema: "ContactPerson", description: "Angelegt" } },
    handler: createPerson,
  },
  {
    method: "PATCH",
    path: `${personen}/{personId}`,
    scope: "kontakte:schreiben",
    tag,
    summary: "Ansprechpartner ändern",
    description: "Ändert nur die genannten Felder; mit active deaktivieren oder zurückholen. Festgeschriebene Belege behalten den Stand von damals.",
    requestBody: "ContactPersonPatch",
    responses: { 200: { schema: "ContactPerson", description: "Der geänderte Ansprechpartner" } },
    handler: updatePerson,
  },
  {
    method: "DELETE",
    path: `${personen}/{personId}`,
    scope: "kontakte:schreiben",
    tag,
    summary: "Ansprechpartner löschen",
    description: "Nur, solange ihn kein Beleg und keine Vorlage nennt; sonst mit active: false deaktivieren.",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    errors: { 422: "Steht auf einem Beleg oder in einer Vorlage" },
    handler: deletePerson,
  },
  {
    method: "GET",
    path: notizen,
    scope: "kontakte:notizen",
    tag,
    summary: "Notizen eines Kontakts",
    description: NOTIZ_HINWEIS,
    responses: { 200: { schema: "ContactNoteList", description: "Alle Notizen, die neueste zuerst" } },
    handler: listNotes,
  },
  {
    method: "POST",
    path: notizen,
    scope: "kontakte:notizen",
    tag,
    summary: "Notiz anlegen",
    description: NOTIZ_HINWEIS,
    requestBody: "ContactNoteInput",
    responses: { 201: { schema: "ContactNote", description: "Angelegt" } },
    handler: createNote,
  },
  {
    method: "PATCH",
    path: `${notizen}/{notizId}`,
    scope: "kontakte:notizen",
    tag,
    summary: "Notiz ändern",
    requestBody: "ContactNoteInput",
    responses: { 200: { schema: "ContactNote", description: "Die geänderte Notiz" } },
    handler: updateNote,
  },
  {
    method: "DELETE",
    path: `${notizen}/{notizId}`,
    scope: "kontakte:notizen",
    tag,
    summary: "Notiz löschen",
    responses: { 204: { schema: null, description: "Gelöscht; der letzte Stand bleibt im Änderungsprotokoll" } },
    handler: deleteNote,
  },
];

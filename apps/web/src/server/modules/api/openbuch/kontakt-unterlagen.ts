import { z } from "zod";
import { today } from "../../../today.ts";
import { addContactFile, getContact, kontakteZurAblage, listContactFiles, loadContactFile, vorhandeneUnterlage } from "../../stammdaten/index.ts";
import { unterlageSchema } from "../../unterlagen/index.ts";
import { fail, fileResult, MAX_DOCUMENT_MB, notFound, ok, UPLOAD_LIMIT, validate, type ApiRequest, type ApiResult } from "../http.ts";
import type { ApiRoute } from "../routes.ts";
import { requestSchemas, responseSchemas } from "../schemas.ts";

/*
 * Unterlagen am Kontakt, wie auf seiner Seite: Vertrag, Vollmacht und was sonst zu keinem Beleg gehört. In OpenBuch sieht sie nur
 * der Inhaber, deshalb zwei eigene Rechte: ablegen, ohne etwas zu sehen, und lesen samt Datei. Geändert und gelöscht wird in OpenBuch.
 */

const KONTAKT_FEHLT = "Kontakt nicht gefunden.";
const OFFICE = "application/vnd.openxmlformats-officedocument";
const MEDIENTYPEN = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  `${OFFICE}.wordprocessingml.document`,
  `${OFFICE}.spreadsheetml.sheet`,
  `${OFFICE}.presentationml.presentation`,
];

const felder = {
  datei: z
    .file({ error: "Die Datei fehlt: bitte im Feld datei mitschicken." })
    .describe(`PDF, Bild oder Office-Datei ohne Makros, höchstens ${MAX_DOCUMENT_MB} MB; OpenBuch erkennt den Typ am Inhalt`),
  label: unterlageSchema.shape.label.optional().describe("Bezeichnung; ohne sie der Dateiname"),
  date: unterlageSchema.shape.date.optional().describe("Datum der Unterlage; ohne es heute"),
};
const uploadSchema = z.strictObject(felder).register(requestSchemas, { id: "ContactFileUpload" });
const suchUploadSchema = z
  .strictObject({
    ...felder,
    kontakt: z
      .string({ error: "Der Kontakt fehlt: Name oder Kundennummer im Feld kontakt." })
      .trim()
      .min(2, "Schreib mindestens zwei Zeichen vom Namen oder die Nummer.")
      .max(200)
      .describe("Name oder Teil davon, Kunden- oder Lieferantennummer; es muss genau ein Kontakt passen"),
  })
  .register(requestSchemas, { id: "ContactFileUploadByName" });

const unterlageOutSchema = z
  .object({ id: z.uuid(), label: z.string(), date: z.iso.date(), filename: z.string(), size: z.number().int().describe("Größe in Bytes") })
  .register(responseSchemas, { id: "ContactFile" });
z.object({ data: z.array(unterlageOutSchema) }).register(responseSchemas, { id: "ContactFileList" });
const abgelegtSchema = unterlageOutSchema
  .extend({ contactId: z.uuid(), contactName: z.string().describe("Name des Kontakts, bei dem die Datei jetzt liegt") })
  .register(responseSchemas, { id: "ContactFileStored" });

const ohneEndung = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, "").trim();

/** Legt die Datei ab; dieselbe Datei noch einmal liefert die vorhandene Unterlage mit 200 */
async function ablegen(actor: string, kontakt: { id: string; name: string }, eingabe: z.output<typeof uploadSchema>): Promise<ApiResult> {
  const { datei, label, date } = eingabe;
  // Bun liefert bei leerem Dateinamen im Formular undefined, nicht ""
  const file = { bytes: new Uint8Array(await datei.arrayBuffer()), filename: datei.name || "Unterlage" };
  const schon = await vorhandeneUnterlage(kontakt.id, file.bytes);
  const id =
    schon ??
    (await addContactFile(actor, kontakt.id, { label: label ?? (ohneEndung(file.filename).slice(0, 200) || "Unterlage"), date: date ?? today() }, file));
  const unterlage = (await listContactFiles(kontakt.id)).find((einer) => einer.id === id);
  if (!unterlage) return notFound("Die Unterlage gibt es nicht mehr.");
  return ok({ ...unterlage, contactId: kontakt.id, contactName: kontakt.name } satisfies z.output<typeof abgelegtSchema>, schon ? 200 : 201);
}

async function uploadHandler({ actor, params, body }: ApiRequest): Promise<ApiResult> {
  const input = validate(uploadSchema, body);
  if ("failure" in input) return input.failure;
  const gefunden = await getContact(params.id!);
  return gefunden ? ablegen(actor, gefunden.contact, input.data) : notFound(KONTAKT_FEHLT);
}

async function suchUploadHandler({ actor, body }: ApiRequest): Promise<ApiResult> {
  const input = validate(suchUploadSchema, body);
  if ("failure" in input) return input.failure;
  const { kontakt: gesucht, ...eingabe } = input.data;
  const [kontakt, weiterer] = await kontakteZurAblage(gesucht);
  if (!kontakt) return notFound("Kein Kontakt hat diesen Namen oder diese Nummer.");
  // Ohne Namen der Treffer: Das Recht zum Ablegen zeigt keine Kontakte
  if (weiterer) return fail("conflict", "Mehrere Kontakte passen. Nimm den ganzen Namen oder die Kundennummer.");
  return ablegen(actor, kontakt, eingabe);
}

async function listHandler({ params }: ApiRequest): Promise<ApiResult> {
  if (!(await getContact(params.id!))) return notFound(KONTAKT_FEHLT);
  return ok({ data: await listContactFiles(params.id!) });
}

async function dateiHandler({ params }: ApiRequest): Promise<ApiResult> {
  // Nur, wenn die Unterlage zum Kontakt in der Adresse gehört
  const gehoert = (await listContactFiles(params.id!)).some((einer) => einer.id === params.unterlageId);
  const datei = gehoert ? await loadContactFile(params.unterlageId!) : null;
  return datei ? fileResult(datei.bytes, datei.mimeType, datei.filename) : notFound("Unterlage nicht gefunden.");
}

const tag = "Kontakte" as const;
const pfad = "/kontakte/{id}/unterlagen";
const upload = {
  multipart: { limit: UPLOAD_LIMIT, fields: ["datei"], mediaTypes: MEDIENTYPEN, formats: "PDF, Bild, Word, Excel oder PowerPoint" },
  responses: {
    201: { schema: "ContactFileStored", description: "Abgelegt" },
    200: { schema: "ContactFileStored", description: "Diese Datei liegt schon am Kontakt; sie bleibt, wie sie ist" },
  },
} as const;

export const KONTAKT_UNTERLAGEN_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: pfad,
    scope: "kontakte:unterlagen",
    tag,
    summary: "Unterlagen eines Kontakts",
    responses: { 200: { schema: "ContactFileList", description: "Alle Unterlagen, die mit dem jüngsten Datum zuerst" } },
    handler: listHandler,
  },
  {
    method: "GET",
    path: `${pfad}/{unterlageId}/datei`,
    scope: "kontakte:unterlagen",
    tag,
    summary: "Unterlage herunterladen",
    responses: {
      200: {
        schema: null,
        mediaType: [...MEDIENTYPEN, "application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"],
        description: "Die Datei",
      },
    },
    handler: dateiHandler,
  },
  {
    method: "POST",
    path: pfad,
    scope: "kontakte:ablegen",
    tag,
    summary: "Unterlage an einem Kontakt ablegen",
    description: "Wie „Unterlage hinzufügen“ auf der Seite des Kontakts; daraus wird kein Beleg. Ändern und Löschen gehen nur in OpenBuch.",
    requestBody: "ContactFileUpload",
    ...upload,
    handler: uploadHandler,
  },
  {
    method: "POST",
    path: "/kontakte/unterlagen",
    scope: "kontakte:ablegen",
    tag,
    summary: "Unterlage ablegen, Kontakt nach Name oder Nummer",
    description:
      "Für den Kurzbefehl auf dem iPhone und alles, was die ID des Kontakts nicht kennt: Es zählt zuerst Nummer oder ganzer Name, sonst ein Teil des Namens. " +
      "Archivierte Kontakte findet es nicht.",
    requestBody: "ContactFileUploadByName",
    ...upload,
    errors: { 409: "Mehrere Kontakte passen" },
    handler: suchUploadHandler,
  },
];

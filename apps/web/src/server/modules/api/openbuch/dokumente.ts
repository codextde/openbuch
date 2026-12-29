import { inCents } from "@haben/core";
import { z } from "zod";
import { listDocuments, mitZahlungsstand } from "../../belege/index.ts";
import { hasScope, type TokenScope } from "../../mcp/index.ts";
import { listInvoices, listOrderConfirmations, listQuotes } from "../../rechnungen/index.ts";
import { fail, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import type { ApiRoute } from "../routes.ts";
import { CENTS, isoDate, page, pageQuery, responseSchemas, timestamp } from "../schemas.ts";
import { faelligkeiten, letzteAenderungen, type BelegArt } from "./aenderungen.ts";
import { lieferscheinZeilen } from "./lieferschein-zeilen.ts";
import { ALLE, belegFilter, ordne } from "./listen.ts";

/*
 * GET /dokumente: eine Liste über alle Belegarten mit denselben Feldern, für den Abgleich und für Übersichten. Ein Token
 * sieht nur die Arten, die es auch einzeln lesen darf; nennt es eine andere, bekommt es 403 statt einer leeren Liste.
 */

const TYPEN = ["rechnung", "abschlagsrechnung", "schlussrechnung", "storno", "korrektur", "angebot", "auftragsbestaetigung", "lieferschein", "beleg"] as const;
type Typ = (typeof TYPEN)[number];

const ART: Record<Typ, BelegArt> = {
  rechnung: "rechnung",
  abschlagsrechnung: "rechnung",
  schlussrechnung: "rechnung",
  storno: "rechnung",
  korrektur: "rechnung",
  angebot: "angebot",
  auftragsbestaetigung: "auftragsbestaetigung",
  lieferschein: "lieferschein",
  beleg: "beleg",
};
const RECHT: Record<BelegArt, TokenScope> = {
  rechnung: "rechnungen:lesen",
  angebot: "angebote:lesen",
  auftragsbestaetigung: "auftragsbestaetigungen:lesen",
  lieferschein: "lieferscheine:lesen",
  beleg: "belege:lesen",
};
const PFAD: Record<BelegArt, string> = {
  rechnung: "rechnungen",
  angebot: "angebote",
  auftragsbestaetigung: "auftragsbestaetigungen",
  lieferschein: "lieferscheine",
  beleg: "belege",
};

const dokumentSchema = z.object({
  type: z.enum(TYPEN),
  id: z.uuid(),
  number: z.string().nullable().describe("Belegnummer; beim Eingangsbeleg die des Lieferanten, im Entwurf null"),
  state: z.enum(["draft", "final"]).describe("draft = noch änderbar, final = festgeschrieben oder gebucht"),
  listStatus: z.string().describe("Stand wie in der Liste der jeweiligen Art, etwa offen, ueberfaellig, bezahlt, angenommen, storniert, neu, gebucht"),
  date: isoDate.nullable().describe("Belegdatum; null = Eingangsbeleg noch nicht ausgelesen"),
  dueDate: isoDate.nullable().describe("Fällig am, beim Angebot gültig bis"),
  contactId: z.uuid().nullable(),
  name: z.string().describe("Kunde oder Lieferant"),
  gross: inCents(z.number().int()).nullable().describe(`${CENTS}, beim Angebot und der Auftragsbestätigung in currency; null beim Lieferschein`),
  open: inCents(z.number().int()).nullable().describe(`Noch offen; ${CENTS}. null = trägt keinen offenen Betrag`),
  currency: z.string(),
  overdue: z.boolean(),
  externalSource: z.string().nullable(),
  externalId: z.string().nullable(),
  updatedAt: timestamp.describe("Letzte Änderung, auch durch Zahlung oder Storno"),
  apiUrl: z.url(),
  url: z.url().describe("Seite in OpenBuch"),
});
page(dokumentSchema).register(responseSchemas, { id: "DocumentIndex" });
type Dokument = Omit<z.output<typeof dokumentSchema>, "updatedAt" | "apiUrl" | "url">;

const TYPEN_LISTE = new RegExp(`^(${TYPEN.join("|")})(,(${TYPEN.join("|")}))*$`);
const querySchema = z
  .object({
    type: z
      .string()
      .regex(TYPEN_LISTE, `Erlaubt sind, mit Komma getrennt: ${TYPEN.join(", ")}`)
      .optional()
      .describe(`Belegarten mit Komma getrennt: ${TYPEN.join(", ")}`),
    state: z.enum(["draft", "final"]).optional(),
    contactId: z.uuid().optional(),
    overdue: z.enum(["true", "false"]).optional().describe("true: nur überfällige, false: ohne sie"),
    ...belegFilter,
    ...pageQuery,
  })
  .strict();

const VARIANTE = { abschlag: "abschlagsrechnung", schluss: "schlussrechnung" } as const;

async function rechnungen(today: string): Promise<Dokument[]> {
  return (await listInvoices(today)).map((row) => ({
    type: row.kind === "rechnung" ? (row.variant ? VARIANTE[row.variant] : "rechnung") : row.kind,
    id: row.id,
    number: row.number,
    state: row.status,
    listStatus: row.listStatus,
    date: row.issueDate,
    dueDate: row.dueDate,
    contactId: row.contactId,
    name: row.customer,
    gross: row.gross,
    open: row.status === "final" ? row.open : null,
    currency: "EUR",
    overdue: row.listStatus === "ueberfaellig",
    externalSource: row.externalSource,
    externalId: row.externalId,
  }));
}

async function angebote(today: string): Promise<Dokument[]> {
  return (await listQuotes(today)).map((row) => ({
    type: "angebot",
    id: row.id,
    number: row.number,
    state: row.status,
    listStatus: row.listStatus,
    date: row.issueDate,
    dueDate: row.validUntil,
    contactId: row.contactId,
    name: row.customer,
    gross: row.gross,
    open: null,
    currency: row.currency,
    overdue: false,
    externalSource: null,
    externalId: null,
  }));
}

async function auftragsbestaetigungen(): Promise<Dokument[]> {
  return (await listOrderConfirmations({ limit: ALLE, offset: 0 })).data.map((row) => ({
    type: "auftragsbestaetigung",
    id: row.id,
    number: row.number,
    state: "final",
    listStatus: "festgeschrieben",
    date: row.issueDate,
    dueDate: null,
    contactId: row.contactId,
    name: row.customer,
    gross: row.gross,
    open: null,
    currency: row.currency,
    overdue: false,
    externalSource: row.externalSource,
    externalId: row.externalId,
  }));
}

async function lieferscheine(): Promise<Dokument[]> {
  return (await lieferscheinZeilen()).map((row) => ({
    type: "lieferschein",
    id: row.id,
    number: row.number,
    state: row.status,
    listStatus: row.cancelled ? "storniert" : row.status === "draft" ? "entwurf" : "festgeschrieben",
    date: row.issueDate,
    dueDate: null,
    contactId: row.contactId,
    name: row.customer,
    gross: null,
    open: null,
    currency: "EUR",
    overdue: false,
    externalSource: row.externalSource,
    externalId: row.externalId,
  }));
}

async function belege(today: string): Promise<Dokument[]> {
  const [rows, faellig] = await Promise.all([listDocuments().then(mitZahlungsstand), faelligkeiten()]);
  return rows.map((row) => {
    const open = row.zahlung ? row.zahlung.brutto - row.zahlung.bezahlt : null;
    const dueDate = faellig.get(row.id)?.dueDate ?? null;
    return {
      type: "beleg",
      id: row.id,
      number: row.invoiceNumber || null,
      state: row.lockedAt ? "final" : "draft",
      listStatus: row.cancelledOn ? "storniert" : (row.zahlung?.stand ?? row.status),
      date: row.documentDate,
      dueDate,
      contactId: faellig.get(row.id)?.contactId ?? null,
      name: row.supplierName,
      gross: row.gross,
      open,
      currency: row.currency,
      overdue: open !== null && open > 0 && dueDate !== null && dueDate < today,
      externalSource: row.externalSource,
      externalId: row.externalId,
    };
  });
}

const LESEN: Record<BelegArt, (today: string) => Promise<Dokument[]>> = {
  rechnung: rechnungen,
  angebot: angebote,
  auftragsbestaetigung: auftragsbestaetigungen,
  lieferschein: lieferscheine,
  beleg: belege,
};

async function list(request: ApiRequest): Promise<ApiResult> {
  const query = validate(querySchema, request.query);
  if ("failure" in query) return query.failure;
  const { type, state, overdue, limit, offset } = query.data;
  const contactId = query.data.contactId?.toLowerCase();
  const gewuenscht = type ? (type.split(",") as Typ[]) : null;
  const verboten = gewuenscht?.find((typ) => !hasScope(request.scopes, RECHT[ART[typ]]));
  if (verboten) return fail("forbidden", `Für „${verboten}“ fehlt diesem Token das Recht „${RECHT[ART[verboten]]}“.`);
  const arten = [...new Set((gewuenscht ?? TYPEN).map((typ) => ART[typ]))].filter((art) => hasScope(request.scopes, RECHT[art]));
  const je = await Promise.all(
    arten.map(async (art) => {
      const [rows, geaendert] = await Promise.all([LESEN[art](request.today), letzteAenderungen(art)]);
      return rows.map((row) => ({ ...row, updatedAt: geaendert.get(row.id) ?? new Date(0) }));
    }),
  );
  const passend = je
    .flat()
    .filter(
      (row) =>
        (!gewuenscht || gewuenscht.includes(row.type)) &&
        (!state || row.state === state) &&
        (!contactId || row.contactId === contactId) &&
        (!overdue || row.overdue === (overdue === "true")),
    );
  const rows = ordne(passend, { ...query.data, sort: query.data.sort ?? "-date" }, (row) => row);
  const data = rows.slice(offset, offset + limit).map((row) => {
    const pfad = `${PFAD[ART[row.type]]}/${row.id}`;
    return { ...row, updatedAt: row.updatedAt.toISOString(), apiUrl: `${request.baseUrl}/api/v1/${pfad}`, url: `${request.baseUrl}/${pfad}` };
  }) satisfies z.output<typeof dokumentSchema>[];
  return ok({ data, total: rows.length, limit, offset });
}

export const DOKUMENT_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/dokumente",
    scope: "rechnungen:lesen",
    alternativeScopes: ["angebote:lesen", "auftragsbestaetigungen:lesen", "lieferscheine:lesen", "belege:lesen"],
    tag: "Dokumente",
    summary: "Alle Dokumente auflisten",
    description:
      "Rechnungen, Stornos, Korrekturen, Angebote, Auftragsbestätigungen, Lieferscheine und Eingangsbelege in einer Liste, das neueste zuerst. " +
      "Ohne type kommt, was das Token lesen darf; eine Art ohne Recht dazu ist 403. Zum Abgleichen mit updatedSince und sort=updatedAt abfragen und die Zeit ein paar Minuten überlappen lassen.",
    query: querySchema,
    responses: { 200: { schema: "DocumentIndex", description: "Eine Seite Dokumente" } },
    handler: list,
  },
];

/*
 * Nachgebaute Schnittstelle von Pleo für Tests, nach der öffentlichen Beschreibung (https://developers.pleo.io, OpenAPI-Dateien der
 * Accounting Entries API, Balance API und Installations API unter Apache 2.0): Anmeldung, Pflichtfelder, Filter, Blättern und
 * Fehlerform. Nur zu `/v1/installations/me` gibt es eine ganze Beispielantwort; die übrigen folgen dem Datenmodell mit erfundenen
 * Namen und Beträgen. Ob Pleo Ausgaben mit Minus nennt, sagt die Beschreibung nicht: `vorzeichen` stellt alle Möglichkeiten nach.
 */

export const PLEO_FIRMA = "23456789-abcd-ef01-2345-6789abcdef01";
/** Beispiel aus „How to Find Your Company ID“ */
const INSTALLATION = {
  id: "01234567-89ab-cdef-0123-456789abcdef",
  applicationId: "12345678-9abc-def0-1234-56789abcdef0",
  resource: `urn:pleo:company:${PLEO_FIRMA}`,
  status: "ACTIVATED",
};
export const PLEO_RECHTE = ["accounting-entries:read", "company-balance:read"];

/** `wirkung`: was die Buchung am Guthaben ändert, in Cent; die Attrappe setzt daraus das Vorzeichen */
export interface PleoTestbuchung {
  id: string;
  family: string;
  subFamily?: string | null;
  status?: string;
  settledAt?: string | null;
  note?: string;
  haendler?: string;
  wirkung: number;
  original?: { currency: string; minors: number };
  waehrung?: string;
}
export interface PleoTestbeleg {
  id: string;
  buchung: string;
  createdAt: string;
  mimeType: string;
  source?: string;
  bytes: Uint8Array;
  /** Für die hochgeladene Datei antwortet Pleo mit RECEIPT_SOURCE_NOT_AVAILABLE */
  ohneQuelle?: boolean;
}

export interface PleoAttrappe {
  schluessel: string;
  rechte: string[];
  vorzeichen: "minus" | "plus" | "ohne";
  guthaben: number;
  buchungen: PleoTestbuchung[];
  belege: PleoTestbeleg[];
  /** Jede Anfrage als „METHODE Pfad“, ohne Kopf */
  anfragen: string[];
}

export const pleoAttrappe = (teile: Partial<PleoAttrappe> = {}): PleoAttrappe => ({
  ...{ schluessel: "pleo-testschluessel", rechte: [...PLEO_RECHTE], vorzeichen: "minus" as const, guthaben: 0, buchungen: [], belege: [], anfragen: [] },
  ...teile,
});

const json = (wert: unknown, status = 200, headers: Record<string, string> = {}) => Response.json(wert, { status, headers });
const fehler = (status: number, type: string, message: string) => json({ error: { type, message } }, status);

/** Alle Pflichtfelder von AccountingEntryV1 */
function buchungAntwort(a: PleoAttrappe, b: PleoTestbuchung) {
  const minors = a.vorzeichen === "minus" ? b.wirkung : a.vorzeichen === "plus" ? 0 - b.wirkung : Math.abs(b.wirkung);
  const zeit = b.settledAt ?? "2026-07-01T10:00:00Z";
  const betrag = { currency: b.waehrung ?? "EUR", minors };
  return {
    id: b.id,
    companyId: PLEO_FIRMA,
    family: b.family,
    subFamily: b.subFamily ?? null,
    status: b.status ?? "COMPLETED",
    performedAt: zeit,
    createdAt: zeit,
    updatedAt: zeit,
    ...(b.settledAt === null ? {} : { settledAt: zeit, bookkeepingDate: zeit }),
    ...(b.note ? { note: b.note } : {}),
    ...(b.haendler ? { merchant: { name: b.haendler } } : {}),
    totalBillValue: betrag,
    transactionValue: b.original ?? betrag,
    receiptIds: a.belege.filter((r) => r.buchung === b.id).map((r) => r.id),
    attendees: [],
    tags: [],
    splitItems: [],
    exportStatus: "CREATED",
    reviewStatus: "NOT_REQUIRED",
  };
}

const belegAntwort = (b: PleoTestbeleg, basis: string, fileType: string) => ({
  id: b.id,
  accountingEntryId: b.buchung,
  createdAt: b.createdAt,
  fileType,
  generatedType: "UNKNOWN",
  mimeType: b.mimeType,
  sizeInBytes: b.bytes.byteLength,
  source: b.source ?? "CAMERA",
  url: `${basis}/dateien/${b.id}?signatur=e2e`,
});

/** Eine Seite einer Liste, mit dem Feldern aus CursorPageInfo; `after` ist die Nummer der letzten Zeile davor */
function blaettere(url: URL, zeilen: unknown[]): Response {
  const limit = Number(url.searchParams.get("limit") ?? 20);
  if (limit > 100) return fehler(400, "BAD_REQUEST", "limit must be less than or equal to 100");
  const ab = Number(url.searchParams.get("after") ?? 0);
  const data = zeilen.slice(ab, ab + limit);
  const ende = ab + data.length;
  const pagination = { hasNextPage: ende < zeilen.length, hasPreviousPage: ab > 0, endCursor: String(ende), total: zeilen.length };
  return json({ data, pagination: { ...pagination, currentRequestPagination: { parameters: {} } } });
}

const DATUMSFILTER = ["settledAtStart", "settledAtEnd", "performedAtStart", "performedAtEnd", "bookkeepingDateStart", "bookkeepingDateEnd"];

function suche(a: PleoAttrappe, url: URL, filter: Record<string, unknown>): Response {
  const arten = new Set(DATUMSFILTER.filter((f) => filter[f]).map((f) => f.replace(/Start|End/, "")));
  if (arten.size > 1) return fehler(400, "BAD_REQUEST", "Only one date filter can be used");
  const [status, nach] = [filter.status as string[] | undefined, filter.settledAtStart as string | undefined];
  const passend = a.buchungen
    .map((b) => buchungAntwort(a, b))
    .filter((b) => (!status || status.includes(b.status)) && (!nach || (b.settledAt && Date.parse(b.settledAt) > Date.parse(nach))));
  return blaettere(
    url,
    passend.toSorted((x, y) => Date.parse(y.settledAt ?? y.performedAt) - Date.parse(x.settledAt ?? x.performedAt)),
  );
}

function einBeleg(a: PleoAttrappe, url: URL, buchung: string, id: string): Response {
  const beleg = a.belege.find((b) => b.id === id && b.buchung === buchung);
  if (!beleg) return fehler(404, "NOT_FOUND", "Receipt not found");
  const art = url.searchParams.get("file_type") ?? "ORIGINAL";
  if (art === "SOURCE" && beleg.ohneQuelle) return fehler(404, "RECEIPT_SOURCE_NOT_AVAILABLE", "Receipt source not available");
  return json({ data: belegAntwort(beleg, url.origin, art) });
}

/** Beantwortet eine Anfrage wie external.pleo.io */
export async function pleoAntwort(a: PleoAttrappe, request: Request): Promise<Response> {
  const url = new URL(request.url);
  a.anfragen.push(`${request.method} ${url.pathname}`);
  const anmeldung = request.headers.get("authorization");
  const datei = /^\/dateien\/([^/]+)$/.exec(url.pathname)?.[1];
  if (datei) {
    const beleg = a.belege.find((b) => b.id === datei);
    if (anmeldung || !beleg) return fehler(400, "BAD_REQUEST", "Der Schlüssel gehört nicht an die Adresse einer Datei");
    return new Response(new Uint8Array(beleg.bytes), { headers: { "content-type": beleg.mimeType } });
  }
  if (anmeldung !== `Basic ${btoa(`${a.schluessel}:`)}`) return fehler(401, "UNAUTHORIZED", "Invalid API key");
  if (url.pathname === "/v1/installations/me") return json(INSTALLATION);
  const recht = url.pathname.endsWith("/balance") ? "company-balance:read" : "accounting-entries:read";
  if (!a.rechte.includes(recht)) return fehler(403, "FORBIDDEN", `Missing scope ${recht}`);
  if (url.pathname === `/v1/companies/${PLEO_FIRMA}/balance`) {
    const betrag = (value: number) => ({ currency: "EUR", value });
    const balance = {
      available: betrag(a.guthaben),
      current: betrag(a.guthaben),
      overdraftLimit: betrag(0),
      pendingDebits: betrag(0),
      usedOverdraft: betrag(0),
    };
    return json({ data: { companyId: PLEO_FIRMA, accounts: [{ id: PLEO_FIRMA, isPrimary: true, balance }] } });
  }
  if (request.method === "POST") {
    const filter = (await request.json()) as Record<string, unknown>;
    if (typeof filter.includeDeleted !== "boolean") return fehler(400, "BAD_REQUEST", "includeDeleted is required");
    if (url.searchParams.get("company_id") !== PLEO_FIRMA) return fehler(400, "BAD_REQUEST", "company_id is required");
    if (url.pathname === "/v1/accounting-entries:search") return suche(a, url, filter);
    if (url.pathname === "/v1/accounting-entries/receipts:search")
      return blaettere(
        url,
        a.belege.toSorted((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt)).map((b) => belegAntwort(b, url.origin, "ORIGINAL")),
      );
  }
  const [, buchung, beleg] = /^\/v1\/accounting-entries\/([^/]+)(?:\/receipts\/([^/]+))?$/.exec(url.pathname) ?? [];
  if (buchung && beleg) return einBeleg(a, url, buchung, beleg);
  const gefunden = a.buchungen.find((b) => b.id === buchung);
  return gefunden ? json({ data: buchungAntwort(a, gefunden) }) : fehler(404, "NOT_FOUND", "Not found");
}

/** Die Attrappe als `fetch` für Tests ohne Server */
export const pleoFetch = (a: PleoAttrappe) => ((adresse: string, init?: RequestInit) => pleoAntwort(a, new Request(adresse, init))) as unknown as typeof fetch;

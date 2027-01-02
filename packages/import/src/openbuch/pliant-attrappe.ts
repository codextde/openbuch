/*
 * Nachgebaute Schnittstelle von Pliant für Tests, nach der öffentlichen Beschreibung (https://customer-api.getpliant.com, Customer API
 * 2.1.0, Dokumentation unter MIT): Anmeldung, Pflichtangaben, Filter, Blättern und Fehlerform. Ganze Beispielantworten gibt es dort nur
 * für die Anmeldung; Buchungen und Konten folgen dem Schema mit erfundenen Namen und Beträgen. Das Guthaben läuft wie in den
 * Beispielen der Anleitung „Organization“: 0, nach einer Aufladung von 1.000 EUR 1.000, nach einem Kauf für 100 EUR 900.
 */

const uuid = (nummer: number) => `3fa85f64-5717-4562-b3fc-${String(nummer).padStart(12, "0")}`;
export const PLIANT_FIRMA = uuid(1);
export const PLIANT_KONTO = uuid(2);
export const PLIANT_RECHTE = ["financial-accounts:read", "spend:read"];

export interface PliantTestkonto {
  id: string;
  name: string;
  status?: string;
  currency?: string;
  supersededBy?: string;
  supersedes?: string;
}

/** `wirkung`: was die Buchung am Guthaben ändert, in Cent */
export interface PliantTestbuchung {
  nummer: number;
  /** type/transactionType oder type/billPaymentType */
  art: string;
  tag: string;
  wirkung: number;
  /** Betrag, wie Pliant ihn nennt; Standard ist die Wirkung ohne eine Gebühr, die extra abgeht */
  genannt?: number;
  konto?: string;
  waehrung?: string;
  /** `extra`: geht zusätzlich zum Betrag ab, sonst steckt sie darin */
  gebuehr?: { wert: number; extra: boolean };
  haendler?: string;
  kommentar?: string;
  /** Nummer der Buchung mit dem ursprünglichen Kauf */
  zu?: number;
  original?: { value: number; currency: string };
}

export interface PliantAttrappe {
  clientId: string;
  clientSecret: string;
  rechte: string[];
  konten: PliantTestkonto[];
  buchungen: PliantTestbuchung[];
  /** Guthaben als Schuld statt als Bestand: gegen die Beschreibung, für die Rückfrage */
  alsSchuld: boolean;
  /** Ohne `balanceAfter` */
  ohneGuthaben: boolean;
  /** Ausgegebene Token, die noch gelten */
  token: string[];
  /** Jede Anfrage als „METHODE Pfad“, ohne Kopf */
  anfragen: string[];
}

export const pliantAttrappe = (teile: Partial<PliantAttrappe> = {}): PliantAttrappe => ({
  clientId: "pliant-testclient",
  clientSecret: "pliant-testsecret-0815",
  rechte: [...PLIANT_RECHTE],
  konten: [{ id: PLIANT_KONTO, name: "Hauptkonto" }],
  buchungen: [],
  alsSchuld: false,
  ohneGuthaben: false,
  token: [],
  anfragen: [],
  ...teile,
});

export const pliantBuchungId = ({ nummer }: Pick<PliantTestbuchung, "nummer">) => uuid(1000 + nummer);
const umsatzId = ({ nummer }: Pick<PliantTestbuchung, "nummer">) => uuid(5000 + nummer);

const json = (wert: unknown, status = 200) => Response.json(wert, { status });
const fehler = (status: number, errorCode: string, message: string) => json({ errorCode, exceptionId: uuid(9999), message }, status);

const kontoVon = (a: PliantAttrappe, b: PliantTestbuchung) => b.konto ?? a.konten[0]!.id;

/** Alle Buchungen eines Kontos mit laufender Nummer und Guthaben danach */
function eintraege(a: PliantAttrappe, konto: string) {
  const eigene = a.buchungen.filter((b) => kontoVon(a, b) === konto);
  return eigene.map((b, i) => {
    const [type = "", unterart] = b.art.split("/");
    const geld = (value: number) => ({ value, currency: b.waehrung ?? "EUR" });
    const stand = eigene.slice(0, i + 1).reduce((s, x) => s + x.wirkung, 0);
    const zeit = `${b.tag}T10:00:00.000000Z`;
    return {
      accountEntryId: pliantBuchungId(b),
      organizationId: PLIANT_FIRMA,
      cardAccountId: konto,
      type,
      index: i + 1,
      bookingDate: b.tag,
      amount: geld(b.genannt ?? b.wirkung + (b.gebuehr?.extra ? b.gebuehr.wert : 0)),
      ...(a.ohneGuthaben ? {} : { balanceAfter: geld(a.alsSchuld ? 0 - stand : stand) }),
      transactionType: type === "TRANSACTION" ? unterart : null,
      transactionId: type === "TRANSACTION" ? umsatzId(b) : null,
      billPaymentType: type === "BILL_PAYMENT" ? unterart : null,
      billPaymentId: type === "BILL_PAYMENT" ? umsatzId(b) : null,
      createdAt: zeit,
      updatedAt: zeit,
      fxFee: { fxFeePercentage: b.gebuehr ? 2.1 : null, fxFeeAmount: b.gebuehr ? geld(b.gebuehr.wert) : null },
    };
  });
}

/** Seiten zählen ab 0; höchstens 1.000 Zeilen */
function blaettere(zeilen: unknown[], { limit, page }: { limit: number; page: number }): Response {
  if (limit > 1000) return fehler(400, "ILLEGAL_ARGUMENTS_PROVIDED", "limit must be less than or equal to 1000");
  const ab = page * limit;
  return json({ data: zeilen.slice(ab, ab + limit), hasNextPage: ab + limit < zeilen.length });
}
const seite = (url: URL) => ({ limit: Number(url.searchParams.get("limit") ?? 100), page: Number(url.searchParams.get("page") ?? 0) });

const kontoAntwort = (a: PliantAttrappe, k: PliantTestkonto, i: number) => {
  const geld = (value: number) => ({ value, currency: k.currency ?? "EUR" });
  const guthaben = eintraege(a, k.id).at(-1)?.balanceAfter?.value ?? 0;
  return {
    id: k.id,
    organizationId: PLIANT_FIRMA,
    name: k.name,
    status: k.status ?? "ACTIVE",
    currency: k.currency ?? "EUR",
    paymentFrequency: "MONTHLY",
    paymentDefermentInDays: 0,
    defaultAccount: i === 0,
    accountType: "PREFUNDED",
    creditLimit: geld(0),
    availableLimit: geld(guthaben),
    balance: geld(guthaben),
    supersededBy: k.supersededBy ?? null,
    supersedes: k.supersedes ?? null,
    supersededAt: k.supersededBy ? "2026-01-01T00:00:00.000Z" : null,
    createdAt: "2025-01-01T00:00:00.000Z",
  };
};

function buchungsliste(a: PliantAttrappe, url: URL): Response {
  const p = url.searchParams;
  if (!p.get("organizationId")) return fehler(400, "ILLEGAL_ARGUMENTS_PROVIDED", "organizationId is required");
  const [von, bis] = [p.get("fromDate"), p.get("toDate")];
  if ([von, bis].some((d) => d && !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(d))) return fehler(400, "ILLEGAL_ARGUMENTS_PROVIDED", "zero-offset UTC time expected");
  const passend = eintraege(a, p.get("cardAccountId") ?? a.konten[0]!.id).filter((e) => {
    const tag = Date.parse(e.bookingDate);
    return (!von || tag >= Date.parse(von)) && (!bis || tag <= Date.parse(bis));
  });
  return blaettere(p.get("sortDirection") === "DESC" ? passend.toReversed() : passend, seite(url));
}

interface Detailsuche {
  transactionIds?: string[];
  pagination?: { page?: number; limit?: number };
}
function details(a: PliantAttrappe, { transactionIds = [], pagination = {} }: Detailsuche): Response {
  if (transactionIds.length === 0) return fehler(400, "ILLEGAL_ARGUMENTS_PROVIDED", "At least one parameter has to be set.");
  const gefunden = a.buchungen
    .filter((b) => b.art.startsWith("TRANSACTION/") && transactionIds.includes(umsatzId(b)))
    .map((b) => ({
      transactionId: umsatzId(b),
      organizationId: PLIANT_FIRMA,
      cardAccountId: kontoVon(a, b),
      status: "CONFIRMED",
      type: b.art.split("/")[1],
      billingAmount: { value: b.genannt ?? b.wirkung, currency: "EUR" },
      transactionAmount: b.original ?? { value: b.genannt ?? b.wirkung, currency: "EUR" },
      comment: b.kommentar ?? null,
      linkedTransactionId: b.zu === undefined ? null : umsatzId({ nummer: b.zu }),
      merchantData: b.haendler ? { pliantMerchantId: uuid(7), displayName: b.haendler, logoPath: null } : null,
      merchantRawData: { mcc: "5943", merchantLegalName: null, merchantNameOther: null },
      receiptIds: [],
    }));
  return blaettere(gefunden, { page: pagination.page ?? 0, limit: pagination.limit ?? 100 });
}

/** Anmeldung wie bei Auth0: das Beispiel aus „Authenticated API Usage“ mit eigenem Token */
async function anmeldung(a: PliantAttrappe, request: Request): Promise<Response> {
  const body = (await request.json()) as Record<string, string>;
  if (body.grant_type !== "client_credentials" || body.audience !== "api.getpliant.com/api/integration")
    return json({ error: "invalid_request", error_description: "Missing required parameter" }, 400);
  if (body.client_id !== a.clientId || body.client_secret !== a.clientSecret) return json({ error: "access_denied", error_description: "Unauthorized" }, 401);
  const token = `pliant-token-${a.clientId}-${a.anfragen.length}`;
  a.token.push(token);
  return json({ access_token: token, expires_in: 86400, token_type: "Bearer" });
}

/** Beantwortet eine Anfrage wie partner-api.getpliant.com, die unter /oauth/token wie die Anmeldung dazu */
export async function pliantAntwort(a: PliantAttrappe, request: Request): Promise<Response> {
  const url = new URL(request.url);
  a.anfragen.push(`${request.method} ${url.pathname}`);
  if (url.pathname.endsWith("/oauth/token")) return anmeldung(a, request);
  if (!a.token.some((t) => request.headers.get("authorization") === `Bearer ${t}`)) return fehler(401, "UNAUTHORIZED", "Full authentication is required");
  if (request.headers.get("pliant-api-version") !== "2.1.0")
    return fehler(400, "API_VERSION_NOT_SUPPORTED", "Minimum API version is 2.1.0. Provided version is 2.0.0.");
  const pfad = url.pathname.replace(/^.*\/api\//, "/");
  const recht = pfad === "/transactions/details" ? "spend:read" : "financial-accounts:read";
  if (!a.rechte.includes(recht)) return fehler(403, "INSUFFICIENT_PERMISSION", `Missing scope ${recht}`);
  if (pfad === "/organizations") return blaettere([{ organizationId: PLIANT_FIRMA, name: "Testfirma GmbH", status: "ACTIVE", cardAccounts: [] }], seite(url));
  if (pfad === "/card-accounts") return json({ data: a.konten.map((k, i) => kontoAntwort(a, k, i)) });
  if (pfad === "/account-entries") return buchungsliste(a, url);
  if (pfad === "/transactions/details") return details(a, (await request.json()) as Detailsuche);
  return fehler(404, "NOT_FOUND", "Not found");
}

/** Die Attrappe als `fetch` für Tests ohne Server */
export const pliantFetch = (a: PliantAttrappe) =>
  ((adresse: string, init?: RequestInit) => pliantAntwort(a, new Request(adresse, init))) as unknown as typeof fetch;

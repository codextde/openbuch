import { gzipSync, strToU8, zipSync } from "fflate";

/*
 * Nachgebaute Amazon Business API für Tests: Login with Amazon, Umsätze, Rechnungsnummern und Rechnungen als Report. Die Antworten folgen
 * der Doku (https://docs.business.amazon.com/docs/reconciliation-api-v1-reference und …/document-api-v1-reference-1).
 */

export interface Testeinkauf {
  bestellung: string;
  sendung: string;
  am: string;
  /** Cent je Posten */
  posten: number[];
  verkaeufer?: string;
  gutschrift?: boolean;
  /** Kennung des Umsatzes; nur nötig, wenn eine Lieferung mehrere Gutschriften hat */
  umsatz?: string;
  /** Rechnungsnummer am Umsatz; ohne sie nennt sie nur der eigene Abruf */
  nummerAmUmsatz?: string;
  nummer?: string;
  /** Die PDFs im Report; ohne Angabe eines. Leer: Amazon hat keine Rechnung */
  pdfs?: Uint8Array[];
  /** So viele Abfragen lang ist der Report noch in Arbeit */
  dauert?: number;
}

export interface Testamazon {
  einkaeufe: Testeinkauf[];
  /** Zugang widerrufen */
  gesperrt?: boolean;
  /** Umsätze je Seite */
  jeSeite?: number;
  /** Was angefragt wurde */
  anfragen?: string[];
}

export const TESTZUGANG = { clientId: "amzn1.application-oa2-client.test", clientSecret: "amzn1.oa2-cs.v1.test", refreshToken: "Atzr|test-refresh" };
export const TEST_MARKTPLATZ = "A1PA6795UKMFR9";
const TOKEN = "Atza|test-zugang";
const DATEIEN = "https://rechnungen.example/";

export const testPdf = (text: string): Uint8Array => strToU8(`%PDF-1.4\n% ${text}\n%%EOF\n`);
const json = (daten: unknown, status = 200): Response => Response.json(daten, { status });
const geld = (cent: number) => ({ currencyCode: "EUR", amount: (cent / 100).toFixed(2) });

const umsatz = (e: Testeinkauf) => {
  const vorzeichen = e.gutschrift ? -1 : 1;
  return {
    marketplaceId: TEST_MARKTPLATZ,
    transactionId: e.umsatz ?? `${e.sendung}-${e.gutschrift ? "R" : "C"}`,
    transactionDate: e.am,
    feedDate: e.am,
    transactionType: e.gutschrift ? "REFUND" : "CHARGE",
    invoiceNumber: e.nummerAmUmsatz ?? null,
    amount: geld(vorzeichen * e.posten.reduce((s, p) => s + p, 0)),
    buyer: { id: "kunde", name: "Erika Muster", email: "erika@example.com" },
    transactionLineItems: e.posten.map((cent, i) => ({
      orderId: e.bestellung,
      orderLineItemId: `${e.sendung}-${i + 1}`,
      shipmentId: e.sendung,
      productTitle: `Artikel ${i + 1}`,
      itemQuantity: 1,
      merchantLegalName: e.verkaeufer ?? "Amazon EU S.à r.l., Niederlassung Deutschland",
      totalAmount: geld(vorzeichen * cent),
      discount: null,
    })),
  };
};

/** Alle Belege der Lieferung zu dieser Art, wie Amazon sie zusammen in einen Report legt */
type Report = { einkaeufe: Testeinkauf[]; rest: number };
const pdfsZu = (e: Testeinkauf): Uint8Array[] =>
  e.pdfs ?? [testPdf(`${e.bestellung} ${e.sendung} ${e.gutschrift ? `Gutschrift ${e.umsatz ?? ""}` : "Rechnung"}`)];

export function testeinkauf(amazon: Testamazon) {
  const reports: Report[] = [];
  const finde = (bestellung: string, sendung: string | undefined, gutschrift: boolean) =>
    amazon.einkaeufe.filter((e) => e.bestellung === bestellung && (sendung === undefined || e.sendung === sendung) && Boolean(e.gutschrift) === gutschrift);

  function umsaetze(frage: URLSearchParams): Response {
    const [von, bis] = [frage.get("feedStartDate")!, frage.get("feedEndDate")!];
    const alle = amazon.einkaeufe.filter((e) => e.am >= von && e.am <= bis);
    const [ab, je] = [Number(frage.get("nextPageToken") ?? 0), amazon.jeSeite ?? 100];
    return json({ transactions: alle.slice(ab, ab + je).map(umsatz), nextPageToken: ab + je < alle.length ? String(ab + je) : null });
  }

  function nummern(body: string): Response {
    const { orderLineItems } = JSON.parse(body) as { orderLineItems: { orderId: string; orderLineItemId: string; shipmentId: string }[] };
    if (orderLineItems.length > 25) return json({ errors: [{ code: "InvalidInput", message: "too many" }] }, 400);
    return json({
      invoiceDetailsByOrderLineItems: orderLineItems.map((p) => ({
        orderLineItem: p,
        invoiceDetails: amazon.einkaeufe
          .filter((e) => e.sendung === p.shipmentId && e.nummer)
          .map((e) => ({ invoiceNumber: e.nummer, invoiceDate: e.am, invoiceType: e.gutschrift ? "CREDIT_MEMO" : "STANDARD" })),
      })),
    });
  }

  function anfordern(body: string): Response {
    const { reportType, reportOptions: o } = JSON.parse(body) as { reportType: string; reportOptions: Record<string, string> };
    if (reportType !== "GET_AB_INVOICE_PDF") return json({ errors: [{ message: "unknown report type" }] }, 400);
    const einkaeufe = finde(o["orderId"]!, o["shipmentId"], o["documentType"] === "Credits");
    reports.push({ einkaeufe, rest: einkaeufe[0]?.dauert ?? 0 });
    return json({ reportId: String(reports.length) }, 202);
  }

  function stand(nr: number): Response {
    const report = reports[nr - 1]!;
    if (report.rest-- > 0) return json({ reportId: String(nr), processingStatus: "IN_PROGRESS" });
    const leer = report.einkaeufe.flatMap(pdfsZu).length === 0;
    return json({ reportId: String(nr), processingStatus: leer ? "CANCELLED" : "DONE", ...(leer ? {} : { reportDocumentId: `dok-${nr}` }) });
  }

  function datei(nr: number): Response {
    const pdfs = reports[nr - 1]!.einkaeufe.flatMap(pdfsZu);
    const zip = zipSync(Object.fromEntries(pdfs.map((pdf, i) => [`invoices/invoice-${i + 1}.pdf`, pdf])));
    return new Response(new Uint8Array(gzipSync(zip)));
  }

  return async (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const ziel = new URL(url instanceof Request ? url.url : url);
    amazon.anfragen?.push(`${init.method ?? "GET"} ${ziel.pathname}`);
    if (ziel.href.startsWith(DATEIEN)) return datei(Number(ziel.pathname.split("-").at(-1)));
    const kopf = new Headers(init.headers);
    if (ziel.pathname.toLowerCase() === "/auth/o2/token") {
      const f = new URLSearchParams(String(init.body));
      const passt =
        f.get("client_id") === TESTZUGANG.clientId && f.get("client_secret") === TESTZUGANG.clientSecret && f.get("refresh_token") === TESTZUGANG.refreshToken;
      return passt && !amazon.gesperrt
        ? json({ access_token: TOKEN, token_type: "bearer", expires_in: 3600 })
        : json({ error: "invalid_grant", error_description: "revoked" }, 400);
    }
    if (kopf.get("x-amz-access-token") !== TOKEN) return json({ errors: [{ code: "Unauthorized", message: "no token" }] }, 401);
    if (ziel.pathname === "/reconciliation/2021-01-08/transactions") return umsaetze(ziel.searchParams);
    if (ziel.pathname === "/reconciliation/2021-01-08/invoices") return nummern(String(init.body));
    if (ziel.pathname === "/reports/2021-09-30/reports" && init.method === "POST") return anfordern(String(init.body));
    if (ziel.pathname.startsWith("/reports/2021-09-30/reports/")) return stand(Number(ziel.pathname.split("/").at(-1)));
    if (ziel.pathname.startsWith("/reports/2021-09-30/documents/dok-")) {
      const nr = ziel.pathname.split("-").at(-1);
      return json({ reportDocumentId: `dok-${nr}`, url: `${DATEIEN}datei-${nr}`, compressionAlgorithm: "GZIP" });
    }
    return json({ errors: [{ message: "not found" }] }, 404);
  };
}

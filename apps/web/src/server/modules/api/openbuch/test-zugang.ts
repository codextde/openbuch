import type postgres from "postgres";
import { leeren, setupTestDb } from "../../../test-db.ts";
import type { TokenScope } from "../../mcp/index.ts";

/* Gemeinsamer Aufbau der Postgres-Tests zur REST-API von OpenBuch: Firma, Kunde, Token und Aufruf */

export const AKTEUR = "api-openbuch-test";
export type Antwort = {
  status: number;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: Die Tests greifen in beliebige Antworten
  json: any;
};

export interface TestApi {
  sql: postgres.Sql;
  token: (scopes: TokenScope[], quelle?: string | null, extra?: { finalizeUnpaid?: boolean }) => Promise<string>;
  call: (token: string, method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Antwort>;
}

export async function testApi(): Promise<TestApi> {
  const sql = await setupTestDb();
  const [api, mcp] = await Promise.all([import("../index.ts"), import("../../mcp/index.ts")]);
  await sql`insert into "user"(id, name, email, role) values (${AKTEUR}, 'Testkonto', 'konto@example.test', 'inhaber') on conflict do nothing`;
  return {
    sql,
    async token(scopes, quelle, extra = {}) {
      await mcp.setMcpEnabled(AKTEUR, true);
      return (await mcp.createMcpToken({ name: "Testzugang", days: 30, scopes, finalizeSource: quelle, ...extra }, new Date(), AKTEUR)).token;
    },
    async call(token, method, path, body, headers = {}) {
      const response = await api.handleApiRequest(
        new Request(`http://localhost:3000/api/v1${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      const text = await response.text();
      const json = response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
      return { status: response.status, headers: response.headers, json };
    },
  };
}

export async function testFirma(sql: postgres.Sql, versteuerung: "ist" | "soll" = "soll") {
  await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, versteuerung, kontenrahmen)
    values (1, 'Testfirma', 'Prüfweg 1', '93047', 'Regensburg', 'firma@example.test', '198/113/10010', 'DE123456789', 'BY',
            'DE89370400440532013000', 'COBADEFFXXX', 'Testbank', ${versteuerung}, 'SKR03')`;
}

/** Leert alles, was diese Tests anlegen */
export const raeumen = (sql: postgres.Sql) =>
  leeren(sql)`truncate mcp_calls, mcp_tokens, delivery_notes, delivery_note_drafts, order_confirmations, quotes, quote_number_counters,
    order_confirmation_number_counters, delivery_note_number_counters, allocations, bank_transactions, bank_accounts, journal_lines, journal_entries,
    document_amounts, documents, invoice_lines, invoice_taxes, invoices, invoice_number_counters, contact_versions, contact_persons, contact_notes, contacts,
    articles, units, company cascade`;

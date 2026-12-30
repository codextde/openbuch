import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { MINIJOB } from "../../mcp/test-lohn.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "../../api/openbuch/test-zugang.ts";

/** Gehaltsüberweisungen in den Umsatzlisten: nur mit dem Recht für Lohn, in der Liste, einzeln und in der Anzahl */
describe.skipIf(!testDatabaseUrl)("Umsätze an Mitarbeiter (Postgres)", () => {
  let t: TestApi;
  let mcp: typeof import("../../mcp/index.ts");
  let server: typeof import("../../mcp/server.ts");
  const NAME = `${MINIJOB.vorname} ${MINIJOB.nachname}`;

  beforeAll(async () => {
    t = await testApi();
    [mcp, server] = await Promise.all([import("../../mcp/index.ts"), import("../../mcp/server.ts")]);
    const lohn = await import("../../lohn/index.ts");
    await raeumen(t.sql);
    await testFirma(t.sql);
    await mcp.setMcpEnabled(AKTEUR, true);
    await lohn.saveEmployee(AKTEUR, null, MINIJOB);
    const [konto] = await t.sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', 'DE89370400440532013000') returning id`;
    const [abruf] = await t.sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto!.id}, 'abruf.json', ${"0".repeat(64)}, 'enablebanking', 4, 0) returning id`;
    const zeilen = [
      { counterparty_name: NAME, purpose: "Oktober", amount: -54_321 },
      { counterparty_name: "Eine Aushilfe", purpose: "Gehalt 10/2026", amount: -30_000 },
      { counterparty_name: "Finanzamt", purpose: "Lohnsteuer Oktober", amount: -9_900 },
      { counterparty_name: "Nordwerk GmbH", purpose: "Miete Oktober", amount: -120_000 },
      // Unter dem früheren Namen überwiesen: zu erkennen nur an der Kennung aus OpenBuch
      { counterparty_name: "J. Früher", purpose: "August", amount: -21_000, end_to_end_id: "LOHN-8" },
      // Als freie Überweisung mit „Gehört zum Lohn“ gesendet: an der Kennung und an der IBAN zu erkennen
      { counterparty_name: "K. Nachzahlung", purpose: "Ausgleich", amount: -23_000, end_to_end_id: "FREI-9" },
      { counterparty_name: "K. Nachzahlung", purpose: "Ausgleich", amount: -23_000, counterparty_iban: "DE75512108001245126199" },
    ].map((zeile, i) => ({
      end_to_end_id: null,
      counterparty_iban: null,
      ...zeile,
      bank_account_id: konto!.id,
      import_id: abruf!.id,
      booking_date: "2026-10-28",
      dedup_hash: `z-${i}`,
    }));
    await t.sql`insert into bank_transactions ${t.sql(zeilen)}`;
    const [datei] = await t.sql`insert into sepa_transfers (bank_account_id, message_id, execution_date, number_of_transactions, control_sum, xml)
      values (${konto!.id}, 'LOHN', '2026-08-31', 1, 21000, '<x/>') returning id`;
    await t.sql`insert into openbuch_ueberweisung_posten (transfer_id, end_to_end_id, art, ausfuehrung, betrag, empfaenger, iban)
      values (${datei!.id}, 'LOHN-8', 'lohn', '2026-08-31', 21000, 'J. Früher', 'DE02120300000000202051')`;
    await t.sql`insert into openbuch_ueberweisung_posten (transfer_id, end_to_end_id, art, lohn, ausfuehrung, betrag, empfaenger, iban)
      values (${datei!.id}, 'FREI-9', 'frei', true, '2026-08-31', 23000, 'K. Nachzahlung', 'DE75512108001245126199')`;
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });

  const LOHN = new RegExp(`${NAME}|Aushilfe|Früher|Nachzahlung|543,21|54321|30000|21000|23000`);

  it("fehlen in GET /bankumsaetze ohne lohn:lesen, auch einzeln und in total", async () => {
    const ohne = await t.token(["bank:lesen"]);
    const mit = await t.token(["bank:lesen", "lohn:lesen"]);
    const liste = (await t.call(ohne, "GET", "/bankumsaetze")).json;
    expect(liste.total).toBe(2);
    expect(JSON.stringify(liste)).not.toMatch(LOHN);
    expect(JSON.stringify(liste)).toMatch(/Finanzamt/);
    expect((await t.call(mit, "GET", "/bankumsaetze")).json.total).toBe(7);
    const [zeile] = await t.sql`select id from bank_transactions where counterparty_name = ${NAME}`;
    expect((await t.call(ohne, "GET", `/bankumsaetze/${zeile!.id}`)).status).toBe(404);
    expect((await t.call(mit, "GET", `/bankumsaetze/${zeile!.id}`)).status).toBe(200);
  }, 60_000);

  it("fehlen in den Werkzeugen des KI-Assistenten ohne haben:lohn", async () => {
    const ruf = async (token: string, name: string) => {
      server.resetRateLimitForTests();
      const response = await server.handleMcpRequest(
        new Request("http://localhost:3000/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }),
        }),
      );
      return response.text();
    };
    const ohne = await t.token(["haben:lesen"]);
    const mit = await t.token(["haben:lesen", "haben:lohn"]);
    const text = await ruf(ohne, "bankumsaetze_ohne_zuordnung");
    expect(text).toMatch(/Nordwerk/);
    expect(text).toMatch(/total\\?":2/);
    expect(text).not.toMatch(LOHN);
    expect(await ruf(mit, "bankumsaetze_ohne_zuordnung")).toMatch(LOHN);
  }, 60_000);
});

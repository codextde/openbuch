import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ohneTrigger, testDatabaseUrl } from "../../../test-db.ts";
import type { TokenScope } from "../../mcp/index.ts";
import { MINIJOB } from "../../mcp/test-lohn.ts";
import { AKTEUR, testApi, type TestApi, testFirma } from "./test-zugang.ts";

/*
 * Lohn über Tokens: Wer in der Firma verdient, erfährt nur ein Token mit dem eigenen Recht dafür, über MCP `haben:lohn`, über
 * die REST-API `lohn:lesen`. Der Test ruft deshalb jedes lesende Werkzeug und jede Liste auf, auch die, die mit Lohn nichts
 * zu tun haben sollten: Was neu dazukommt, wird so mitgeprüft.
 */

const NAME = `${MINIJOB.vorname} ${MINIJOB.nachname}`;
const HEUTE = "2026-12-01";
/** Eingaben, von denen je Werkzeug die erste passende gilt */
const EINGABEN = [{}, { jahr: 2026 }, { zeitraum: "2026" }, { zeitraum: "2026-10" }, { monat: "2026-10" }, { quartal: "2026-Q4" }];

describe.skipIf(!testDatabaseUrl)("Lohn über Tokens (Postgres)", () => {
  // let: entstehen in beforeAll
  let t: TestApi;
  let routen: typeof import("../routes.ts");
  let server: typeof import("../../mcp/server.ts");
  let mcp: typeof import("../../mcp/index.ts");
  let lsta = "";
  let zm = "";

  beforeAll(async () => {
    t = await testApi();
    [routen, server, mcp] = await Promise.all([import("../routes.ts"), import("../../mcp/server.ts"), import("../../mcp/index.ts")]);
    const lohn = await import("../../lohn/index.ts");
    await testFirma(t.sql);
    await lohn.saveEmployee(AKTEUR, null, MINIJOB);
    await lohn.abrechnen(AKTEUR, { year: 2026, month: 10, zahltag: "2026-10-28" });
    const [p] = await t.sql`select id from payslips`;
    await lohn.festschreiben(AKTEUR, { id: p!.id as string }, HEUTE);
    await t.sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-10-31', ${`Lohn Oktober 2026 · ${NAME}`}, 'lohn', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '4120', 54321, 0), (${e!.id}, '1740', 0, 54321)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
    [lsta, zm] = (
      await t.sql`with l as (insert into lsta_submissions (year, zeitraum, kennzahlen, kind, ok, code, message, request_xml, response_xml, server_response_xml, transfer_ticket)
          values (2026, 10, '{"kz42": {}, "kz49": {}, "kirche": {}, "kz48": 0, "kz83": 0, "kz86": 0}', 'send', true, 0, '', '', '', '', 'lohn-ticket') returning id),
        z as (insert into zm_submissions (year, month, zeilen, kind, ok, code, message, request_xml, response_xml, server_response_xml, transfer_ticket)
          values (2026, 43, '[]', 'send', true, 0, '', '', '', '', 'zm-ticket') returning id)
        select (select id from l) as lsta, (select id from z) as zm`
    ).flatMap((zeile) => [zeile.lsta as string, zeile.zm as string]) as [string, string];
  }, 120_000);

  afterAll(async () => {
    await t?.sql.end();
  });

  async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
    server.resetRateLimitForTests();
    const response = await server.handleMcpRequest(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    return response.text();
  }

  it("kein lesendes Werkzeug nennt ohne haben:lohn Mitarbeiter; mit dem Recht tun es genau die für Lohn und Fristen", async () => {
    const nennt = async (scopes: TokenScope[]) => {
      const token = await t.token(scopes);
      const werkzeuge = mcp.MCP_TOOLS.filter((w) => mcp.hasScope(scopes, w.scope)).flatMap((w) => {
        const args = EINGABEN.find((eingabe) => z.strictObject(w.input).safeParse(eingabe).success);
        return args ? [{ name: w.name, arguments: args }] : [];
      });
      const antworten = [];
      for (const w of werkzeuge) antworten.push({ name: w.name, text: await rpc(token, "tools/call", w) });
      expect(antworten.filter(({ text }) => text.includes('"isError":true')).map(({ name }) => name)).toEqual([]);
      return { anzahl: antworten.length, namen: antworten.filter(({ text }) => text.includes(NAME)).map(({ name }) => name) };
    };
    const ohne = await nennt(["haben:lesen", "haben:entwuerfe", "haben:bankabruf", "haben:kontakte", "haben:artikel", "haben:auftraege", "haben:belege"]);
    expect(ohne.anzahl).toBeGreaterThan(20);
    expect(ohne.namen).toEqual([]);
    expect((await nennt(["haben:lohn"])).namen.sort()).toEqual(["fristen", "lohn", "sv_meldungen", "uebersicht"]);

    const liste = await rpc(await t.token(["haben:lesen"]), "tools/list");
    for (const name of ["lohn", "sv_meldungen"]) expect(liste).not.toContain(`"name":"${name}"`);
    expect(await rpc(await t.token(["haben:lesen"]), "tools/call", { name: "lohn", arguments: { monat: "2026-10" } })).not.toContain(NAME);
  }, 120_000);

  it("keine Liste der REST-API nennt ohne lohn:lesen Mitarbeiter, auch nicht mit allen anderen Leserechten", async () => {
    const alle = mcp.TOKEN_SCOPES.filter((scope) => scope.endsWith(":lesen") && !/^(haben|adressbuch):/.test(scope));
    const nennt = async (scopes: TokenScope[]) => {
      const token = await t.token(scopes);
      const pfade = routen.API_ROUTES.filter(({ method, path }) => method === "GET" && !path.includes("{")).map(({ path }) => path);
      const antworten = [];
      for (const pfad of pfade) {
        server.resetRateLimitForTests();
        antworten.push({ pfad, ...(await t.call(token, "GET", pfad)) });
      }
      return { gelesen: antworten.filter(({ status }) => status === 200).length, namen: antworten.filter(({ json }) => JSON.stringify(json).includes(NAME)) };
    };
    const ohne = await nennt(alle.filter((scope) => scope !== "lohn:lesen"));
    expect(ohne.gelesen).toBeGreaterThan(18);
    expect(ohne.namen).toEqual([]);
    expect((await nennt([...alle])).namen.map(({ pfad }) => pfad)).toEqual(["/uebersicht"]);
  }, 120_000);

  it("Übermittlungen zum Lohn liest nur, wer das Recht dazu hat; ohne es fehlen sie auch in der Anzahl", async () => {
    const ohne = await t.token(["elster:lesen"]);
    expect((await t.call(ohne, "GET", "/elster")).json).toMatchObject({ total: 1, data: [{ id: zm, form: "zm" }] });
    expect((await t.call(ohne, "GET", `/elster/${lsta}`)).status).toBe(404);
    const verweigert = await t.call(ohne, "GET", "/elster?form=lsta");
    expect(verweigert).toMatchObject({ status: 403, json: { error: { code: "forbidden" } } });
    expect(JSON.stringify(verweigert.json)).toContain("lohn:lesen");

    // Das Recht zum Lohn schließt das Lesen der übrigen Übermittlungen ein
    const mit = await t.token(["lohn:lesen"]);
    expect((await t.call(mit, "GET", "/elster")).json.total).toBe(2);
    expect((await t.call(mit, "GET", "/elster?form=lsta")).json.data).toMatchObject([{ id: lsta, transferTicket: "lohn-ticket" }]);
    expect((await t.call(mit, "GET", `/elster/${lsta}`)).status).toBe(200);
  });

  it("ein Webhook hört von Meldungen zum Lohn nur mit dem Recht des Tokens dazu", async () => {
    const webhook = (scopes: TokenScope[], events: string[]) =>
      t.token(scopes).then((token) => t.call(token, "POST", "/webhooks", { url: "https://hooks.example.com/x", events }));
    expect((await webhook(["webhooks:verwalten", "elster:lesen"], ["elster.lohn_gesendet"])).status).toBe(403);
    expect((await webhook(["webhooks:verwalten", "lohn:lesen"], ["elster.lohn_gesendet", "elster.gesendet"])).status).toBe(201);
  });

  it("alle Rechte enden mit dem Zugang des Inhabers, der das Token angelegt hat", async () => {
    const tokens = [await t.token(["haben:lohn"]), await t.token(["lohn:lesen"])] as const;
    expect((await t.call(tokens[1], "GET", "/elster")).status).toBe(200);
    // Den letzten Inhaber sperrt sonst niemand
    await ohneTrigger(t.sql, (tx) => tx`update "user" set locked_at = now() where id = ${AKTEUR}`);
    expect((await t.call(tokens[1], "GET", "/elster")).status).toBe(401);
    expect(await rpc(tokens[0], "tools/list")).toContain("Kein gültiges API-Token");
  });
});

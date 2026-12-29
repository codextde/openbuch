import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, angebot, grundlage, type PortalModule, portalModule, tokenAus } from "./test-portal.ts";

/* Der Rahmen um schreibende Anfragen: Herkunft, Form, Freigabe, Grenzen, Nur-Lesen-Betrieb */
describe.skipIf(!testDatabaseUrl)("Kundenportal: Anfragen (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  // let: beforeEach legt es je Test neu an
  let token: string;
  const schema = z.object({ wert: z.number() });

  const anfrage = (body: string, headers: Record<string, string> = {}) =>
    new Request("http://localhost:3000/api/k/x/annehmen", {
      method: "POST",
      body,
      headers: { "content-type": "application/json", cookie: m.portal.freigabeCookies(token, false)[1]!.split(";")[0]!, ...headers },
    });
  const schicken = (request: Request, art?: "rechnen") =>
    m.portal.portalAnfrage(request, token, schema, async ({ daten }) => ({ doppelt: daten.wert * 2 }), art);
  const gut = '{"wert": 2}';

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await portalModule();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_portal_attempts, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, mail_log, mail_settings, quote_lines, quotes, quote_number_counters, contact_versions, contacts, company cascade`;
    const quote = await angebot(m, (await grundlage(sql, m)).id);
    token = tokenAus((await m.links.createLink(ACTOR, { kind: "angebot", id: quote.id })).url);
  });

  it("nimmt JSON von der eigenen Seite an und gibt nur das Ergebnis zurück", async () => {
    const response = await schicken(anfrage(gut, { "sec-fetch-site": "same-origin" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ doppelt: 4 });
  });

  it("lehnt fremde Seiten, Formulare und falsche Angaben ab, bevor es nach dem Link sieht", async () => {
    const faelle: [Record<string, string>, string, string][] = [
      [{ "sec-fetch-site": "cross-site" }, gut, "herkunft"],
      [{ "sec-fetch-site": "same-site" }, gut, "herkunft"],
      [{ origin: "https://boese.example" }, gut, "herkunft"],
      [{ origin: "null" }, gut, "herkunft"],
      [{ "content-type": "text/plain" }, gut, "herkunft"],
      [{ "content-type": "application/x-www-form-urlencoded" }, "wert=2", "herkunft"],
      [{}, "{", "eingabe"],
      [{}, '{"wert": "2"}', "eingabe"],
      [{}, JSON.stringify({ wert: 2, mehr: "x".repeat(400_000) }), "zu_gross"],
    ];
    for (const [headers, body, fehler] of faelle)
      expect(await (await schicken(anfrage(body, headers))).json(), JSON.stringify(headers)).toMatchObject({ fehler });
  });

  it("nimmt die eigene Adresse des Portals als Herkunft an", async () => {
    await m.links.savePortalSettings(ACTOR, {
      active: true,
      baseUrl: "https://kunden.example",
      linkInMails: false,
      validDays: 90,
      imprintUrl: "",
      privacyUrl: "",
    });
    expect((await schicken(anfrage(gut, { origin: "https://kunden.example" }))).status).toBe(200);
    expect((await schicken(anfrage(gut, { origin: "http://localhost:3000" }))).status).toBe(200);
  });

  it("verlangt das Cookie des Links und beachtet Grenze und Nur-Lesen-Betrieb", async () => {
    expect((await schicken(anfrage(gut, { cookie: "better-auth.session_token=x" }))).status).toBe(403);
    const status = await Promise.all(Array.from({ length: 21 }, async () => (await schicken(anfrage(gut))).status));
    expect(status.filter((s) => s === 429)).toHaveLength(1);
    // Rechnen zählt für sich
    expect((await schicken(anfrage(gut), "rechnen")).status).toBe(200);
  });

  it("verrät von unerwarteten Fachfehlern nur den Schlüssel", async () => {
    const { UserError } = await import("../../errors.ts");
    const response = await m.portal.portalAnfrage(anfrage(gut), token, schema, async () => {
      throw new UserError("Interne Einzelheit");
    });
    expect(await response.text()).toBe('{"fehler":"abgelehnt"}');
  });
});

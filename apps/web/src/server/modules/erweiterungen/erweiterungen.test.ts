import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ERWEITERUNGEN } from "../../../openbuch/erweiterungen/katalog.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { Verbindung } from "./stand.ts";

const ACTOR = "inhaber";
const GEHEIM = "streng-geheimer-schluessel";

describe.skipIf(!testDatabaseUrl)("Erweiterungen (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("./index.ts");
  let geheim: Buffer;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await import("./index.ts");
    const { encrypt } = await import("../../crypto.ts");
    geheim = Buffer.from(encrypt(new TextEncoder().encode(GEHEIM)));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_shops, openbuch_belegordner, openbuch_payment_providers, openbuch_qonto, openbuch_mail_accounts, psp_connections, archive_target, webhook_deliveries, webhooks, token_events,
      mcp_tokens, store_connections, "user", company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, mcp_enabled) values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', true)`;
    await sql`insert into "user" (id, name, email, email_verified, role) values (${ACTOR}, 'Test', 'test@example.com', true, 'inhaber')`;
  });

  const token = (name: string, scopes: string[]) =>
    sql`insert into mcp_tokens (name, token_hash, prefix, scopes, expires_at, created_by, responsible_id)
      values (${name}, ${name}, 'hb_x', ${scopes}, now() + interval '30 days', ${ACTOR}, ${ACTOR})`;
  const kurz = (stand: Verbindung[]) => Object.fromEntries(stand.map((v) => [v.name, v.erweiterung]));

  it("kennt jeden Zahlungsdienstleister mit Abruf", async () => {
    const { ANBIETER } = await import("../zahlungsdienstleister/index.ts");
    const ids = ERWEITERUNGEN.map((e): string => e.id);
    expect(ANBIETER.filter((a) => !ids.includes(a.provider))).toEqual([]);
  });

  it("ohne Verbindung ist nichts da", async () => {
    expect(await m.erweiterungenStand()).toEqual([]);
  });

  it("ordnet jede Verbindung ihrer Erweiterung zu, mit Fehler und Zweck, ohne Geheimnis", async () => {
    await sql`insert into openbuch_shops (anbieter, name, adresse, ab, belegart, stand, ciphertext, letzter_fehler) values
      ('woocommerce', 'Kaffeeladen', 'https://shop.example', '2026-01-01', 'rechnung', now(), ${geheim}, 'Der Schlüssel gilt nicht mehr.'),
      ('shopify', 'Getrennter Shop', 'alt.myshopify.com', '2026-01-01', 'rechnung', now(), null, '')`;
    await sql`insert into openbuch_belegordner (art, name, adresse, ciphertext, aktiv) values ('webdav', 'Cloud', 'https://cloud.example/Belege/', ${geheim}, false)`;
    await sql`insert into psp_connections (provider, name, account_id, ciphertext, key_hint, fetch_from, abruf_start) values
      ('stripe', 'Stripe-Konto', 'acct_1', ${geheim}, '…1234', '2026-01-01', '2026-01-01'),
      ('woocommerce', 'Zahlungen des Shops', 'shop.example', ${geheim}, '…1234', '2026-01-01', '2026-01-01')`;
    await sql`insert into webhooks (url, haben_url, events, ciphertext) values ('https://n8n.example/webhook/1', 'http://localhost', '{rechnung.bezahlt}', ${geheim}),
      ('https://crm.example/haken', 'http://localhost', '{rechnung.bezahlt}', ${geheim})`;
    await token("Handy", ["adressbuch:lesen"]);
    await token("Kimai-Brücke", ["leistungen:schreiben"]);
    await token("n8n Rechnungen", ["rechnungen:lesen"]);
    await token("Assistent", ["haben:lesen"]);
    await token("Skript", ["belege:anlegen"]);
    const stand = await m.erweiterungenStand();
    expect(kurz(stand)).toEqual({
      Kaffeeladen: "woocommerce",
      Cloud: "webdav",
      "Stripe-Konto": "stripe",
      "n8n.example": "n8n",
      "Zahlungen des Shops": "woocommerce",
      Handy: "carddav",
      "Kimai-Brücke": "kimai",
      "n8n Rechnungen": "n8n",
      Assistent: "mcp",
      Skript: "api",
    });
    expect(stand.find((v) => v.name === "Kaffeeladen")?.fehler).toBe("Der Schlüssel gilt nicht mehr.");
    expect(stand.find((v) => v.name === "Stripe-Konto")?.zweck).toBe("Umsätze abrufen");
    expect(stand.find((v) => v.name === "Cloud")?.pause).toBe(true);
    expect(JSON.stringify(stand)).not.toContain(GEHEIM);
    expect(stand.every((v) => !("ciphertext" in v))).toBe(true);
  });

  it("zeigt Qonto und das Postfach für den Versand; das Postfach trennt nur seine eigene Seite mit frischer Anmeldung", async () => {
    await sql`insert into openbuch_qonto (organisation, ciphertext, ab, konten) values ('firma', ${geheim}, '2026-01-01', '[]')`;
    await sql`insert into openbuch_mail_accounts (id, client_id, ciphertext, address, account_id, from_address, connected_at, revoked_at)
      values ('google', 'client', ${geheim}, 'rechnung@example.com', 'sub-1', 'rechnung@example.com', now(), now())`;
    const stand = await m.erweiterungenStand();
    expect(kurz(stand)).toEqual({ Qonto: "qonto", "rechnung@example.com": "mailkonto" });
    const postfach = stand.find((v) => v.erweiterung === "mailkonto")!;
    expect(postfach).toMatchObject({ fest: true, fehler: "Der Zugriff wurde beendet. Verbinde das Postfach neu." });
    await expect(m.erweiterungTrennen(ACTOR, postfach.quelle, postfach.id)).rejects.toThrow("Einstellungen › E-Mail");
    await m.erweiterungTrennen(ACTOR, "qonto", "");
    expect(kurz(await m.erweiterungenStand())).toEqual({ "rechnung@example.com": "mailkonto" });
  });

  it("trennt genau die gewählte Verbindung und behält beim Shop, was schon übernommen ist", async () => {
    await sql`insert into openbuch_shops (anbieter, name, adresse, ab, belegart, stand, ciphertext) values
      ('woocommerce', 'Kaffeeladen', 'https://shop.example', '2026-01-01', 'rechnung', now(), ${geheim}),
      ('woocommerce', 'Teeladen', 'https://tee.example', '2026-01-01', 'rechnung', now(), ${geheim})`;
    await token("Skript", ["belege:anlegen"]);
    const vorher = await m.erweiterungenStand();
    const weg = async (name: string) => {
      const v = vorher.find((x) => x.name === name)!;
      await m.erweiterungTrennen(ACTOR, v.quelle, v.id);
    };
    await weg("Kaffeeladen");
    expect(kurz(await m.erweiterungenStand())).toEqual({ Teeladen: "woocommerce", Skript: "api" });
    expect(await sql`select name, ciphertext is null as leer from openbuch_shops order by name`).toEqual([
      { name: "Kaffeeladen", leer: true },
      { name: "Teeladen", leer: false },
    ]);
    await weg("Skript");
    expect(kurz(await m.erweiterungenStand())).toEqual({ Teeladen: "woocommerce" });
    expect((await sql`select revoked_at is not null as weg from mcp_tokens`)[0]!.weg).toBe(true);
  });
});

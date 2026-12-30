import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "../api/openbuch/test-zugang.ts";
import { empfaengerStarten, type Empfaenger } from "./test-empfaenger.ts";

/** Was ein Webhook die anderen, das Speichern und fremde Rechte nicht kosten darf */
describe.skipIf(!testDatabaseUrl)("Webhooks: Reihenfolge, Rechte und stumme Empfänger (Postgres)", () => {
  let t: TestApi;
  let webhooks: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let empfaenger: Empfaenger;
  let kunde: string;
  const zeile = { description: "Keramikbecher", quantity: 2000, unit: "Stk.", unitPrice: 2_400, taxRate: 1900 };

  beforeAll(async () => {
    t = await testApi();
    process.env.HABEN_SCHEDULER = "off";
    webhooks = await import("./index.ts");
    webhooks.setAnstossenForTests(false);
    mcp = await import("../mcp/index.ts");
    empfaenger = await empfaengerStarten();
  }, 120_000);
  afterAll(async () => {
    await empfaenger.close();
    await t.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await t.sql`delete from openbuch_webhook_ereignisse`;
    await t.sql`delete from webhooks`;
    await testFirma(t.sql);
    await mcp.setMcpEnabled(AKTEUR, true);
    kunde = (await t.sql`insert into contacts (name, strasse, plz, ort) values ('Lena Muster', 'Weg 1', '10115', 'Berlin') returning id`)[0]!.id;
    await t.sql`delete from openbuch_webhook_ereignisse`;
    empfaenger.received.length = 0;
  }, 120_000);

  const angekommen = () => empfaenger.received.map(({ body }) => (JSON.parse(body) as { type: string }).type);

  it("meldet eine Sammeländerung, ohne auf die Hash-Kette des Protokolls zu warten, und jedem Webhook alles", async () => {
    for (const nr of [1, 2, 3]) await webhooks.createWebhook(AKTEUR, { url: `http://192.0.2.${nr}/x`, events: ["kontakt.geaendert"] });
    await t.sql`insert into openbuch_webhook_ereignisse (art, objekt_id) select 'kontakt.geaendert', gen_random_uuid() from generate_series(1, 1200)`;
    // Als speicherte jemand gerade etwas: Wer die Kette hält, darf das Melden nicht aufhalten, und das Melden hält sie selbst nie
    await t.sql.begin(async (tx) => {
      await tx`select haben_lock_audit_chain()`;
      expect(await webhooks.aenderungenMelden()).toBe(1200);
    });
    const [stand] = await t.sql`select count(*)::int as zeilen, count(distinct event_id)::int as ereignisse, count(distinct occurred_at)::int as zeiten
      from webhook_deliveries`;
    expect(stand).toEqual({ zeilen: 3600, ereignisse: 1200, zeiten: 1200 });
  }, 30_000);

  it("stellt zu, was der Reihe nach geschah: erst angelegt, dann angenommen", async () => {
    await webhooks.createWebhook(AKTEUR, { url: empfaenger.url, events: ["angebot.angelegt", "angebot.festgeschrieben", "angebot.angenommen"] });
    const token = await t.token(["angebote:entwuerfe", "angebote:festschreiben"]);
    const { id } = (await t.call(token, "POST", "/angebote", { contactId: kunde, lines: [zeile] })).json;
    expect((await t.call(token, "POST", `/angebote/${id}/festschreiben`, {})).status).toBe(200);
    expect((await t.call(token, "POST", `/angebote/${id}/antwort`, { decision: "angenommen" })).status).toBe(200);
    await webhooks.zustellen();
    expect(angekommen()).toEqual(["angebot.angelegt", "angebot.festgeschrieben", "angebot.angenommen"]);
  }, 60_000);

  it("schickt einem Token nur Ereignisse, die es jetzt noch lesen darf, auch schon gemeldete nicht mehr", async () => {
    const token = await t.token(["webhooks:verwalten", "webhooks:intern", "kontakte:lesen", "angebote:lesen"]);
    const anlegen = await t.call(token, "POST", "/webhooks", { url: empfaenger.url, events: ["kontakt.geaendert", "angebot.angelegt"] });
    expect(anlegen.status, JSON.stringify(anlegen.json)).toBe(201);
    const schreiben = await t.token(["kontakte:schreiben"]);
    const aendern = (telefon: string) => t.call(schreiben, "PATCH", `/kontakte/${kunde}`, { telefon });
    const rechte = (scopes: string) => t.sql`update mcp_tokens set scopes = ${scopes} where 'webhooks:verwalten' = any (scopes)`;
    await aendern("1");
    // Gemeldet ist es, gesendet noch nicht
    expect((await t.sql`select type from webhook_deliveries`).map(({ type }) => type)).toEqual(["kontakt.geaendert"]);
    await rechte("{webhooks:verwalten,webhooks:intern,angebote:lesen}");
    await webhooks.zustellen();
    expect(angekommen()).toEqual([]);
    await aendern("2");
    expect(await t.sql`select type from webhook_deliveries`).toHaveLength(1);
    await rechte("{webhooks:verwalten,webhooks:intern,kontakte:lesen}");
    await webhooks.zustellen();
    expect(angekommen()).toEqual(["kontakt.geaendert"]);
  }, 60_000);

  it("versucht es bei einem stummen Empfänger einmal je Lauf, pausiert ihn nach einem Tag und sagt es dem Inhaber", async () => {
    const stumm = (await webhooks.createWebhook(AKTEUR, { url: "http://192.0.2.9/x", events: ["kontakt.geaendert"], description: "Altes Lager" })).webhook.id;
    await webhooks.createWebhook(AKTEUR, { url: empfaenger.url, events: ["kontakt.geaendert"] });
    await t.sql`insert into openbuch_webhook_ereignisse (art, objekt_id) select 'kontakt.geaendert', gen_random_uuid() from generate_series(1, 5)`;
    const echt = globalThis.fetch;
    const versuche: string[] = [];
    const netz = vi.spyOn(globalThis, "fetch").mockImplementation((async (ziel: URL, init: RequestInit) => {
      if (!String(ziel).includes("192.0.2.9")) return echt(ziel, init);
      versuche.push(String(ziel));
      throw Object.assign(new Error("Zeit um"), { name: "TimeoutError" });
    }) as typeof fetch);
    try {
      await webhooks.zustellen();
      expect(versuche).toHaveLength(1);
      expect(angekommen()).toHaveLength(5);
      // Der Rest ist frei und unversucht, statt je 15 Sekunden zu warten
      expect(
        await t.sql`select attempts, count(*)::int as n from webhook_deliveries where webhook_id = ${stumm} and claimed_until is null group by 1 order by 1`,
      ).toEqual([
        { attempts: 0, n: 4 },
        { attempts: 1, n: 1 },
      ]);
      // Neun Fehlschläge an einem Tag reichen nicht, der zehnte nach mehr als einem Tag schon
      await t.sql`update openbuch_webhook_stoerungen set anzahl = 8`;
      await webhooks.zustellen();
      expect((await webhooks.getWebhook(stumm))!.enabled).toBe(true);
      await t.sql`update openbuch_webhook_stoerungen set seit = now() - interval '25 hours'`;
      await webhooks.zustellen();
      expect((await webhooks.getWebhook(stumm))!.enabled).toBe(false);
    } finally {
      netz.mockRestore();
    }
    const { listFristen } = await import("../finanzamt/index.ts");
    const { today } = await import("../../today.ts");
    const meine = async () => (await listFristen(today())).filter(({ id }) => id === `webhook-${stumm}`);
    expect(await meine()).toMatchObject([{ art: "zugang", titel: "Webhook „Altes Lager“ pausiert", status: "offen", link: "/einstellungen?bereich=ki" }]);
    await webhooks.setWebhookEnabled(AKTEUR, stumm, true);
    expect(await meine()).toEqual([]);
    expect(await webhooks.pausierteWebhooks()).toEqual([]);
  }, 60_000);
});

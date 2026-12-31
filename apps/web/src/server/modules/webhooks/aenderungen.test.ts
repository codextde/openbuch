import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "../api/openbuch/test-zugang.ts";
import { EREIGNIS_ARTEN } from "./arten.ts";
import { empfaengerStarten, type Empfaenger } from "./test-empfaenger.ts";

/** Ereignisse, die Trigger vormerken: echte Aufrufe der REST-API, gezählt an den Zustellungen nach dem Takt des Zustellers */
describe.skipIf(!testDatabaseUrl)("Webhooks: jede Änderung (Postgres)", () => {
  let t: TestApi;
  let webhooks: typeof import("./index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let empfaenger: Empfaenger;
  let kunde: string;
  const zeile = { description: "Keramikbecher", quantity: 2000, unit: "Stk.", unitPrice: 2_400, taxRate: 1900 };

  /** Neue Meldungen seit dem letzten Aufruf, nur die Arten des Tests */
  async function gemeldet(...bereiche: string[]) {
    await webhooks.aenderungenMelden();
    const zeilen = await t.sql`delete from webhook_deliveries returning type, object_id, occurred_at`;
    return zeilen
      .filter((z) => bereiche.includes((z.type as string).split(".")[0]!))
      .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime())
      .map((z) => [z.type, z.object_id]);
  }

  async function ruf(token: string, method: string, path: string, body?: unknown) {
    const antwort = await t.call(token, method, path, body);
    expect(antwort.status, `${method} ${path} ${JSON.stringify(antwort.json)}`).toBeLessThan(300);
    return antwort.json;
  }

  beforeAll(async () => {
    t = await testApi();
    process.env.HABEN_SCHEDULER = "off";
    webhooks = await import("./index.ts");
    webhooks.setAnstossenForTests(false);
    rechnungen = await import("../rechnungen/index.ts");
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
    empfaenger.received.length = 0;
    await webhooks.createWebhook(AKTEUR, { url: empfaenger.url, events: [...EREIGNIS_ARTEN] });
  }, 120_000);

  it("meldet Anlegen, Ändern und Löschen eines Entwurfs, beim Festschreiben nur das Festschreiben", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "angebote:entwuerfe", "angebote:festschreiben"]);
    const { id } = await ruf(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile] });
    await ruf(token, "PATCH", `/rechnungen/${id}`, { lines: [{ ...zeile, quantity: 3000 }] });
    await ruf(token, "DELETE", `/rechnungen/${id}`);
    expect(await gemeldet("rechnung")).toEqual([
      ["rechnung.angelegt", id],
      ["rechnung.geaendert", id],
      ["rechnung.geloescht", id],
    ]);
    const angebot = await ruf(token, "POST", "/angebote", { contactId: kunde, lines: [zeile] });
    await gemeldet("angebot");
    await ruf(token, "POST", `/angebote/${angebot.id}/festschreiben`, {});
    expect(await gemeldet("angebot")).toEqual([["angebot.festgeschrieben", angebot.id]]);
  }, 60_000);

  it("meldet Lieferscheine, ohne das Festschreiben als Löschen, und den Lieferstand der Auftragsbestätigung", async () => {
    const token = await t.token(["auftragsbestaetigungen:anlegen", "lieferscheine:entwuerfe", "lieferscheine:festschreiben"], "*");
    const ab = (await ruf(token, "POST", "/auftragsbestaetigungen", { contactId: kunde, lines: [zeile], externalSource: "shop", externalId: "1" })).id;
    const { id } = await ruf(token, "POST", "/lieferscheine", { orderConfirmationId: ab });
    expect(await gemeldet("auftragsbestaetigung", "lieferschein")).toEqual([
      ["auftragsbestaetigung.festgeschrieben", ab],
      ["lieferschein.angelegt", id],
    ]);
    await ruf(token, "PATCH", `/lieferscheine/${id}`, { note: "Hintereingang" });
    await ruf(token, "POST", `/lieferscheine/${id}/festschreiben`, {});
    expect((await gemeldet("auftragsbestaetigung", "lieferschein")).toSorted()).toEqual([
      ["auftragsbestaetigung.geaendert", ab],
      ["lieferschein.festgeschrieben", id],
      ["lieferschein.geaendert", id],
    ]);
    await rechnungen.cancelDeliveryNote(AKTEUR, id, "2026-12-01");
    expect((await gemeldet("auftragsbestaetigung", "lieferschein")).toSorted()).toEqual([
      ["auftragsbestaetigung.geaendert", ab],
      ["lieferschein.storniert", id],
    ]);
  }, 60_000);

  it("meldet Artikel, gelöschte Kontakte und Belege", async () => {
    const token = await t.token(["artikel:schreiben", "belege:anlegen", "belege:bearbeiten", "belege:buchen", "belege:stornieren"]);
    const artikel = (await ruf(token, "POST", "/artikel", { number: "K-1", description: "Becher", unit: "Stk.", unitPrice: 900, taxRate: 1900 })).id;
    await ruf(token, "PATCH", `/artikel/${artikel}`, { unitPrice: 950 });
    await ruf(token, "PATCH", `/artikel/${artikel}`, { archived: true });
    const stammdaten = await import("../stammdaten/index.ts");
    await stammdaten.deleteContact(AKTEUR, kunde);
    expect(await gemeldet("artikel", "kontakt")).toEqual([
      ["artikel.angelegt", artikel],
      ["artikel.geaendert", artikel],
      ["artikel.archiviert", artikel],
      ["kontakt.geloescht", kunde],
    ]);

    const eigenbeleg = { documentDate: "2026-11-05", supplierName: "Parkhaus", purpose: "Parken", reason: "Automat", gross: 850, category: "kfzSonstige" };
    const offen = (await ruf(token, "POST", "/belege/eigenbeleg", { ...eigenbeleg, payment: "privat" })).id;
    const { version } = await ruf(token, "GET", `/belege/${offen}`);
    await ruf(token, "PATCH", `/belege/${offen}`, { version, note: "Termin Nord" });
    await ruf(token, "DELETE", `/belege/${offen}`);
    const gebucht = (await ruf(token, "POST", "/belege/eigenbeleg", { ...eigenbeleg, payment: "privat", gross: 900, buchen: true })).id;
    await ruf(token, "POST", `/belege/${gebucht}/storno`, { reason: "Doppelt erfasst" });
    expect((await gemeldet("beleg")).filter(([art]) => art !== "beleg.hochgeladen")).toEqual([
      ["beleg.geaendert", offen],
      ["beleg.geloescht", offen],
      ["beleg.gebucht", gebucht],
      ["beleg.storniert", gebucht],
    ]);
  }, 60_000);

  it("meldet eine überfällige Rechnung einmal je Fälligkeit und eine Mahnung", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:mahnen"], "*", { finalizeUnpaid: true });
    const eingabe = { contactId: kunde, issueDate: "2026-09-01", serviceFrom: "2026-09-01", paymentTermDays: 14, lines: [zeile] };
    const { id } = await ruf(token, "POST", "/rechnungen", { ...eingabe, externalSource: "shop", externalId: "b-1" });
    await ruf(token, "POST", `/rechnungen/${id}/festschreiben`, {});
    await gemeldet("rechnung");
    expect(await rechnungen.ueberfaelligMelden("2026-09-10")).toBe(0);
    expect(await rechnungen.ueberfaelligMelden("2026-09-20")).toBe(1);
    expect(await rechnungen.ueberfaelligMelden("2026-09-21")).toBe(0);
    await ruf(token, "POST", `/rechnungen/${id}/mahnungen`, { level: 1 });
    expect(await gemeldet("rechnung", "mahnung")).toEqual([
      ["rechnung.ueberfaellig", id],
      ["mahnung.erstellt", id],
    ]);
  }, 60_000);

  it("meldet eine zurückgenommene Mahnung und eine zurückgenommene Antwort", async () => {
    const token = await t.token(
      ["rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:mahnen", "angebote:entwuerfe", "angebote:festschreiben"],
      "*",
      {
        finalizeUnpaid: true,
      },
    );
    const eingabe = { contactId: kunde, issueDate: "2026-09-01", serviceFrom: "2026-09-01", paymentTermDays: 14, lines: [zeile] };
    const { id } = await ruf(token, "POST", "/rechnungen", { ...eingabe, externalSource: "shop", externalId: "b-1" });
    await ruf(token, "POST", `/rechnungen/${id}/festschreiben`, {});
    const mahnung = await ruf(token, "POST", `/rechnungen/${id}/mahnungen`, { level: 1 });
    await gemeldet("mahnung");
    await rechnungen.withdrawDunning(AKTEUR, { id: mahnung.id, reason: "Zahlung war unterwegs" });
    expect(await gemeldet("rechnung", "mahnung")).toEqual([["mahnung.zurueckgenommen", id]]);

    const angebot = await ruf(token, "POST", "/angebote", { contactId: kunde, lines: [zeile] });
    await ruf(token, "POST", `/angebote/${angebot.id}/festschreiben`, {});
    await rechnungen.setQuoteDecision(AKTEUR, angebot.id, "angenommen");
    await gemeldet("angebot");
    await rechnungen.setQuoteDecision(AKTEUR, angebot.id, null);
    expect(await gemeldet("angebot")).toEqual([["angebot.antwort_zurueckgenommen", angebot.id]]);
    await rechnungen.setQuoteDecision(AKTEUR, angebot.id, "abgelehnt");
    expect(await gemeldet("angebot")).toEqual([["angebot.abgelehnt", angebot.id]]);
  }, 60_000);

  it("meldet neue Bankumsätze der letzten 30 Tage, ältere nicht, und nur erfolgreiche Übermittlungen", async () => {
    const [konto] = await t.sql`insert into bank_accounts (name, iban) values ('Girokonto', 'DE89370400440532013000') returning id`;
    const [imp] = await t.sql`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${konto!.id}, 'a.csv', 'test', 'x', 2, 0) returning id`;
    const umsatz = async (tage: number, hash: string) =>
      (
        await t.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, dedup_hash)
          values (${konto!.id}, ${imp!.id}, current_date - ${tage}::int, 100, ${hash}) returning id`
      )[0]!.id;
    await umsatz(60, "alt");
    const neu = await umsatz(1, "neu");
    const zm = (kind: string, ok: boolean) =>
      t.sql`insert into zm_submissions (year, month, zeilen, kind, ok, code, message, request_xml, response_xml, server_response_xml, transfer_ticket)
        values (2026, 43, '[]', ${kind}, ${ok}, 0, '', '', '', '', 'et123') returning id`;
    await zm("validate", true);
    await zm("send", false);
    const gesendet = (await zm("send", true))[0]!.id;
    expect(await gemeldet("bank", "elster")).toEqual([
      ["bank.umsatz_neu", neu],
      ["elster.gesendet", gesendet],
    ]);
    const lesen = await t.token(["elster:lesen"]);
    expect((await t.call(await t.token(["uebersicht:lesen"]), "GET", "/elster")).status).toBe(403);
    expect((await ruf(lesen, "GET", "/elster")).data).toMatchObject([{ id: gesendet, form: "zm", period: "2026-Q3", transferTicket: "et123" }]);
    expect(await ruf(lesen, "GET", `/elster/${gesendet}`)).toMatchObject({ name: "Zusammenfassende Meldung", corrected: false });
  }, 60_000);

  it("schreibt ohne Abonnenten nichts vor und rollt mit der Aktion zurück", async () => {
    await t.sql`delete from webhooks`;
    await webhooks.createWebhook(AKTEUR, { url: empfaenger.url, events: ["artikel.angelegt"] });
    const token = await t.token(["rechnungen:entwuerfe"]);
    await ruf(token, "POST", "/rechnungen", { contactId: kunde, lines: [zeile] });
    expect(await t.sql`select art from openbuch_webhook_ereignisse`).toEqual([]);
    await expect(
      t.sql.begin(async (tx) => {
        await tx`insert into articles (description, unit, unit_price, tax_rate) values ('Becher', 'Stk.', 100, 1900)`;
        throw new Error("zurück");
      }),
    ).rejects.toThrow("zurück");
    expect(await t.sql`select art from openbuch_webhook_ereignisse`).toEqual([]);
  }, 60_000);

  it("sagt dem Webhook eines Tokens noch, dass es widerrufen ist, aber nichts über andere Tokens", async () => {
    await t.sql`delete from webhooks`;
    const eigenes = await t.token(["webhooks:verwalten", "webhooks:intern"]);
    const fremdes = await t.token(["webhooks:verwalten", "webhooks:intern"]);
    const abonnieren = (token: string) => ruf(token, "POST", "/webhooks", { url: empfaenger.url, events: ["token.widerrufen"] });
    const webhook = await abonnieren(eigenes);
    await abonnieren(fremdes);
    const { id } = await ruf(eigenes, "GET", "/token");
    await mcp.revokeMcpToken(AKTEUR, id);
    await webhooks.aenderungenMelden();
    expect(await t.sql`select webhook_id, object_id from webhook_deliveries`).toEqual([{ webhook_id: webhook.id, object_id: id }]);
    expect(await webhooks.zustellen()).toEqual({ zugestellt: 1, fehler: 0 });
    expect(JSON.parse(empfaenger.received[0]!.body)).toMatchObject({ type: "token.widerrufen", data: { id, url: expect.stringMatching(/\/api\/v1\/token$/) } });
  }, 60_000);

  it("lässt ein Token ohne webhooks:intern nur an öffentliche Adressen", async () => {
    const ohne = await t.token(["webhooks:verwalten", "rechnungen:lesen"]);
    for (const url of [empfaenger.url, "http://10.0.0.5/x", "http://[::ffff:192.168.1.1]/x", "http://[fd00::1]/x", "http://100.64.1.1/"]) {
      const antwort = await t.call(ohne, "POST", "/webhooks", { url, events: ["rechnung.bezahlt"] });
      expect([antwort.status, antwort.json.error?.message], url).toEqual([422, expect.stringMatching(/webhooks:intern/)]);
    }
    // Zeigt ein erlaubter Name später ins eigene Netz, geht auch dann nichts hinaus
    const { id } = await ruf(ohne, "POST", "/webhooks", { url: "http://192.0.2.1/x", events: ["rechnung.bezahlt"] });
    await t.sql`update webhooks set url = ${empfaenger.url} where id = ${id}`;
    expect(await ruf(ohne, "POST", `/webhooks/${id}/test`)).toEqual({ ok: false, httpStatus: null, error: "Gesperrte Adresse" });
    expect(empfaenger.received).toEqual([]);
  }, 60_000);
});

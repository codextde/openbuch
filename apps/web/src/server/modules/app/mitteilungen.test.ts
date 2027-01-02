import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { appModule, person, rufe, verbinde } from "./test-app.ts";

/* Mitteilungen der App: dieselben Zeilen wie die Glocke, nur was die Person sehen darf und für „Gerät“ gewählt hat. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("Mitteilungen der OpenBuch-App (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;
  let access: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    m.mcp.resetOAuthStateForTests();
    await leeren(sql)`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_app_einstellung, openbuch_app_geraete, mcp_tokens,
      mcp_oauth_clients, openbuch_rechte, "user", company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await sql`insert into "user" (id, name, email, role) values ('mia', 'Mia', 'mia@example.test', 'mitarbeiter'), ('ina', 'Ina', 'ina@example.test', 'inhaber')`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('mia', 'belege', 'bearbeiten')`;
    await m.geraete.erlaubeApp("ina", true);
    ({ access } = await verbinde(await person("mia", "mitarbeiter")));
  });

  const melde = (titel: string, { art = "beleg", pfad = "/belege", vor = "1 minute", wer = "mia" } = {}) =>
    sql`insert into openbuch_benachrichtigungen (user_id, art, schluessel, titel, pfad, in_app, mail_offen, push_offen, erstellt_at)
      values (${wer}, ${art}, ${titel}, ${titel}, ${pfad}, true, false, false, now() - ${vor}::interval)`;
  const hole = async (nach?: string) => (await rufe("mitteilungen", access, { query: nach ? `?nach=${nach}` : "" })).json;
  const titel = ({ data }: { data: { titel: string }[] }) => data.map((eine) => eine.titel);

  it("liefert die neuesten zuerst und mit der Marke nur, was dazukam", async () => {
    expect(await hole()).toEqual({ data: [], cursor: null });
    await melde("Erster", { vor: "3 minutes" });
    await melde("Zweiter", { vor: "2 minutes" });
    const anfang = await hole();
    expect(titel(anfang)).toEqual(["Zweiter", "Erster"]);
    expect(anfang.data[0]).toEqual({ id: expect.any(String), titel: "Zweiter", text: "", pfad: "/belege", zeit: expect.any(String), gelesen: false });
    expect(await hole(anfang.cursor)).toEqual({ data: [], cursor: anfang.cursor });
    await melde("Dritter");
    const danach = await hole(anfang.cursor);
    expect(titel(danach)).toEqual(["Dritter"]);
    expect(titel(await hole(danach.cursor))).toEqual([]);
  });

  it("wartet mit ganz neuen, damit eine spät fertige Transaktion nicht übersprungen wird", async () => {
    await melde("Gerade eben", { vor: "1 second" });
    expect(await hole()).toEqual({ data: [], cursor: null });
  });

  it("höchstens 50, und nur die eigenen", async () => {
    for (let i = 0; i < 53; i++) await melde(`Nr. ${i}`, { vor: `${100 - i} minutes` });
    await melde("Für Ina", { wer: "ina" });
    const { data } = await hole();
    expect([data.length, data[0].titel, data.at(-1).titel]).toEqual([50, "Nr. 52", "Nr. 3"]);
  });

  it("nennt nichts, was die Person nicht öffnen darf oder fürs Gerät abgeschaltet hat; die Marke rückt trotzdem weiter", async () => {
    await melde("Zahlung", { art: "eingang", pfad: "/bank", vor: "3 minutes" });
    await melde("Beleg da");
    await melde("Kanzlei", { art: "kanzlei", pfad: "/einstellungen", vor: "1 minute" });
    const sichtbar = await hole();
    expect(titel(sichtbar)).toEqual(["Beleg da"]);
    await sql`insert into openbuch_benachrichtigung_wahl (id, wege) values ('mia', '{"beleg": {"app": true, "mail": false, "push": false}}')`;
    expect(titel(await hole())).toEqual([]);
    expect((await hole(sichtbar.cursor)).data).toEqual([]);
  });

  it("schweigt in der Ruhezeit und holt danach nach; die Liste selbst bleibt lesbar", async () => {
    await melde("Alt", { vor: "5 minutes" });
    const { cursor } = await hole();
    await melde("Nachts");
    await sql`insert into openbuch_benachrichtigung_wahl (id, ruhe_von, ruhe_bis) values ('mia', 22, 7)`;
    const { mitteilungenFuerApp } = await import("../benachrichtigung/index.ts");
    const { betrachter } = await import("../../rechte/betrachter.ts");
    const wer = betrachter({ id: "mia", role: "mitarbeiter", rechte: { belege: "bearbeiten" } });
    expect(await mitteilungenFuerApp(wer, cursor, new Date("2027-01-05T02:00:00Z"))).toEqual({ data: [], cursor });
    expect(titel(await mitteilungenFuerApp(wer, null, new Date("2027-01-05T02:00:00Z")))).toEqual(["Nachts", "Alt"]);
    expect(titel(await mitteilungenFuerApp(wer, cursor, new Date("2027-01-05T10:00:00Z")))).toEqual(["Nachts"]);
  });

  it("lehnt eine erfundene Marke ab, und die Steuerberatung bekommt gar keine", async () => {
    expect((await rufe("mitteilungen", access, { query: "?nach=1%27%20or%201=1" })).status).toBe(400);
    await sql`insert into "user" (id, name, email, role) values ('stb', 'Sven', 'sven@example.test', 'steuerberatung')`;
    const stb = await verbinde(await person("stb", "steuerberatung"));
    expect(await rufe("mitteilungen", stb.access)).toMatchObject({ status: 403, json: { error: { code: "forbidden" } } });
  });
});

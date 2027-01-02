import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { angemeldet, appModule, oeffne, person, rufe, type TestVerbindung, verbinde, webAnsicht } from "./test-app.ts";

/* OpenBuch-App mit mehreren Firmen: Eine Verbindung gehört zu einer Firma, das Gerät steht neben den Sitzungen in der Zentrale. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("OpenBuch-App mit mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let m: Awaited<ReturnType<typeof appModule>>;
  let kontext: typeof import("../../firmen/kontext.ts");
  let vorher: TestVerbindung;
  let cookieVorher: string;

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber')`;
    await haupt`insert into company (id, name) values (1, ${HAUPT.name}) on conflict (id) do nothing`;
    kontext = await import("../../firmen/kontext.ts");
    m = await appModule();
    // Verbunden, als es nur eine Firma gab
    await m.geraete.erlaubeApp("ina", true);
    vorher = await verbinde(await person("ina", "inhaber"), "Von früher");
    ({ cookie: cookieVorher } = await webAnsicht(vorher.access));
    test = await zweiteFirma(haupt);
    await test.zweite`insert into company (id, name) values (1, 'Zweite UG') on conflict (id) do nothing`;
    const { personEintragen } = await import("../../firmen/zugang.ts");
    await in2(() => personEintragen("ina", { id: "ina", name: "Ina", email: "ina@example.test" }, "mitarbeiter"));
  }, 180_000);
  beforeEach(() => {
    for (const hier of [in1, in2]) hier(() => m.mcp.resetOAuthStateForTests());
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  it("Geräte und ihre Sitzungen ziehen mit den Zugängen um, auch an der Adresse von früher", async () => {
    expect(await haupt`select 1 from openbuch_app_geraete`).toHaveLength(0);
    expect(await in1(() => angemeldet(cookieVorher))).toMatchObject({ id: "ina", inApp: true });
    // Ohne /f/<kennung>, wie die App es kennt: erste Firma, und danach geht es unter deren Adresse weiter
    const ohneAnfang = await kontext.inFirma(HAUPT, () => webAnsicht(vorher.access, "/belege"), "");
    expect(ohneAnfang.ziel).toBe("/f/erste/belege");
  });

  it("jede Firma erlaubt die App für sich, und eine erfundene antwortet wie eine, die es nicht tut", async () => {
    expect((await in1(() => rufe("info", null))).json.verbinden).toBe(true);
    const nein = await in2(() => rufe("info", null));
    expect(nein.json.verbinden).toBe(false);
    expect(await kontext.inFirma({ ...kontext.ZENTRALE, kennung: "erfunden" }, () => rufe("info", null))).toEqual(nein);
  });

  it("Token, Code und Sitzung der einen Firma öffnen die andere nicht", async () => {
    await in2(() => m.geraete.erlaubeApp("ina", true));
    const zweite = await in2(async () => verbinde(await person("ina", "mitarbeiter"), "iPhone"));
    expect((await in2(() => rufe("verbindung", zweite.access))).json.firma).toBe("Zweite UG");
    expect((await in1(() => rufe("verbindung", zweite.access))).status).toBe(401);
    const { json } = await in2(() => rufe("sitzung", zweite.access, { body: { ziel: "/f/zweite/belege" } }));
    expect(json.url).toContain("/f/zweite/api/app/oeffnen?code=");
    expect((await in1(() => oeffne(json.url))).status).toBe(401);
    for (const ziel of ["/f/erste/belege", "/f/zweite-firma/belege"])
      expect((await in2(() => rufe("sitzung", zweite.access, { body: { ziel } }))).status, ziel).toBe(400);
    const { cookie, ziel } = await in2(() => webAnsicht(zweite.access, "/f/zweite/belege?status=neu"));
    expect(ziel).toBe("/f/zweite/belege?status=neu");
    expect(await in2(() => angemeldet(cookie))).toMatchObject({ konto: "mitarbeiter" });
    expect(await in1(() => angemeldet(cookie))).toBeNull();
    expect(await kontext.inZentrale(() => m.rollen.angemeldetePerson(new Headers({ cookie })))).toBeNull();
    // Keine Anmeldung in der Firma je geöffneter Web-Ansicht
    expect(await test.zweite`select 1 from user_logins where method = 'app'`).toHaveLength(0);
  });

  it("die Person sieht ihre Geräte aller Firmen, der Inhaber nur die seiner", async () => {
    const meine = await in1(() => m.geraete.geraeteDerPerson("ina"));
    expect(meine.map(({ geraet, firmenname }) => `${firmenname}: ${geraet}`).sort()).toEqual(["Erste GmbH: Von früher", "Zweite UG: iPhone"]);
    expect((await in1(() => m.geraete.geraeteDerFirma())).map(({ geraet }) => geraet)).toEqual(["Von früher"]);
  });

  it("andere Rechte in einer Firma trennen nur deren Geräte", async () => {
    await in2(async () => verbinde(await person("ina", "mitarbeiter"), "Tablet"));
    await test.zweite`insert into openbuch_rechte (user_id, bereich, stufe) values ('ina', 'belege', 'bearbeiten')`;
    expect(await in2(() => m.geraete.geraeteDerFirma())).toEqual([]);
    expect((await in1(() => rufe("verbindung", vorher.access))).status).toBe(200);
    await in2(async () => verbinde(await person("ina", "mitarbeiter"), "iPhone"));
  });

  it("gesperrt in einer Firma endet nur deren Verbindung; ein neues Passwort beendet alle", async () => {
    const [iphone] = await in2(() => m.geraete.geraeteDerFirma());
    await test.zweite`insert into "user" (id, name, email, role) values ('chefin', 'Cleo', 'cleo@example.test', 'inhaber') on conflict do nothing`;
    const { lockAccount } = await import("../zugang/index.ts");
    await in2(() => lockAccount("chefin", "ina"));
    expect(await in2(() => m.geraete.verbindungZu(iphone!.id))).toBeNull();
    expect((await in1(() => rufe("verbindung", vorher.access))).status).toBe(200);
    const { withActor } = await import("../../db/actor.ts");
    const { vertrauenBeenden } = await import("../../vertrauter-browser.ts");
    await kontext.inZentrale(() => withActor("ina", (tx) => vertrauenBeenden(tx, "ina")));
    expect((await in1(() => rufe("verbindung", vorher.access))).status).toBe(401);
    expect(await in1(() => angemeldet(cookieVorher))).toBeNull();
    // Was die Zentrale beendet hat, steht danach auch im Änderungsprotokoll der Firma
    const [letztes] = await haupt`select actor, action from token_events order by at desc, id desc limit 1`;
    expect(letztes).toEqual({ actor: "system:app", action: "App getrennt: Von früher" });
  });

  it("nirgends mehr zugelassen, bleibt auch in der Zentrale kein Gerät stehen", async () => {
    await in1(async () => verbinde(await person("ina", "inhaber"), "Letztes"));
    await haupt`insert into invitations (token_hash, role, label, created_by, expires_at, accepted_at, accepted_email)
      values ('chefin', 'inhaber', 'Cleo', 'ina', now() + interval '1 day', now(), 'cleo@example.test')`;
    await haupt`insert into "user" (id, name, email, role) values ('chefin', 'Cleo', 'cleo@example.test', 'inhaber')`;
    const { lockAccount } = await import("../zugang/index.ts");
    await in1(() => lockAccount("chefin", "ina"));
    const { zugangAbgleichen } = await import("../../firmen/zugang.ts");
    await zugangAbgleichen("chefin", "ina");
    const { db } = await import("../../db/index.ts");
    const { appGeraete } = await import("../../db/openbuch/app.ts");
    expect(await kontext.inZentrale(() => db.select({ id: appGeraete.id }).from(appGeraete))).toEqual([]);
  });
});

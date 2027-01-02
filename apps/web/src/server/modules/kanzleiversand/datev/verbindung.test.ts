import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { ACTOR, legeFirmaAn } from "./test-datev-daten.ts";
import { starteDatevServer, TESTCLIENT, type Testdatev } from "./test-datev.ts";

const CLIENT = { umgebung: "produktion", ...TESTCLIENT, dienst: "buchungen", steuer: "getrennt" } as const;

/* Anmeldung bei DATEV mit dem Client des Betreibers, gegen die nachgebaute Anmeldeseite in test-datev.ts */
describe.skipIf(!testDatabaseUrl)("Verbindung zu DATEV (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let m: typeof import("../index.ts");
  let datev: Testdatev;
  let umgebung: ReturnType<typeof import("../../../env.ts").env>;

  beforeAll(async () => {
    sql = await setupTestDb();
    datev = await starteDatevServer();
    umgebung = (await import("../../../env.ts")).env();
    umgebung.DATEV_API_URL = datev.url;
    m = await import("../index.ts");
    await legeFirmaAn(sql);
  }, 300_000);
  afterAll(async () => {
    await datev?.schliessen();
    await sql?.end();
  });
  beforeEach(async () => {
    datev.leeren();
    umgebung.BETTER_AUTH_URL = "https://buch.beispiel.de";
    await leeren(sql)`truncate openbuch_datev_anfragen, openbuch_datev_uebertragungen, openbuch_datev_verbindungen cascade`;
  });

  const rueckleitung = async (werte: object = {}) => {
    const { url } = await m.starteDatev(ACTOR, { ...CLIENT, ...werte });
    const ort = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
    const wert = (name: string) => ort.searchParams.get(name) ?? "";
    return { url, zurueck: { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") } };
  };
  const anmelden = async (werte: object = {}) => m.beendeDatev(ACTOR, (await rueckleitung(werte)).zurueck);
  const stand = (wo: "produktion" | "sandbox" = "produktion") => m.datevVerbindungStand(wo);

  it("zeigt nach der Anmeldung Mandant, Person und Ablauf und fragt nur nach den nötigen Rechten", async () => {
    const { url, zurueck } = await rueckleitung();
    const scope = new URL(url).searchParams.get("scope")!.split(" ");
    expect(scope).toEqual(expect.arrayContaining(["datev:accounting:extf-files-import", "offline_access", "datev:iam:client:29098-55003"]));
    await m.beendeDatev(ACTOR, zurueck);
    const { verbunden, entzogen, letzterFehler } = await stand();
    expect(verbunden).toMatchObject({ mandant: "29098-55003", mandantName: "Echte GmbH", person: "Erika Mustermann" });
    expect([entzogen, letzterFehler]).toEqual([false, ""]);
    expect(verbunden!.gueltigBis.getUTCFullYear()).toBe(new Date().getUTCFullYear() + 2);
    expect(await m.datevUmgebungen()).toEqual(["produktion"]);
    // Eine zweite Rückleitung mit demselben state tauscht nichts
    await expect(m.beendeDatev(ACTOR, zurueck)).rejects.toThrow("schon verwendet");

    const nurBelege = await rueckleitung({ dienst: "belege" });
    expect(new URL(nurBelege.url).searchParams.get("scope")).not.toMatch(/extf|datev:accounting/);
  });

  it("nimmt eine Rückleitung nur von der Person an, die begonnen hat", async () => {
    const { zurueck } = await rueckleitung();
    await expect(m.beendeDatev("jemand-anderes", zurueck)).rejects.toThrow("abgelaufen");
    await expect(m.beendeDatev(ACTOR, { ...zurueck, state: "falsch" })).rejects.toThrow("abgelaufen");
    await expect(m.beendeDatev(ACTOR, zurueck, new Date(Date.now() + 16 * 60_000))).rejects.toThrow("abgelaufen");
  });

  it.each([
    ["ohne freigeschalteten Dienst", "3", "Buchungsdatenservice für dich noch nicht"],
    ["ohne Belege online", "4", "Belege online noch nicht angelegt"],
    ["mit unbekannten Nummern", "9", "kennt diese Berater- und Mandantennummer nicht"],
  ])("verbindet %s nicht und beendet den Zugriff bei DATEV", async (_, mandantNr, text) => {
    await anmelden({ umgebung: "sandbox", beraterNr: "455148", mandantNr });
    const { verbunden, letzterFehler } = await stand("sandbox");
    expect(verbunden).toBeNull();
    expect(letzterFehler).toContain(text);
    expect(datev.widerrufen).toContain("refresh_token");
  });

  it("nennt den Grund, wenn jemand abbricht, der Schlüssel falsch ist oder die Antwort nicht zur Anmeldung gehört", async () => {
    datev.ablehnung = { error: "access_denied", beschreibung: "abgebrochen" };
    await anmelden();
    expect((await stand()).letzterFehler).toContain("abgebrochen");
    datev.ablehnung = null;
    await anmelden({ clientSecret: "falsch" });
    expect((await stand()).letzterFehler).toContain("Clientschlüssel nicht an");
    datev.falscheNonce = true;
    await anmelden();
    expect(await stand()).toMatchObject({ verbunden: null, letzterFehler: expect.stringContaining("gehört nicht zu dieser Anmeldung") });
    expect(datev.widerrufen).toContain("refresh_token");
  });

  it("verlangt in der Produktion eine öffentliche Adresse und die Nummern der Firma, in der Testumgebung eigene", async () => {
    umgebung.BETTER_AUTH_URL = "http://localhost:3130";
    await expect(m.starteDatev(ACTOR, CLIENT)).rejects.toThrow("nur zu Adressen mit https://");
    umgebung.BETTER_AUTH_URL = "https://192.168.1.5";
    await expect(m.starteDatev(ACTOR, CLIENT)).rejects.toThrow("nur zu öffentlichen Domains");
    umgebung.BETTER_AUTH_URL = "http://localhost:3130";
    await expect(m.starteDatev(ACTOR, { ...CLIENT, umgebung: "sandbox" })).rejects.toThrow("Testmandanten");
    await anmelden({ umgebung: "sandbox", beraterNr: "455148", mandantNr: "1" });
    expect((await stand("sandbox")).verbunden!.mandant).toBe("455148-1");
    expect((await stand()).verbunden).toBeNull();
  });

  it("beendet beim erneuten Verbinden die alte Anmeldung und behält beim Scheitern die bestehende", async () => {
    await anmelden();
    datev.ablehnung = { error: "access_denied", beschreibung: "" };
    await anmelden({ clientSecret: "" });
    expect((await stand()).verbunden).not.toBeNull();
    expect(datev.widerrufen).toEqual([]);
    datev.ablehnung = null;
    await anmelden({ clientSecret: "" });
    expect(datev.widerrufen).toEqual(["refresh_token", "access_token"]);
    expect(datev.sitzungen.map((s) => s.beendet)).toEqual([true, false]);
    await m.vergissDatevClient(ACTOR, "produktion");
    expect((await stand()).clientId).toBe(TESTCLIENT.clientId);
    await m.trenneDatev(ACTOR, "produktion");
    expect(await stand()).toMatchObject({ verbunden: null, hatSchluessel: true });
    await m.vergissDatevClient(ACTOR, "produktion");
    expect(await stand()).toMatchObject({ clientId: "", hatSchluessel: false });
  });
});

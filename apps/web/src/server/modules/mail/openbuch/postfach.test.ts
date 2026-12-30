import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { adressProblem } from "./postfach-anbieter.ts";
import { type Nachgebaut, starteAnbieter, TESTCLIENT } from "./test-anbieter.ts";

const actor = "inhaber-1";
const HEUTE = new Date("2026-12-01T09:00:00Z");
const spaeter = (minuten: number) => new Date(HEUTE.getTime() + minuten * 60_000);

describe("Weiterleitungsadresse", () => {
  it.each([
    ["google", "http://localhost:3000/api/mail/callback", null],
    ["google", "https://buch.firma.de/api/mail/callback", null],
    ["google", "http://buch.firma.de/api/mail/callback", "https://"],
    ["google", "https://192.168.178.20/api/mail/callback", "öffentlichen Domains"],
    ["google", "https://openbuch.fritz.box/api/mail/callback", "öffentlichen Domains"],
    ["microsoft", "https://openbuch.fritz.box/api/mail/callback", null],
    ["microsoft", "http://192.168.178.20/api/mail/callback", "https://"],
  ] as const)("%s, %s", (anbieter, adresse, erwartet) => {
    const problem = adressProblem(anbieter, adresse);
    if (erwartet === null) expect(problem).toBeNull();
    else expect(problem).toContain(erwartet);
  });
});

describe.skipIf(!testDatabaseUrl)("Verbundenes Postfach (Postgres)", () => {
  let mail: typeof import("../index.ts");
  let konto: typeof import("./postfach-konto.ts");
  let sql: postgres.Sql;
  let falsch: Nachgebaut;

  beforeAll(async () => {
    sql = await setupTestDb();
    mail = await import("../index.ts");
    konto = await import("./postfach-konto.ts");
    falsch = await starteAnbieter();
    const e = (await import("../../../env.ts")).env();
    e.MAILPOSTFACH_URL = falsch.url;
    e.BETTER_AUTH_URL = "http://localhost:3130";
  }, 120_000);

  afterAll(async () => {
    await falsch?.schliessen();
    await sql?.end();
  });

  beforeEach(async () => {
    Object.assign(falsch, { gmail: [], graph: [], widerrufen: [], stoerung: {}, adresse: "max@firma.example", kennung: "konto-1", erneuerungen: 0 });
    for (const anbieter of ["google", "microsoft"] as const) konto.verwerfeToken(anbieter);
    await leeren(sql)`truncate openbuch_mail_accounts, openbuch_mail_content_files, openbuch_mail_contents, mail_log, mail_settings, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  type Weg = "google" | "microsoft";
  /** Klick auf „Mit … verbinden“, Zustimmung beim Anbieter, Rückleitung */
  const anmelden = async (provider: Weg, wer = actor) => {
    const { url } = await mail.startePostfach(wer, { provider, ...TESTCLIENT }, HEUTE);
    const antwort = await fetch(url, { redirect: "manual" });
    const params = new URL(antwort.headers.get("location")!).searchParams;
    const wert = (name: string) => params.get(name) ?? "";
    return { state: wert("state"), code: wert("code"), error: wert("error"), beschreibung: wert("error_description") };
  };
  const verbinden = async (provider: Weg) => mail.beendePostfach(actor, await anmelden(provider), HEUTE);
  const ANHANG = { filename: "Rechnung.pdf", content: Buffer.from("%PDF-1.4"), contentType: "application/pdf" };
  const senden = (patch = {}) =>
    mail.send(actor, {
      kind: "rechnung",
      to: "kunde@kunde.example",
      subject: "Rechnung für März",
      text: "Text",
      html: "<p>Text</p>",
      attachments: [ANHANG],
      ...patch,
    });
  const zeile = async () => (await sql`select * from openbuch_mail_accounts where address is not null`)[0];

  it("fragt nur nach dem Recht zu senden, mit PKCE und einmaligem state", async () => {
    const google = new URL((await mail.startePostfach(actor, { provider: "google", ...TESTCLIENT })).url);
    expect(google.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/gmail.send");
    expect(Object.fromEntries(google.searchParams)).toMatchObject({
      ...{ code_challenge_method: "S256", access_type: "offline", redirect_uri: "http://localhost:3130/api/mail/callback" },
      state: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    const microsoft = new URL((await mail.startePostfach(actor, { provider: "microsoft", ...TESTCLIENT, tenant: "firma.example" })).url);
    expect(microsoft.pathname).toBe("/firma.example/oauth2/v2.0/authorize");
    expect(microsoft.searchParams.get("scope")).toBe("openid email profile offline_access https://graph.microsoft.com/Mail.Send");
  });

  it("verbindet Google und sendet über die Gmail API, mit Anhang und Blindkopie", async () => {
    await verbinden("google");
    expect(await mail.mailSettingsSummary()).toMatchObject({
      ...{ fromAddress: "max@firma.example", reminderTo: "max@firma.example", hasSecret: false },
      postfach: { provider: "google", address: "max@firma.example", entzogen: false },
    });
    expect(await senden({ bcc: "ich@firma.example" })).toMatchObject({ ok: true });
    const [roh] = falsch.gmail;
    expect(roh).toContain("From: Testfirma <max@firma.example>");
    expect(roh).toContain("Bcc: ich@firma.example");
    expect(roh).toContain("filename=Rechnung.pdf");
    expect(await sql`select transport, ok from mail_log`).toEqual([{ transport: "smtp", ok: true }]);
  });

  it("verbindet Microsoft und sendet über Graph als das angemeldete Postfach", async () => {
    await verbinden("microsoft");
    expect(await senden()).toMatchObject({ ok: true });
    expect(falsch.graph).toMatchObject([{ message: { subject: "Rechnung für März", attachments: [{ name: "Rechnung.pdf" }] } }]);
    expect(await sql`select transport from mail_log`).toEqual([{ transport: "graph" }]);
  });

  it("nimmt bei Microsoft den Anmeldenamen statt der frei wählbaren E-Mail-Angabe und merkt sich das Konto", async () => {
    await verbinden("microsoft");
    expect(await zeile()).toMatchObject({ address: "max@firma.example", account_id: "verzeichnis-1/konto-1" });
    await mail.trennePostfach(actor);
    expect(await sql`select address, account_id from openbuch_mail_accounts`).toEqual([{ address: null, account_id: null }]);
  });

  it("sucht mit dem verbundenen Postfach nicht nach Zustellberichten: Der Zugriff erlaubt nur das Senden", async () => {
    await mail.saveMailSettings(actor, {
      ...{ host: "smtp.example.com", port: 465, secure: true, username: "max", password: "geheim", bounceCheck: true },
      ...{ fromAddress: "max@firma.example", reminderTo: "max@firma.example", remindersEnabled: false, reminderDays: [] },
    });
    expect((await mail.mailSettingsSummary())!.bounceCheck).toBe(true);
    await verbinden("google");
    expect((await mail.mailSettingsSummary())!.bounceCheck).toBe(false);
    expect(await mail.runDueBounceCheck()).toBeNull();
  });

  it("behandelt dieselbe Adresse an einem anderen Konto als Wechsel", async () => {
    const gewarnt: string[] = [];
    const nochmal = async (provider: Weg) => mail.beendePostfach(actor, await anmelden(provider), HEUTE, async (address) => void gewarnt.push(address));
    await nochmal("google");
    expect(gewarnt).toEqual(["max@firma.example"]);
    await nochmal("google");
    expect(gewarnt).toHaveLength(1);
    expect(falsch.widerrufen).toEqual([]);
    falsch.kennung = "konto-2";
    await nochmal("google");
    expect(gewarnt).toHaveLength(2);
    expect(await zeile()).toMatchObject({ account_id: "konto-2" });
    // Der Zugriff des alten Kontos endet auch bei Google
    expect(falsch.widerrufen).toHaveLength(1);
  });

  it("hält Clientschlüssel und Tokens nur verschlüsselt fest, auch im Änderungsprotokoll", async () => {
    await verbinden("google");
    await senden();
    const row = (await zeile())!;
    const geheimnis = konto.geheimnisVon({ ciphertext: row.ciphertext })!;
    expect(geheimnis).toMatchObject({ clientSecret: "schluessel-1", refreshToken: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(geheimnis.anmeldung).toBeUndefined();
    const protokoll = JSON.stringify(await sql`select old_value, new_value from audit_log where table_name = 'openbuch_mail_accounts'`);
    for (const wert of ["schluessel-1", geheimnis.refreshToken!, "ciphertext"]) expect(protokoll).not.toContain(wert);
  });

  it("nimmt jede Rückleitung nur einmal, nur von dem, der angefangen hat, und nur 15 Minuten lang", async () => {
    const fremd = await anmelden("google");
    await expect(mail.beendePostfach("inhaber-2", fremd, HEUTE)).rejects.toThrow("abgelaufen");
    await expect(mail.beendePostfach(actor, { ...fremd, state: "0".repeat(64) }, HEUTE)).rejects.toThrow("abgelaufen");
    await expect(mail.beendePostfach(actor, fremd, spaeter(16))).rejects.toThrow("abgelaufen");
    await mail.beendePostfach(actor, fremd, spaeter(14));
    expect(await zeile()).toMatchObject({ id: "google", address: "max@firma.example" });
    await expect(mail.beendePostfach(actor, fremd, HEUTE)).rejects.toThrow("abgelaufen");
  });

  it.each([
    ["google", { error: "access_denied" }, "abgebrochen"],
    ["google", { rechte: "openid email" }, "Das Senden ist bei Google nicht erlaubt"],
    ["microsoft", { error: "access_denied", beschreibung: "AADSTS90094: Admin consent is required." }, "Ein Administrator muss"],
  ] as const)("sagt an der Karte, woran die Anmeldung scheiterte: %s %o", async (provider, stoerung, text) => {
    Object.assign(falsch.stoerung, stoerung);
    await verbinden(provider);
    expect(await zeile()).toBeUndefined();
    expect((await mail.postfachStand())[provider].letzterFehler).toContain(text);
    // Der nächste Versuch beginnt ohne den alten Fehler und braucht den Schlüssel nicht noch einmal
    falsch.stoerung = {};
    await mail.startePostfach(actor, { provider, clientId: TESTCLIENT.clientId });
    expect((await mail.postfachStand())[provider].letzterFehler).toBeNull();
  });

  it("erkennt einen falschen Clientschlüssel", async () => {
    const { url } = await mail.startePostfach(actor, { provider: "google", clientId: TESTCLIENT.clientId, clientSecret: "falsch" }, HEUTE);
    const params = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!).searchParams;
    await mail.beendePostfach(actor, { state: params.get("state")!, code: params.get("code")!, error: "", beschreibung: "" }, HEUTE);
    expect((await mail.postfachStand()).google.letzterFehler).toContain("Client-ID und Clientschlüssel");
  });

  it("meldet einen entzogenen Zugriff und sendet nach dem neuen Verbinden wieder", async () => {
    await verbinden("google");
    await mail.savePostfachAngaben(actor, { ...ANGABEN, fromAddress: "rechnung@firma.example" });
    expect(await senden()).toMatchObject({ ok: true });
    falsch.stoerung.entzogen = true;
    expect(await senden()).toMatchObject({ ok: false, error: expect.stringContaining("Google hat den Zugriff auf max@firma.example beendet") });
    expect((await mail.mailSettingsSummary())!.postfach).toMatchObject({ entzogen: true });
    const erneuerungen = falsch.erneuerungen;
    expect((await senden()).error).toContain("neu");
    expect(falsch.erneuerungen).toBe(erneuerungen);

    falsch.stoerung = {};
    await verbinden("google");
    expect(await senden()).toMatchObject({ ok: true });
    // Dasselbe Postfach behält seinen Absender
    expect(falsch.gmail.at(-1)).toContain("<rechnung@firma.example>");
  });

  const ANGABEN = {
    ...{ fromAddress: "max@firma.example", fromName: "Max", replyTo: "", reminderTo: "chef@firma.example", remindersEnabled: true },
    ...{ reminderDays: [3, 7], pruefwertMail: false },
  };

  it("holt ein neues Token, wenn das alte abgelaufen ist, und sonst keines", async () => {
    await verbinden("microsoft");
    await konto.zugriffstoken("microsoft", HEUTE);
    await konto.zugriffstoken("microsoft", spaeter(50));
    expect(falsch.erneuerungen).toBe(1);
    await konto.zugriffstoken("microsoft", spaeter(60));
    expect(falsch.erneuerungen).toBe(2);
    // Den getauschten Refresh-Token speichert es einmal am Tag
    const { tokenAm } = konto.geheimnisVon((await zeile()) as { ciphertext: Buffer })!;
    expect(tokenAm).toBe(HEUTE.toISOString());
    await konto.zugriffstoken("microsoft", spaeter(25 * 60));
    expect(konto.geheimnisVon((await zeile()) as { ciphertext: Buffer })!.tokenAm).toBe(spaeter(25 * 60).toISOString());
  });

  it("trennt die Verbindung, widerruft sie bei Google und behält Vorlagen, Signatur und Client", async () => {
    await verbinden("google");
    await mail.saveMailTemplates(actor, { templates: { "rechnung:de": { subject: "Eigener Betreff", body: "" } }, namedTemplates: [] });
    await mail.saveMailSignature(actor, { signature: "Gruß", signatureLogo: false });
    expect(await mail.trennePostfach(actor)).toEqual({ provider: "google", address: "max@firma.example", widerrufen: true });
    expect(falsch.widerrufen).toHaveLength(1);
    expect(await mail.loadMailSettings()).toBeNull();
    await expect(senden()).rejects.toThrow("kein E-Mail-Zugang");
    expect((await mail.postfachStand()).google).toMatchObject({ clientId: TESTCLIENT.clientId, hatSchluessel: true });
    await verbinden("microsoft");
    expect(await mail.loadMailSettings()).toMatchObject({ signature: "Gruß", templates: { "rechnung:de": { subject: "Eigener Betreff" } } });
    expect(await mail.trennePostfach(actor)).toMatchObject({ provider: "microsoft", widerrufen: false });
  });

  it("wechselt zwischen den Anbietern und zu SMTP; der alte Zugriff endet dabei", async () => {
    await verbinden("google");
    await verbinden("microsoft");
    expect(falsch.widerrufen).toHaveLength(1);
    expect(await zeile()).toMatchObject({ id: "microsoft" });
    const smtp = { ...ANGABEN, host: "smtp.example.com", port: 465, secure: true, username: "max" };
    await expect(mail.saveMailSettings(actor, smtp)).rejects.toThrow("Das Passwort fehlt");
    expect(await mail.mailTargetChanged(smtp)).toBe(true);
    await mail.saveMailSettings(actor, { ...smtp, password: "geheim" });
    expect(await zeile()).toBeUndefined();
    const eigener = (await mail.loadMailSettings())!;
    expect(eigener).toMatchObject({ transport: "smtp", host: "smtp.example.com" });
    expect(eigener.postfach).toBeUndefined();
    // Ein Postfach löst wiederum den SMTP-Zugang ab, ohne dessen Passwort zu behalten
    await verbinden("google");
    expect(await sql`select transport, host, ciphertext, reminder_to from mail_settings`).toEqual([
      { transport: "instance", host: null, ciphertext: null, reminder_to: "chef@firma.example" },
    ]);
    await mail.deleteMailSettings(actor);
    expect(await zeile()).toBeUndefined();
  });

  it("nennt Störungen der Anbieter auf Deutsch", async () => {
    await verbinden("google");
    falsch.stoerung.send = { status: 403, body: '{"error":{"status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}]}}' };
    expect((await senden()).error).toContain("Gmail API ist in deinem Google-Projekt nicht eingeschaltet");
    falsch.stoerung.send = { status: 500, body: "" };
    expect(await senden()).toMatchObject({ unresolved: true });
    // Eine ungültige Adresse: Ein zweiter Versuch, etwa bei Benachrichtigungen, bringt nichts
    falsch.stoerung.send = { status: 400, body: '{"error":{"status":"INVALID_ARGUMENT"}}' };
    expect(await senden()).toMatchObject({ ok: false, abgelehnt: true });
    await verbinden("microsoft");
    falsch.stoerung.send = { status: 403, body: '{"error":{"code":"ErrorSendAsDenied"}}' };
    expect((await senden()).error).toContain("Der Absender muss die Adresse des Postfachs sein");
  });
});

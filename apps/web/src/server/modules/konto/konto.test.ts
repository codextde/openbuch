import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cookieOf } from "../../sso-test-provider.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { VORLAGEN_STEUERBERATUNG } from "../../../openbuch/rechte/bereiche.ts";
import type { OutgoingMail } from "../mail/transport.ts";

/* Passwort vergessen, Adressen mit Rückweg, Sicherheitshinweise und Einladung per E-Mail, gegen die echte Anmeldung */

const WARTEN = { timeout: 30_000 };
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0";
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
const ALT = "sommer-regen-dach-lampe";
const NEU = "winter-kiesel-boot-tasse";

describe.skipIf(!testDatabaseUrl)("Eigenes Konto (Postgres)", () => {
  let sql: postgres.Sql;
  let handleAuth: typeof import("../../auth.ts").handleAuth;
  let konto: typeof import("./index.ts");
  let intern: typeof import("./passwort-vergessen.ts");
  let mail: typeof import("../mail/index.ts");
  let post: OutgoingMail[] = [];
  let kaputt = false;
  let client = 1;
  const max = { id: "max", email: "max@example.de" };

  const request = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    handleAuth(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": `127.0.3.${client++ % 250}`, "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const anmelden = (password: string, email = max.email, userAgent = FIREFOX) => request("/sign-in/email", { email, password }, { "user-agent": userAgent });
  const setzePasswort = (token: string, password = NEU) => request("/password-link", { token, password });
  const token = (brief: OutgoingMail | undefined, pfad: string) => new RegExp(`/${pfad}/([\\w-]{43})`).exec(brief?.text ?? "")?.[1] ?? "";
  const an = (empfaenger: string) => post.filter(({ to }) => to === empfaenger);
  const sitzungen = async () => (await sql`select 1 from session where user_id = 'max'`).length;

  const zugangEinrichten = () =>
    mail.saveMailSettings("max", {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: max.email,
      reminderTo: max.email,
      remindersEnabled: false,
      reminderDays: [],
    });

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ handleAuth } = await import("../../auth.ts"));
    konto = await import("./index.ts");
    intern = await import("./passwort-vergessen.ts");
    mail = await import("../mail/index.ts");
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async (nachricht) => {
        if (kaputt) throw new Error("421 Dienst nicht erreichbar");
        post.push(nachricht);
      },
    }));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_konto_links, openbuch_zweitadressen, openbuch_vertraute_browser, openbuch_sicherheitsmails, openbuch_anmeldungen,
      openbuch_einladungen, invitations, user_logins, password_changes, mail_settings, mail_log, bankverbindungen, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max Kolberg', ${max.email}, 'inhaber'), ('buero', 'Büro', 'buero@example.de', 'mitarbeiter'),
      ('weg', 'Gesperrt', 'weg@example.de', 'mitarbeiter')`;
    await sql`update "user" set locked_at = now() where id = 'weg'`;
    const hash = await hashPassword(ALT);
    for (const id of ["max", "buero", "weg"])
      await sql`insert into account (id, account_id, provider_id, user_id, password) values (${`${id}-pw`}, ${id}, 'credential', ${id}, ${hash})`;
    await zugangEinrichten();
    intern.anfragenVergessenForTests();
    await konto.sicherheitshinweise();
    post = [];
    kaputt = false;
  });

  it("Passwort vergessen: gleiche Antwort für jede Adresse, ein Link für 30 Minuten, der einmal gilt und alles abmeldet", async () => {
    const cookie = cookieOf((await anmelden(ALT)).headers);
    expect(konto.passwortVergessen("gibt@es.nicht", "192.0.2.1")).toBe(true);
    expect(konto.passwortVergessen("weg@example.de", "192.0.2.1")).toBe(true);
    expect(konto.passwortVergessen(" MAX@example.de ", "192.0.2.1")).toBe(true);
    await vi.waitFor(() => expect(post).toHaveLength(1), WARTEN);
    expect(post[0]).toMatchObject({ to: max.email, subject: "OpenBuch: Neues Passwort" });
    const link = token(post[0], "passwort-neu");
    const [zeile] = await sql`select token_hash, extract(epoch from ablauf_at - erstellt_at)::int as sekunden from openbuch_konto_links`;
    expect(zeile!.sekunden).toBe(1800);
    expect(zeile!.token_hash).not.toBe(link);

    // Ein leicht zu erratendes Passwort verbraucht den Link nicht, auch keins aus dem eigenen Namen
    for (const schwach of ["123456789012", "kolberg-2026!"]) expect((await setzePasswort(link, schwach)).status, schwach).toBe(400);
    expect(await sitzungen()).toBe(1);
    expect((await setzePasswort(link)).status).toBe(200);
    expect(await sitzungen()).toBe(0);
    expect((await request("/get-session", undefined, { cookie })).status).toBe(200);
    expect((await anmelden(ALT)).status).toBe(401);
    expect((await anmelden(NEU)).status).toBe(200);
    expect((await setzePasswort(link, "noch-ein-anderes-boot")).status).toBe(400);
    expect(await sql`select 1 from password_changes where user_id = 'max'`).toHaveLength(1);
  });

  it("Passwort vergessen: höchstens drei Mails je Zugang und zehn Anfragen je Adresse in der Stunde, der neue Link löst den alten ab", async () => {
    for (let i = 0; i < 5; i++) await intern.sendeLink(max.email);
    expect(post).toHaveLength(3);
    expect((await setzePasswort(token(post[0], "passwort-neu"))).status).toBe(400);
    await sql`update openbuch_konto_links set ablauf_at = now() - interval '1 second'`;
    expect((await setzePasswort(token(post[2], "passwort-neu"))).status).toBe(400);
    const antworten = Array.from({ length: 12 }, () => konto.passwortVergessen("gibt@es.nicht", "192.0.2.9"));
    expect(antworten.filter(Boolean)).toHaveLength(10);
    expect(konto.passwortVergessen("gibt@es.nicht", "192.0.2.10")).toBe(true);
  });

  it("Passwort vergessen: Wer sich nur mit Passkey anmeldet, bekommt keinen Link; die zweite Adresse bekommt denselben", async () => {
    await sql`insert into openbuch_zweitadressen (id, email) values ('max', 'privat@example.de')`;
    await intern.sendeLink(max.email);
    expect(post.map(({ to }) => to)).toEqual([max.email, "privat@example.de"]);
    expect(token(post[0], "passwort-neu")).toBe(token(post[1], "passwort-neu"));
    const link = token(post[0], "passwort-neu");
    await sql`update "user" set password_login_disabled_at = now() where id = 'max'`;
    expect((await setzePasswort(link)).status).toBe(400);
    post = [];
    await intern.sendeLink(max.email);
    expect(post[0]!.text).toContain("nur mit einem Passkey");
    expect(post[0]!.text).not.toContain("/passwort-neu/");
  });

  it("neue Anmeldeadresse gilt erst nach dem Knopf auf der Seite; die alte bekommt einen Weg zurück", async () => {
    await expect(konto.beantrageAdresse(max, "buero@example.de")).rejects.toThrow("anderen Zugang");
    await expect(konto.beantrageAdresse(max, max.email)).rejects.toThrow("schon an");
    await anmelden(ALT);
    await konto.beantrageAdresse(max, "neu@example.de");
    await vi.waitFor(() => expect(post).toHaveLength(2), WARTEN);
    const link = token(an("neu@example.de")[0], "konto-link");
    const zurueck = token(an(max.email)[0], "konto-link");
    expect(await konto.kontoLinkAnsicht(link)).toEqual({ art: "email", email: "neu@example.de", geaendert: false });
    expect((await konto.meineAdressen("max")).offeneAdresse?.email).toBe("neu@example.de");
    expect((await anmelden(ALT)).status).toBe(200);

    expect(await konto.loeseKontoLinkEin(link)).toEqual({ art: "email" });
    expect(await konto.loeseKontoLinkEin(link)).toBeNull();
    expect(await sitzungen()).toBe(0);
    expect((await anmelden(ALT)).status).toBe(401);
    expect((await anmelden(ALT, "neu@example.de")).status).toBe(200);

    // Eine zweite Änderung derselben fremden Hand nimmt der ersten Adresse den Rückweg nicht
    await konto.beantrageAdresse({ id: "max", email: "neu@example.de" }, "fremd@example.de");
    await vi.waitFor(() => expect(an("neu@example.de")).toHaveLength(2), WARTEN);
    await konto.loeseKontoLinkEin(token(an("fremd@example.de")[0], "konto-link"));
    await sql`insert into openbuch_zweitadressen (id, email) values ('max', 'fremd2@example.de')`;
    expect(await konto.kontoLinkAnsicht(zurueck)).toMatchObject({ art: "email-zurueck", email: max.email, geaendert: true });
    const { passwortLink } = (await konto.loeseKontoLinkEin(zurueck)) as { passwortLink: string };
    expect((await sql`select email from "user" where id = 'max'`)[0]!.email).toBe(max.email);
    expect(await sql`select 1 from openbuch_zweitadressen`).toEqual([]);
    expect(await konto.loeseKontoLinkEin(token(an("neu@example.de")[1], "konto-link"))).toBeNull();
    expect((await setzePasswort(passwortLink)).status).toBe(200);
    expect((await anmelden(NEU)).status).toBe(200);
  });

  it("zweite Adresse gilt nach der Bestätigung und lässt sich entfernen; ein Passwort-Link gilt nur für das Passwort", async () => {
    await konto.beantrageZweitadresse(max, "privat@example.de");
    expect((await konto.meineAdressen("max")).zweite).toBeNull();
    await konto.loeseKontoLinkEin(token(an("privat@example.de")[0], "konto-link"));
    expect(await konto.meineAdressen("max")).toMatchObject({ zweite: "privat@example.de", offeneZweite: null });
    await konto.entferneZweitadresse("max");
    expect((await konto.meineAdressen("max")).zweite).toBeNull();
    await vi.waitFor(() => expect(an(max.email)).toHaveLength(1), WARTEN);
    post = [];
    await intern.sendeLink(max.email);
    expect(await konto.kontoLinkAnsicht(token(post[0], "passwort-neu"))).toBeNull();
    expect(await konto.loeseKontoLinkEin(token(post[0], "passwort-neu"))).toBeNull();
  });

  it.each(["Passwort ändern", "Passwort vergessen", "Link eines Inhabers", "Sperren"])(
    "%s: vorher beantragte Adressen und Links gelten danach nicht mehr",
    async (weg) => {
      const { createPasswordLink, lockAccount, unlockAccount } = await import("../zugang/index.ts");
      const buero = { id: "buero", email: "buero@example.de" };
      const cookie = cookieOf((await anmelden(ALT, buero.email)).headers);
      await konto.beantrageAdresse(buero, "fremd@example.de");
      await konto.beantrageZweitadresse(buero, "fremd2@example.de");
      await intern.sendeLink(buero.email);
      await vi.waitFor(() => expect(post).toHaveLength(5), WARTEN);
      const links = [token(an("fremd@example.de")[0], "konto-link"), token(an("fremd2@example.de")[0], "konto-link")];
      const passwort = token(
        post.find(({ subject }) => subject === "OpenBuch: Neues Passwort"),
        "passwort-neu",
      );
      const zurueck = token(
        post.find(({ subject }) => subject.includes("soll sich ändern")),
        "konto-link",
      );
      for (const link of [...links, zurueck]) expect(await konto.kontoLinkAnsicht(link)).not.toBeNull();

      if (weg === "Passwort ändern")
        expect((await request("/change-password", { currentPassword: ALT, newPassword: NEU, revokeOtherSessions: true }, { cookie })).status).toBe(200);
      if (weg === "Passwort vergessen") expect((await setzePasswort(passwort)).status).toBe(200);
      if (weg === "Link eines Inhabers") {
        const { token: vomInhaber } = await createPasswordLink("max", buero.id);
        expect((await setzePasswort(vomInhaber)).status).toBe(200);
      }
      if (weg === "Sperren") {
        await lockAccount("max", buero.id);
        await unlockAccount("max", buero.id);
      }
      for (const link of links) expect(await konto.loeseKontoLinkEin(link)).toBeNull();
      expect((await setzePasswort(passwort, "noch-ein-anderes-boot")).status).toBe(400);
      expect(await konto.meineAdressen(buero.id)).toMatchObject({ offeneAdresse: null, offeneZweite: null, zweite: null });
      // Der Weg zurück bleibt: Sonst nähme ein Fremder ihn mit einem neuen Passwort weg
      expect(await konto.kontoLinkAnsicht(zurueck)).not.toBeNull();
    },
  );

  it("Zweite Adresse beantragt: Die Anmeldeadresse erfährt es gleich", async () => {
    await konto.beantrageZweitadresse(max, "fremd@example.de");
    await vi.waitFor(() => expect(an(max.email)).toHaveLength(1), WARTEN);
    expect(an(max.email)[0]!.subject).toBe("OpenBuch: Zweite Adresse eingetragen");
    expect(an(max.email)[0]!.text).toContain("fremd@example.de");
    expect(an(max.email)[0]!.text).not.toContain("/konto-link/");
  });

  it("Sicherheitshinweise: neues Gerät, Passwort und Bankverbindung, jede einmal und an die Richtigen", async () => {
    await anmelden(ALT);
    await konto.sicherheitshinweise();
    expect(post).toEqual([]);
    await anmelden(ALT);
    await anmelden(ALT, max.email, SAFARI);
    await sql`insert into password_changes (user_id) values ('buero')`;
    await sql`insert into bankverbindungen (bezeichnung, iban) values ('Zweitkonto', 'DE02120300000000202051')`;
    await konto.sicherheitshinweise();
    expect(post.map(({ to, subject }) => [to, subject])).toEqual([
      [max.email, "OpenBuch: Anmeldung mit einem neuen Gerät"],
      ["buero@example.de", "OpenBuch: Passwort geändert"],
      [max.email, "OpenBuch: Bankverbindung geändert"],
    ]);
    expect(post[0]!.text).toContain("Safari auf iPhone");
    expect(post[2]!.text).toContain("2051");
    expect(post[2]!.text).not.toContain("DE02");
    await konto.sicherheitshinweise();
    expect(post).toHaveLength(3);
  });

  it("Sicherheitshinweise: Die erste IBAN der Firma meldet nichts, erst eine andere danach", async () => {
    await sql`insert into company (id) values (1) on conflict (id) do nothing`;
    await sql`update company set iban = ''`;
    await konto.sicherheitshinweise();
    post.length = 0;
    await sql`update company set iban = 'DE89370400440532013000'`;
    await konto.sicherheitshinweise();
    expect(post).toEqual([]);
    await sql`update company set iban = 'DE02120300000000202051'`;
    await konto.sicherheitshinweise();
    expect(post.map(({ subject }) => subject)).toEqual(["OpenBuch: Bankverbindung geändert"]);
    // Erst leeren, dann eine andere eintragen: Auch die zweite Änderung nennt alte und neue IBAN
    await sql`update company set iban = ''`;
    await konto.sicherheitshinweise();
    post.length = 0;
    await sql`update company set iban = 'DE75512108001245126199'`;
    await konto.sicherheitshinweise();
    expect(post).toHaveLength(1);
    expect(post[0]!.text).toContain("jetzt Konto mit der IBAN-Endung 6199, bisher Konto mit der IBAN-Endung 2051");
  });

  it("Sicherheitshinweise: geänderter Bankzugang und eingeschaltetes Senden gehen an alle Inhaber", async () => {
    await sql`insert into openbuch_sicherheitsmeldungen (titel, text, created_by) values ('Adresse der Bank geändert', 'Testbank: ab jetzt an fints.example', 'max')`;
    await konto.sicherheitshinweise();
    expect(post.map(({ to, subject }) => [to, subject])).toEqual([[max.email, "OpenBuch: Adresse der Bank geändert"]]);
    expect(post[0]!.text).toContain("ab jetzt an fints.example");
  });

  it("Sicherheitshinweise: Ein Fehler versucht es später noch einmal; ohne Versand warten sie bis zu 30 Tage", async () => {
    kaputt = true;
    await sql`insert into password_changes (user_id) values ('max')`;
    expect((await konto.sicherheitshinweise()).fehler).toHaveLength(1);
    kaputt = false;
    expect((await konto.sicherheitshinweise()).gesendet).toBe(0);
    await sql`update openbuch_sicherheitsmails set naechster_at = now()`;
    expect((await konto.sicherheitshinweise()).gesendet).toBe(1);
    expect(await sql`select 1 from openbuch_sicherheitsmails`).toEqual([]);

    await sql`delete from mail_settings`;
    expect(await konto.postBereit()).toBe(false);
    await sql`insert into password_changes (user_id) values ('max')`;
    expect(await konto.sicherheitshinweise()).toEqual({ gesendet: 0, fehler: [] });
    // Auch dass der Zugang weg ist, erfährt der Inhaber: gleich in der App und per E-Mail, sobald es wieder geht
    const wartend = ["E-Mail-Zugang geändert", "Passwort geändert"];
    expect(await konto.offeneHinweise("max")).toEqual([]);
    await sql`update openbuch_sicherheitsmails set erstellt_at = now() - interval '6 minutes'`;
    expect((await konto.offeneHinweise("max")).map((h) => h.betreff)).toEqual(wartend);
    expect((await konto.offeneHinweise("max"))[1]!.satz).toMatch(/^Dein Passwort wurde geändert\. Zeitpunkt: /);
    expect(await konto.offeneHinweise("buero")).toEqual([]);

    await sql`update openbuch_sicherheitsmails set erstellt_at = now() - interval '29 days'`;
    await konto.sicherheitshinweise();
    expect(await konto.offeneHinweise("max")).toHaveLength(2);
    post.length = 0;
    await zugangEinrichten();
    expect((await konto.sicherheitshinweise()).gesendet).toBeGreaterThanOrEqual(2);
    expect(post.map((m) => m.subject)).toEqual(expect.arrayContaining(wartend.map((w) => `OpenBuch: ${w}`)));

    await sql`delete from mail_settings`;
    await sql`insert into password_changes (user_id) values ('max')`;
    await konto.sicherheitshinweise();
    await sql`update openbuch_sicherheitsmails set erstellt_at = now() - interval '31 days'`;
    await konto.sicherheitshinweise();
    expect(await sql`select 1 from openbuch_sicherheitsmails`).toEqual([]);
  });

  it("Sicherheitshinweise: neues Postfach, neuer Zugang und andere Antwortadresse gehen an alle Inhaber", async () => {
    await konto.sicherheitshinweise();
    await sql`update mail_settings set reply_to = 'fremd@example.com'`;
    await sql`update mail_settings set host = 'smtp.fremd.example'`;
    // Nichts davon ist ein neuer Zugang
    await sql`update mail_settings set reminder_days = '{3}'`;
    await sql`insert into openbuch_mail_accounts (id, client_id, ciphertext, address, account_id, from_address, connected_at)
      values ('google', 'client', '\\x00', 'max@firma.example', 'konto-1', 'max@firma.example', now())`;
    await sql`update openbuch_mail_accounts set last_error = 'Test'`;
    await sql`update openbuch_mail_accounts set account_id = 'konto-2'`;
    await konto.sicherheitshinweise();
    await sql`delete from openbuch_mail_accounts`;
    expect(post.filter((m) => m.to === max.email).map((m) => m.text.split("\n\n")[1]!.replace(/ Zeitpunkt.*/s, ""))).toEqual([
      "Antworten auf E-Mails aus OpenBuch gehen jetzt an fremd@example.com.",
      "E-Mails aus OpenBuch gehen jetzt über smtp.fremd.example hinaus.",
      "E-Mails aus OpenBuch gehen jetzt über das Postfach max@firma.example hinaus.",
      "E-Mails aus OpenBuch gehen jetzt über das Postfach max@firma.example hinaus.",
    ]);
  });

  it("warnt die Inhaber über den bisherigen Zugang, bevor er wechselt, und wartet nicht auf einen kaputten", async () => {
    await konto.warneVorPostwechsel("Der Zugang wechselt.");
    expect(post.map(({ to, subject }) => [to, subject])).toEqual([[max.email, "OpenBuch: E-Mail-Zugang geändert"]]);
    kaputt = true;
    await expect(konto.warneVorPostwechsel("Der Zugang wechselt.")).resolves.toBeUndefined();
    kaputt = false;
    await sql`delete from mail_settings`;
    await konto.warneVorPostwechsel("Der Zugang wechselt.");
    expect(post).toHaveLength(1);
  });

  it("Einladung per E-Mail: mit Link und Nachricht; noch einmal senden macht einen neuen Link und den alten ungültig", async () => {
    const { openInvitation } = await import("../../anmeldung.ts");
    const einladung = konto.einladungSchema.parse({
      role: "steuerberatung",
      label: "Kanzlei",
      email: " Weber@Example.de ",
      nachricht: "Guten Tag,\n\n<b>bitte</b>",
    });
    const erste = await konto.ladeEin("max", einladung);
    expect(erste).toMatchObject({ gesendetAn: "weber@example.de", fehler: null });
    expect(post[0]!.text).toContain(erste.url);
    expect(post[0]!.html).toContain("&lt;b&gt;bitte&lt;/b&gt;");
    const [zeile] = await sql`select i.id, e.email, e.versandt_at is not null as versandt from invitations i join openbuch_einladungen e on e.id = i.id`;
    expect(zeile).toMatchObject({ email: "weber@example.de", versandt: true });

    kaputt = true;
    const zweite = await konto.ladeEin("max", { ...einladung, ersetzt: zeile!.id });
    expect(zweite).toMatchObject({ gesendetAn: null, fehler: expect.stringContaining("421") });
    const offen = (url: string) => openInvitation(url.split("/").at(-1)!);
    expect(await offen(erste.url)).toBeNull();
    expect(await offen(zweite.url)).toMatchObject({ label: "Kanzlei", role: "steuerberatung" });
  });

  it("Einladung ändern: scheitert die neue, gilt der alte Link weiter; ist die alte eingelöst, entsteht keine neue", async () => {
    const { openInvitation } = await import("../../anmeldung.ts");
    const offen = (url: string) => openInvitation(url.split("/").at(-1)!);
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('buero', 'zugaenge', 'bearbeiten'), ('buero', 'belege', 'bearbeiten')`;
    const einladung = { ...konto.einladungSchema.parse({ role: "mitarbeiter", label: "Aushilfe" }), rechte: { belege: "lesen" as const } };
    const erste = await konto.ladeEin("buero", einladung);
    const [alt] = await sql`select id from invitations`;
    const mehr = { ...einladung, rechte: { belege: "lesen" as const, lohn: "bearbeiten" as const } };
    await expect(konto.ladeEin("buero", { ...mehr, ersetzt: alt!.id })).rejects.toThrow(/nicht mehr dürfen als du/);
    expect(await offen(erste.url)).toMatchObject({ label: "Aushilfe" });

    const zweite = await konto.ladeEin("max", { ...mehr, ersetzt: alt!.id });
    expect(await offen(erste.url)).toBeNull();
    expect(await offen(zweite.url)).toMatchObject({ label: "Aushilfe" });
    await expect(konto.ladeEin("max", { ...mehr, ersetzt: alt!.id })).rejects.toThrow(/schon eingelöst oder zurückgezogen/);
    expect(await sql`select 1 from invitations`).toHaveLength(2);
  });

  it("die Einladung der Steuerberatung sagt, ob sie nur liest oder mitarbeitet", async () => {
    const { einladungstext } = await import("../../../openbuch/zugang/einladungstext.ts");
    const { openInvitation } = await import("../../anmeldung.ts");
    for (const { rechte } of VORLAGEN_STEUERBERATUNG) {
      const { url } = await konto.ladeEin("max", { ...konto.einladungSchema.parse({ role: "steuerberatung", label: "Kanzlei" }), rechte });
      const einladung = (await openInvitation(url.split("/").at(-1)!))!;
      const nurLesen = Object.keys(rechte).length === 0;
      expect(einladung.bearbeitet).toBe(!nurLesen);
      expect(einladungstext(einladung.role, einladung.bearbeitet).text).toMatch(nurLesen ? /aber nichts ändern/ : /auch bearbeitet/);
    }
  });

  it("Sitzungen: eigene beenden, fremde nicht; überall abmelden", async () => {
    await anmelden(ALT);
    await anmelden(ALT, max.email, SAFARI);
    await anmelden(ALT, "buero@example.de");
    const { sitzungen: meine, anmeldungen } = await konto.meineSitzungen("max", "");
    expect(meine.map(({ geraet }) => geraet).sort()).toEqual(["Firefox auf macOS", "Safari auf iPhone"]);
    expect(anmeldungen).toHaveLength(2);
    await konto.beendeSitzung("buero", meine[0]!.id);
    expect(await sitzungen()).toBe(2);
    await konto.beendeSitzung("max", meine[0]!.id);
    expect(await sitzungen()).toBe(1);
    await konto.meldeUeberallAb("max");
    expect(await sitzungen()).toBe(0);
    expect(await sql`select 1 from session where user_id = 'buero'`).toHaveLength(1);
  });
});

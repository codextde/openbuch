import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Fristen, wenn die Steuerberatung meldet (Postgres)", () => {
  let fristen: typeof import("./fristen.ts");
  let mail: typeof import("../mail/mail.ts");
  let erinnerung: typeof import("./fristen-mail.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-05";
  const texte: string[] = [];

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    fristen = await import("./fristen.ts");
    mail = await import("../mail/mail.ts");
    erinnerung = await import("./fristen-mail.ts");
    stammdaten = await import("../stammdaten/index.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: { subject: string; text: string }) => {
          texte.push(message.text);
          return transport.sendMail(message);
        },
      } as unknown as ReturnType<typeof nodemailer.createTransport>;
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    texte.length = 0;
    await leeren(sql)`truncate journal_lines, journal_entries, vat_return_submissions, vat_returns, mail_log, mail_settings, einrichtung, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, steuernummer, bundesland)
      values (1, 'Testfirma', 'Musterstraße 1', '77815', 'Bühl', '35/123/45678', 'BW')`;
    await sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2026-07-15', 'Test', 'invoice', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '1400', 100, 0), (${e!.id}, '8400', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });
  });

  const ustva = async () => (await fristen.listFristen(heute)).filter((f) => f.art === "ustva");

  it("nennt die Termine nur noch als Auskunft und nichts als überfällig", async () => {
    expect((await ustva()).filter((f) => f.datum < heute).map((f) => f.status)).toEqual(["offen", "offen"]);
    await stammdaten.saveBereiche(actor, ["elsterhinweise"]);
    const termine = await ustva();
    // Juli (fällig am 10.8.) und August (10.9.) liegen in den letzten 60 Tagen
    expect(termine.slice(0, 3).map((f) => f.datum)).toEqual(["2026-08-10", "2026-09-10", "2026-10-12"]);
    expect(termine.every((f) => f.status === "hinweis" && f.steuerberatung)).toBe(true);
    expect(termine[2]!.detail).toBe("Gibt deine Steuerberatung ab; bis dahin ist auch die Zahllast fällig");
  });

  it("lässt die Lohnsteuer und andere eigene Termine, wie sie sind", async () => {
    const vorher = (await fristen.listFristen(heute)).filter((f) => !["ustva", "zm", "erklaerung"].includes(f.art));
    await stammdaten.saveBereiche(actor, ["elsterhinweise"]);
    expect((await fristen.listFristen(heute)).filter((f) => !["ustva", "zm", "erklaerung"].includes(f.art))).toEqual(vorher);
  });

  it("schickt dafür keine Erinnerung und setzt im Kalender keinen Alarm", async () => {
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "openbuch@example.com",
      reminderTo: "max@example.com",
      remindersEnabled: true,
      reminderDays: [7, 1],
    });
    await stammdaten.saveBereiche(actor, ["elsterhinweise"]);
    await erinnerung.runDueFristenMails(heute, new Date("2026-10-05T06:00:00Z"));
    expect(texte.join("\n")).not.toContain("Voranmeldung");
    const ics = fristen.fristenToIcs(await ustva(), "https://openbuch.example");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).not.toContain("BEGIN:VALARM");

    // Wieder selbst melden: Beides kommt zurück
    await stammdaten.saveBereiche(actor, []);
    await erinnerung.runDueFristenMails(heute, new Date("2026-10-05T06:00:00Z"));
    expect(texte.join("\n")).toContain("Umsatzsteuer-Voranmeldung August 2026");
    expect(fristen.fristenToIcs(await ustva(), "https://openbuch.example")).toContain("BEGIN:VALARM");
  });
});

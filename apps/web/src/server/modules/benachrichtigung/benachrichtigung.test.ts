import { berlinInstant } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { type OutgoingMail, setMailTransportForTests } from "../mail/transport.ts";

/* Benachrichtigungen je Person: Wahl der Wege, gesammelte E-Mail, Ruhezeit (Postgres). Alle Daten sind erfunden */

const LENA = "nutzer-lena";
const OLE = "nutzer-ole";
const lena = betrachter({ id: LENA, role: "inhaber" });

describe.skipIf(!testDatabaseUrl)("Benachrichtigungen (Postgres)", () => {
  let sql: postgres.Sql;
  let b: typeof import("./index.ts");
  let db: typeof import("../../db/index.ts").db;
  let mail: typeof import("../mail/index.ts");
  // let: beforeEach legt sie je Test neu an
  let sent: OutgoingMail[];

  const melde = (schluessel: string, an = [LENA], art: "aufgabe" | "portal" = "aufgabe") =>
    b.benachrichtige(db, an, { art, schluessel, titel: `Neues ${schluessel}`, text: "Text", pfad: "/aufgaben?aufgabe=1" });
  const wahl = async (werte: Partial<Awaited<ReturnType<typeof b.wahlFuerFormular>>>, person = LENA) =>
    b.speichereWahl(person, { ...(await b.wahlFuerFormular(person)), ...werte });
  const um = (hour: number, date = "2026-12-29") => berlinInstant(date, hour)!;
  /** Als läge die letzte E-Mail länger zurück als der Abstand zwischen zweien */
  const warten = () => sql`update openbuch_benachrichtigung_wahl set mail_zuletzt_at = mail_zuletzt_at - interval '20 minutes'`;

  beforeAll(async () => {
    sql = await setupTestDb();
    b = await import("./index.ts");
    ({ db } = await import("../../db/index.ts"));
    mail = await import("../mail/index.ts");
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    vi.unstubAllEnvs();
    await leeren(sql)`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, mail_log, mail_settings, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber'), (${OLE}, 'Ole Muster', 'ole@example.invalid', 'steuerberatung')`;
    await mail.saveMailSettings(LENA, {
      transport: "smtp",
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "x",
      password: "geheim",
      fromAddress: "rechnung@example.com",
      fromName: "",
      replyTo: "",
      reminderTo: "chef@example.com",
      remindersEnabled: true,
      reminderDays: [7, 1],
      pruefwertMail: true,
    });
    sent = [];
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
  });

  it("nennt als Empfänger nur Inhaber, die sich anmelden können", async () => {
    expect((await b.personen()).map((p) => p.id)).toEqual([LENA]);
  });

  it("meldet dasselbe Ereignis je Person einmal und nur auf den gewählten Wegen", async () => {
    await melde("a");
    await melde("a");
    await melde("b", [LENA], "portal");
    expect((await b.ladeBenachrichtigungen(lena)).map((n) => n.titel).sort()).toEqual(["Neues a", "Neues b"]);
    expect(await sql`select count(*)::int as n from openbuch_benachrichtigungen where mail_offen`).toEqual([{ n: 1 }]);
    await wahl({ wege: { portal: { app: false, mail: false, push: false } } });
    await melde("c", [LENA], "portal");
    expect(await b.ungelesen(lena)).toBe(2);
    await b.setzeGelesen(OLE, null);
    expect(await b.ungelesen(lena)).toBe(2);
    await b.setzeGelesen(LENA, null);
    expect(await b.ungelesen(lena)).toBe(0);
  });

  it("sammelt E-Mails: höchstens eine in einer Viertelstunde, dann alles zusammen", async () => {
    await melde("a");
    expect(await b.versendeMails(um(12))).toEqual({ mails: 1, fehler: [] });
    expect(sent[0]).toMatchObject({ to: "lena@example.invalid", subject: "Neues a" });
    expect(sent[0]!.text).toContain("/aufgaben?aufgabe=1");
    await melde("b");
    await melde("c");
    expect(await b.versendeMails(um(12))).toEqual({ mails: 0, fehler: [] });
    await warten();
    await b.versendeMails(um(12));
    expect(sent.map((m) => m.subject)).toEqual(["Neues a", "OpenBuch: 2 Neuigkeiten"]);
    await warten();
    expect(await b.versendeMails(um(12))).toEqual({ mails: 0, fehler: [] });
  });

  it("wartet in der Ruhezeit und bei „einmal am Tag“ auf die Stunde", async () => {
    await wahl({ ruheVon: 20, ruheBis: 7 });
    await melde("a");
    await b.versendeMails(um(23));
    expect(sent).toEqual([]);
    await b.versendeMails(um(7));
    expect(sent).toHaveLength(1);
    await wahl({ mailTakt: "taeglich", mailStunde: 9 });
    await sql`update openbuch_benachrichtigung_wahl set mail_zuletzt_at = ${um(9, "2026-12-28").toISOString()}`;
    await melde("b");
    await b.versendeMails(um(8));
    expect(sent).toHaveLength(1);
    await b.versendeMails(um(9));
    expect(sent).toHaveLength(2);
    await expect(wahl({ ruheVon: 5, ruheBis: null })).rejects.toThrow("Anfang und Ende");
  });

  it("schickt, was sich erledigt hat, nicht mehr hinaus und versucht einen gescheiterten Versand später noch einmal", async () => {
    await melde("aufgabe:1");
    await b.erledigeMeldungen(db, ["aufgabe:1"]);
    await b.versendeMails(um(12));
    expect(sent).toEqual([]);
    setMailTransportForTests(() => ({ sendMail: () => Promise.reject(new Error("kein Netz")) }));
    await melde("aufgabe:2");
    expect((await b.versendeMails(um(12))).fehler).toHaveLength(1);
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
    await warten();
    await b.versendeMails(um(12));
    expect(sent.map((m) => m.subject)).toEqual(["Neues aufgabe:2"]);
  });

  it("verschickt ohne E-Mail-Zugang nichts und holt es auch später nicht nach", async () => {
    await melde("a");
    await sql`delete from mail_settings`;
    expect(await b.versendeMails(um(12))).toEqual({ mails: 0, fehler: [] });
    expect(await sql`select count(*)::int as n from openbuch_benachrichtigungen where mail_offen`).toEqual([{ n: 0 }]);
  });

  it("löscht, was älter als 90 Tage ist", async () => {
    await melde("alt");
    await melde("neu");
    await sql`update openbuch_benachrichtigungen set erstellt_at = now() - interval '91 days' where schluessel = 'alt'`;
    await b.raeumeAuf();
    expect((await b.ladeBenachrichtigungen(lena)).map((n) => n.titel)).toEqual(["Neues neu"]);
  });
});

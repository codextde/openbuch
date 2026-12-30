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
    await b.versendeMails(um(13));
    expect(sent.map((m) => m.subject)).toEqual(["Neues aufgabe:2"]);
  });

  it("schickt die tägliche E-Mail am Ende der Ruhezeit, wenn ihre Stunde darin liegt", async () => {
    await wahl({ mailTakt: "taeglich", mailStunde: 22, ruheVon: 21, ruheBis: 7 });
    await melde("a");
    for (const [stunde, tag] of [
      [22, "2026-12-29"],
      [23, "2026-12-29"],
      [6, "2026-12-30"],
    ] as const)
      await b.versendeMails(um(stunde, tag));
    expect(sent).toEqual([]);
    await b.versendeMails(um(7, "2026-12-30"));
    expect(sent.map((m) => m.subject)).toEqual(["Neues a"]);
  });

  it("wartet nach jedem Fehler länger und bringt die tägliche E-Mail noch am selben Tag", async () => {
    await wahl({ mailTakt: "taeglich", mailStunde: 8 });
    // let: zählt die Versuche
    let versuche = 0;
    setMailTransportForTests(() => ({
      sendMail: () => {
        versuche += 1;
        return Promise.reject(new Error("kein Netz"));
      },
    }));
    await melde("a");
    // Ein Tag im Takt des Laufs, alle fünf Minuten
    for (const minute of Array(12 * 12).keys()) {
      await sql`update openbuch_benachrichtigung_wahl set mail_zuletzt_at = now() - interval '1 hour'`;
      await b.versendeMails(new Date(um(9).getTime() + minute * 5 * 60_000));
    }
    expect(versuche).toBe(6);
    expect(await b.mailStoerung(LENA, "lena@example.invalid")).toBe("wartet");
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
    await b.versendeMails(um(23));
    await sql`update openbuch_benachrichtigung_wahl set mail_zuletzt_at = now() - interval '1 hour', mail_naechster_at = null`;
    await b.versendeMails(um(23));
    expect(sent).toHaveLength(1);
    expect(await b.mailStoerung(LENA, "lena@example.invalid")).toBeNull();
  });

  it("schreibt nicht weiter an eine Adresse, die der Mailserver ablehnt, sagt es der Person und zeigt alles unter der Glocke", async () => {
    // let: zählt die Versuche
    let versuche = 0;
    const abgelehnt = Object.assign(new Error("550 5.1.1 unbekannt"), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 });
    setMailTransportForTests(() => ({
      sendMail: () => {
        versuche += 1;
        return Promise.reject(abgelehnt);
      },
    }));
    await wahl({ wege: { aufgabe: { app: false, mail: true, push: false } } });
    await melde("a");
    expect((await b.versendeMails(um(12))).fehler[0]).toContain("abgelehnt");
    await melde("b");
    for (const stunde of [13, 15, 20]) {
      await warten();
      expect(await b.versendeMails(um(stunde))).toEqual({ mails: 0, fehler: [] });
    }
    expect(versuche).toBe(1);
    expect(await b.mailStoerung(LENA, "lena@example.invalid")).toBe("abgelehnt");
    expect((await b.ladeBenachrichtigungen(lena)).map((n) => n.titel).sort()).toEqual(["Neues a", "Neues b"]);
    // Mit einer anderen Adresse geht es von selbst weiter
    setMailTransportForTests(() => ({ sendMail: async (message) => void sent.push(message) }));
    await sql`update "user" set email = 'lena.neu@example.invalid' where id = ${LENA}`;
    expect(await b.mailStoerung(LENA, "lena.neu@example.invalid")).toBeNull();
    await melde("c");
    await warten();
    await b.versendeMails(um(21));
    expect(sent.map(({ to, subject }) => [to, subject])).toEqual([["lena.neu@example.invalid", "Neues c"]]);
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

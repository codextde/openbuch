import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OutgoingMail } from "../mail/transport.ts";
import { env } from "../../env.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Rückfragen zwischen Firma und Steuerberatung, die E-Mails dazu und die Empfehlung der Kanzlei */

const WARTEN = { timeout: 20_000 };

describe.skipIf(!testDatabaseUrl)("Austausch mit der Steuerberatung (Postgres)", () => {
  let sql: postgres.Sql;
  let austausch: typeof import("./index.ts");
  let mail: typeof import("../mail/index.ts");
  let gesendet: OutgoingMail[] = [];
  const max = { id: "max", name: "Max", seite: "firma" as const };
  const kanzlei = { id: "kanzlei", name: "Kanzlei Weber", seite: "kanzlei" as const };

  const beleg = async () => {
    const [zeile] = await sql<{ id: string }[]>`insert into documents (supplier_name, invoice_number, filename, mime_type, size, sha256, document_date)
      values ('Bürobedarf Nord', 'BN-17', 'beleg.pdf', 'application/pdf', 1, ${crypto.randomUUID()}, '2026-11-03') returning id`;
    return zeile!.id;
  };
  const mails = (id: string) => sql`select an, ausstehend from openbuch_austausch_mails where id = ${id}`.then(([zeile]) => zeile);
  const zugang = () =>
    mail.saveMailSettings("max", {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "max@example.de",
      reminderTo: "max@example.de",
      remindersEnabled: false,
      reminderDays: [],
    });

  beforeAll(async () => {
    sql = await setupTestDb();
    austausch = await import("./index.ts");
    mail = await import("../mail/index.ts");
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async (message) => {
        if (message.to === "kaputt@example.de") throw new Error("550 Postfach gibt es nicht");
        gesendet.push(message);
      },
    }));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_rueckfrage_nachrichten, openbuch_rueckfragen, openbuch_kanzlei, openbuch_austausch_mails, documents, mail_settings, mail_log, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max', 'max@example.de', 'inhaber'), ('kanzlei', 'Kanzlei Weber', 'weber@example.de', 'steuerberatung'),
      ('tom', 'Tom', 'tom@example.de', 'mitarbeiter')`;
    gesendet = [];
  });

  it("eine Frage zum Beleg wartet auf die andere Seite, bis sie erledigt ist; eine neue Nachricht öffnet sie wieder", async () => {
    const id = await beleg();
    const frage = await austausch.stelleRueckfrage(kanzlei, { bezug: { art: "beleg", id }, text: "War das für das Büro?" });
    expect(await austausch.rueckfragenStand("firma")).toEqual({ fuerMich: 1, offen: 1 });
    expect(await austausch.rueckfragenStand("kanzlei")).toEqual({ fuerMich: 0, offen: 1 });
    await austausch.antworte(max, { id: frage, text: "Ja, Druckerpapier." });
    expect(await austausch.rueckfragenStand("kanzlei")).toEqual({ fuerMich: 1, offen: 1 });
    expect(await austausch.rueckfragenZu({ art: "beleg", id })).toMatchObject([
      {
        seite: "kanzlei",
        bezug: { art: "beleg", id },
        bezugText: "Bürobedarf Nord · BN-17",
        wartetAuf: "kanzlei",
        nachrichten: [{ name: "Kanzlei Weber" }, { name: "Max" }],
      },
    ]);
    await austausch.setzeErledigt(kanzlei, frage, true);
    await austausch.setzeErledigt(kanzlei, frage, true);
    expect(await austausch.rueckfragenStand("kanzlei")).toEqual({ fuerMich: 0, offen: 0 });
    expect((await austausch.ladeRueckfragen())[0]).toMatchObject({ wartetAuf: null });
    await austausch.antworte(max, { id: frage, text: "Noch etwas." });
    expect((await austausch.ladeRueckfragen())[0]).toMatchObject({ erledigtAt: null, wartetAuf: "kanzlei" });
    const aktionen = await sql`select actor, action from audit_log where table_name = 'openbuch_rueckfragen' order by seq`;
    expect(aktionen.map(({ actor, action }) => `${actor} ${action}`)).toEqual(["kanzlei INSERT", "kanzlei UPDATE", "max UPDATE"]);
  });

  it("eine Nachricht lässt sich nicht ändern oder löschen und bleibt mit Namen stehen, wenn der Zugang entfernt ist", async () => {
    await austausch.stelleRueckfrage(kanzlei, { bezug: null, text: "Wofür ist der Betrag?" });
    await expect(sql`update openbuch_rueckfrage_nachrichten set text = 'Anders'`).rejects.toThrow(/darf nur ergänzt werden/);
    await expect(sql`delete from openbuch_rueckfrage_nachrichten`).rejects.toThrow(/darf nur ergänzt werden/);
    await (await import("../zugang/index.ts")).removeAccount("max", "kanzlei");
    expect(await sql`select von, name, text from openbuch_rueckfrage_nachrichten`).toEqual([
      { von: "kanzlei", name: "Kanzlei Weber", text: "Wofür ist der Betrag?" },
    ]);
  });

  it("eine Frage zu einem fehlenden Vorgang oder einem Rechnungsentwurf entsteht nicht", async () => {
    const [entwurf] = await sql`insert into invoices (status, issue_date, buyer, seller, format, payment_term_days, due_date)
      values ('draft', '2026-11-01', '{"name": "Kunde"}', '{}', 'zugferd', 14, '2026-11-15') returning id`;
    for (const bezug of [
      { art: "beleg" as const, id: crypto.randomUUID() },
      { art: "umsatz" as const, id: crypto.randomUUID() },
      { art: "rechnung" as const, id: entwurf!.id as string },
    ])
      await expect(austausch.stelleRueckfrage(kanzlei, { bezug, text: "?" })).rejects.toThrow("gibt es nicht mehr");
    expect(await austausch.ladeRueckfragen()).toEqual([]);
  });

  it("schickt der anderen Seite höchstens eine E-Mail in der Stunde und holt nach, was dazukam", async () => {
    await zugang();
    await austausch.stelleRueckfrage(max, { bezug: null, text: "Wann brauchst du den November?" });
    await vi.waitFor(() => expect(gesendet.map(({ to }) => to)).toEqual(["weber@example.de"]), WARTEN);
    // Die Nachricht verrät nichts über den Inhalt, sie nennt nur die Adresse
    expect(gesendet[0]?.text).not.toContain("November");
    await austausch.stelleRueckfrage(max, { bezug: null, text: "Und den Dezember?" });
    await vi.waitFor(async () => expect(await mails("kanzlei")).toEqual({ an: true, ausstehend: true }), WARTEN);
    expect(await austausch.versendeAusstehende()).toEqual({ gesendet: 0, fehler: [] });
    await sql`update openbuch_austausch_mails set zuletzt_at = now() - interval '61 minutes'`;
    expect(await austausch.versendeAusstehende()).toEqual({ gesendet: 1, fehler: [] });
    expect(gesendet).toHaveLength(2);
    expect(await austausch.versendeAusstehende()).toEqual({ gesendet: 0, fehler: [] });
  });

  it("Mitarbeiter bekommen nur mit dem Recht eine E-Mail, und niemand, der sie abgeschaltet hat", async () => {
    await zugang();
    await austausch.stelleRueckfrage(kanzlei, { bezug: null, text: "Fehlt der Mietvertrag?" });
    await vi.waitFor(() => expect(gesendet.map(({ to }) => to)).toEqual(["max@example.de"]), WARTEN);
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('tom', 'austausch', 'lesen')`;
    await austausch.setzeMails("max", false);
    await sql`update openbuch_austausch_mails set zuletzt_at = null`;
    await austausch.stelleRueckfrage(kanzlei, { bezug: null, text: "Noch eine Frage" });
    await vi.waitFor(() => expect(gesendet.map(({ to }) => to)).toEqual(["max@example.de", "tom@example.de"]), WARTEN);
    expect([await austausch.mailsAn("max"), await austausch.mailsAn("tom")]).toEqual([false, true]);
  });

  it("wer das Recht verliert, bevor die Stunde um ist, bekommt keine vorgemerkte E-Mail mehr", async () => {
    await zugang();
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('tom', 'austausch', 'lesen')`;
    await sql`insert into openbuch_austausch_mails (id, ausstehend) values ('tom', true), ('kanzlei', true)`;
    await sql`delete from openbuch_rechte where user_id = 'tom'`;
    expect(await austausch.versendeAusstehende()).toEqual({ gesendet: 1, fehler: [] });
    expect(gesendet.map(({ to }) => to)).toEqual(["weber@example.de"]);
    expect(await mails("tom")).toEqual({ an: true, ausstehend: false });
  });

  it("den Schalter für E-Mails gibt es nur mit Postausgang und nicht im SSO-Modus", async () => {
    expect(await austausch.mailsMoeglich()).toBe(false);
    await zugang();
    expect(await austausch.mailsMoeglich()).toBe(true);
    const werte = env();
    werte.OIDC_ONLY = true;
    try {
      expect(await austausch.mailsMoeglich()).toBe(false);
    } finally {
      werte.OIDC_ONLY = false;
    }
  });

  it("ein gescheiterter Versand bleibt vorgemerkt", async () => {
    await zugang();
    await sql`update "user" set email = 'kaputt@example.de' where id = 'kanzlei'`;
    await sql`insert into openbuch_austausch_mails (id, ausstehend) values ('kanzlei', true)`;
    expect(await austausch.versendeAusstehende()).toEqual({ gesendet: 0, fehler: ["550 Postfach gibt es nicht"] });
    expect(await mails("kanzlei")).toEqual({ an: true, ausstehend: true });
  });

  it("Angaben der Firma und Empfehlung der Kanzlei überschreiben sich nicht", async () => {
    expect(await austausch.ladeKanzlei()).toMatchObject({ kanzlei: "", empfehlung: null });
    const angaben = austausch.kanzleiSchema.parse({
      zusammenarbeit: "datev",
      kanzlei: "Weber & Partner",
      ansprechpartner: "",
      strasse: "",
      plz: "",
      ort: "Kiel",
      telefon: "",
      email: "",
      website: "",
    });
    await austausch.speichereEmpfehlung("kanzlei", { empfehlung: "datev", zeitraum: "monat", steuer: "schluessel", notiz: "Bitte bis zum 5." });
    await austausch.speichereKanzlei("max", angaben);
    expect(await austausch.ladeKanzlei()).toMatchObject({ kanzlei: "Weber & Partner", empfehlung: "datev", empfehlungSteuer: "schluessel" });
    await austausch.speichereEmpfehlung("kanzlei", { empfehlung: null, zeitraum: "monat", steuer: "schluessel", notiz: "weg" });
    expect(await austausch.ladeKanzlei()).toMatchObject({ kanzlei: "Weber & Partner", empfehlung: null, empfehlungZeitraum: null, empfehlungNotiz: "" });
  });
});

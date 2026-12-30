import { createECDH, randomBytes } from "node:crypto";
import { addDays, berlinInstant } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rechte } from "../../../openbuch/rechte/bereiche.ts";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { angebot, grundlage, type PortalModule, portalModule } from "../kundenportal/test-portal.ts";
import { setMailTransportForTests } from "../mail/transport.ts";

/* Zeitleiste, Aufgaben, Kommentare und Benachrichtigungen zeigen jeder Person nur, was ihre Rechte erlauben (Postgres). Alle Daten sind erfunden */

const LENA = "nutzer-lena";
const JAN = "nutzer-jan";
const KANZLEI = "nutzer-kanzlei";
const lena = betrachter({ id: LENA, role: "inhaber" });
const jan = (rechte: Rechte) => betrachter({ id: JAN, role: "mitarbeiter", rechte });
const kanzlei = (rechte: Rechte) => betrachter({ id: KANZLEI, role: "steuerberatung", rechte });
const FEHLT = "fehlt deinem Zugang das Recht";

describe.skipIf(!testDatabaseUrl)("Kontakte im Alltag nach Rechten (Postgres)", () => {
  let sql: postgres.Sql;
  let m: PortalModule;
  let p: typeof import("./index.ts");
  let b: typeof import("../benachrichtigung/index.ts");
  let saveMailSettings: typeof import("../mail/index.ts").saveMailSettings;
  // let: beforeEach legt sie je Test neu an
  let kunde: string;
  let quoteId: string;
  let documentId: string;

  const aufgabe = (werte: Partial<import("./aufgaben.ts").AufgabeEingabe> = {}) => ({
    titel: "Aufgabe",
    text: "",
    faelligAm: null,
    erinnern: null,
    zustaendig: null,
    contactId: null,
    beleg: null,
    tags: [],
    ...werte,
  });
  const arten = async (wer: ReturnType<typeof jan>) =>
    [...new Set((await p.ladeVerlauf(wer, kunde, { gruppe: null, tags: [], nach: null }, today())).eintraege.map((e) => e.art))].sort();
  /** Die Rechte, wie sie gespeichert sind: Danach richtet sich, wer Aufgaben und Benachrichtigungen bekommt */
  const gibJan = async (rechte: Rechte) => {
    await sql`delete from openbuch_rechte where user_id = ${JAN}`;
    for (const [bereich, stufe] of Object.entries(rechte))
      await sql`insert into openbuch_rechte (user_id, bereich, stufe) values (${JAN}, ${bereich}, ${stufe})`;
    return jan(rechte);
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await portalModule();
    p = await import("./index.ts");
    b = await import("../benachrichtigung/index.ts");
    ({ saveMailSettings } = await import("../mail/index.ts"));
  });

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_rechte, openbuch_tag_links, openbuch_kommentare, openbuch_aufgaben, tags, contact_files, contact_notes, mail_log, mail_settings, session, quote_choices, quote_lines, quotes, quote_number_counters, documents, invoices, contact_versions, contacts, company, invitations, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values (${LENA}, 'Lena Beispiel', 'lena@example.invalid', 'inhaber'),
      (${JAN}, 'Jan Muster', 'jan@example.invalid', 'mitarbeiter'), (${KANZLEI}, 'Kanzlei Probe', 'kanzlei@example.invalid', 'steuerberatung')`;
    kunde = (await grundlage(sql, m)).id;
    quoteId = (await angebot(m, kunde)).id;
    documentId = (
      await sql`insert into documents (sha256, filename, mime_type, size, invoice_number, supplier_contact_id, document_date, gross)
        values (${"b".repeat(64)}, 'beleg.pdf', 'application/pdf', 10, 'LI-7', ${kunde}, ${addDays(today(), -10)}, 11900) returning id`
    )[0]!.id;
    await sql`insert into mail_log (kind, recipient, subject, ok, quote_id, contact_id) values ('angebot', 'erika@example.org', 'Ihr Angebot', true, ${quoteId}, null)`;
    await m.kontakte.createContactNote(LENA, kunde, "Ruft nachmittags an");
    await p.schreibeKommentar(lena, { bezug: { art: "angebot", id: quoteId }, text: "Rabatt besprechen" });
    await p.schreibeKommentar(lena, { bezug: { art: "beleg", id: documentId }, text: "Fehlt die Lieferadresse?" });
  });

  it("zeigt in der Zeitleiste nur Belege, E-Mails und Kommentare aus den eigenen Bereichen", async () => {
    expect(await arten(lena)).toEqual(["angebot", "beleg", "kommentar", "mail", "notiz"]);
    expect(await arten(jan({ kontakte: "lesen" }))).toEqual(["notiz"]);
    expect(await arten(jan({ kontakte: "lesen", verkauf: "lesen" }))).toEqual(["angebot", "kommentar", "mail", "notiz"]);
    expect(await arten(jan({ kontakte: "lesen", belege: "lesen" }))).toEqual(["beleg", "kommentar", "notiz"]);
    const { anzahl } = await p.ladeVerlauf(jan({ kontakte: "lesen" }), kunde, { gruppe: null, tags: [], nach: null }, today());
    expect(anzahl).toEqual({ notizen: 1 });
  });

  it("zeigt der Steuerberatung auch mit Rechten keine Kommentare und Aufgaben", async () => {
    const mitRechten = kanzlei({ kontakte: "bearbeiten", belege: "bearbeiten" });
    await p.legeAufgabeAn(lena, aufgabe({ contactId: kunde }));
    expect(await arten(mitRechten)).toEqual(["beleg", "notiz"]);
    expect(await p.offeneAufgabenZuKontakt(mitRechten, kunde)).toEqual([]);
    const bezug = { art: "beleg", id: documentId } as const;
    await expect(p.listeKommentare(mitRechten, bezug)).rejects.toThrow(FEHLT);
    await expect(p.schreibeKommentar(mitRechten, { bezug, text: "Hallo" })).rejects.toThrow(FEHLT);
    await expect(p.legeAufgabeAn(mitRechten, aufgabe())).rejects.toThrow(FEHLT);
  });

  it("zeigt Mitarbeitern ihre Aufgaben und die zu Belegen und Kontakten, die sie sehen", async () => {
    const legeAn = (titel: string, werte: Parameters<typeof aufgabe>[0] = {}) => p.legeAufgabeAn(lena, aufgabe({ titel, ...werte }));
    await gibJan({ belege: "bearbeiten" });
    await legeAn("Ohne Bezug");
    await legeAn("Kontakt", { contactId: kunde });
    await legeAn("Angebot", { beleg: { art: "angebot", id: quoteId } });
    await legeAn("Beleg", { beleg: { art: "beleg", id: documentId } });
    const seine = await legeAn("Seine", { beleg: { art: "angebot", id: quoteId }, zustaendig: JAN });
    const titel = async (rechte: Rechte) =>
      (await p.listeAufgaben(jan(rechte), { stand: "offen", zustaendig: null, tags: [], suche: "" })).map((a) => a.titel).sort();
    expect(await titel({ belege: "bearbeiten" })).toEqual(["Beleg", "Seine"]);
    expect(await titel({ kontakte: "bearbeiten" })).toEqual(["Kontakt", "Seine"]);
    expect(await titel({ verkauf: "lesen", kontakte: "lesen" })).toEqual(["Angebot", "Kontakt", "Seine"]);
    // Was er an seiner Aufgabe nicht sehen darf, nennt sie ihm nicht, und sein Speichern löst es nicht
    const nurLohn = jan({ lohn: "bearbeiten" });
    expect(await p.ladeAufgabe(nurLohn, seine)).toMatchObject({ titel: "Seine", beleg: null, kontakt: null, contactId: null });
    const { stand } = (await p.ladeAufgabe(nurLohn, seine))!;
    await p.aendereAufgabe(nurLohn, seine, aufgabe({ titel: "Seine", text: "Morgen", zustaendig: JAN }), stand);
    expect(await p.ladeAufgabe(lena, seine)).toMatchObject({ text: "Morgen", contactId: kunde, beleg: { art: "angebot", id: quoteId } });
    await expect(p.legeAufgabeAn(nurLohn, aufgabe({ beleg: { art: "angebot", id: quoteId } }))).rejects.toThrow(FEHLT);
  });

  it("gibt Aufgaben nur, wer sie auch abhaken kann", async () => {
    await gibJan({ belege: "lesen" });
    await expect(p.legeAufgabeAn(lena, aufgabe({ zustaendig: JAN }))).rejects.toThrow("keine Aufgaben bekommen");
    await expect(p.legeAufgabeAn(lena, aufgabe({ zustaendig: KANZLEI }))).rejects.toThrow("keine Aufgaben bekommen");
    await gibJan({ belege: "bearbeiten" });
    await p.legeAufgabeAn(lena, aufgabe({ zustaendig: JAN }));
  });

  it("meldet eine Aufgabe nicht mehr, sobald die Person sie nicht mehr sieht, auch nicht per E-Mail und aufs Gerät", async () => {
    const wer = await gibJan({ belege: "bearbeiten" });
    const id = await p.legeAufgabeAn(lena, aufgabe({ titel: "Kasse zählen", zustaendig: JAN }));
    await p.schreibeKommentar(lena, { bezug: { art: "aufgabe", id }, text: "Bitte bis Freitag" });
    expect(await b.ungelesen(wer)).toBe(2);
    await sql`update openbuch_aufgaben set zustaendig = ${LENA} where id = ${id}`;
    expect(await b.ladeBenachrichtigungen(wer)).toEqual([]);
    expect(await b.ungelesen(wer)).toBe(0);
    await saveMailSettings(LENA, {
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
    const post: string[] = [];
    setMailTransportForTests(() => ({ sendMail: async ({ to }) => void post.push(to) }));
    await b.versendeMails(berlinInstant(today(), 12)!);
    expect(post).toEqual([]);
    await sql`insert into session (id, user_id, token, expires_at) values ('sitzung-jan', ${JAN}, 'token-jan', now() + interval '7 days')`;
    await b.schalteEin(JAN, "sitzung-jan", {
      adresse: "https://fcm.googleapis.com/fcm/send/jan",
      p256dh: createECDH("prime256v1").generateKeys("base64url"),
      auth: randomBytes(16).toString("base64url"),
      geraet: "Telefon",
    });
    await sql`update openbuch_benachrichtigungen set push_offen = true`;
    expect(await b.versendePush(berlinInstant(today(), 12)!, async () => ({ status: 201 }))).toBe(0);
    await sql`update openbuch_aufgaben set zustaendig = ${JAN} where id = ${id}`;
    expect(await b.ungelesen(wer)).toBe(2);
  });

  it("nennt und benachrichtigt bei Kommentaren nur, wer den Beleg sieht", async () => {
    const bezug = { art: "angebot", id: quoteId } as const;
    await gibJan({ belege: "bearbeiten" });
    await p.schreibeKommentar(lena, { bezug, text: "@Jan bitte ansehen" });
    expect(await b.ladeBenachrichtigungen(jan({ verkauf: "bearbeiten" }))).toEqual([]);
    expect((await p.mitleser(bezug)).map(({ id }) => id)).toEqual([LENA]);
    const mitVerkauf = await gibJan({ verkauf: "bearbeiten" });
    await p.schreibeKommentar(lena, { bezug, text: "@Jan jetzt aber" });
    expect((await b.ladeBenachrichtigungen(mitVerkauf)).map((n) => n.text)).toEqual(["@Jan jetzt aber"]);
    expect(await b.ungelesen(mitVerkauf)).toBe(1);
    // Ohne das Recht verschwindet auch, was er schon hatte
    expect(await b.ladeBenachrichtigungen(jan({ belege: "bearbeiten" }))).toEqual([]);
    expect(await b.ungelesen(jan({ belege: "bearbeiten" }))).toBe(0);
  });

  it("bietet Tags nur an, wo die Person sie auch setzen darf", async () => {
    const taggbar = async (wer: ReturnType<typeof jan>) =>
      Object.fromEntries(
        (await p.ladeVerlauf(wer, kunde, { gruppe: null, tags: [], nach: null }, today())).eintraege
          .filter(({ art }) => art === "angebot" || art === "notiz")
          .map(({ art, taggbar: tagArt }) => [art, tagArt]),
      );
    expect(await taggbar(lena)).toEqual({ angebot: "angebot", notiz: "notiz" });
    expect(await taggbar(jan({ verkauf: "lesen", kontakte: "bearbeiten" }))).toEqual({ angebot: null, notiz: "notiz" });
    expect(await taggbar(jan({ verkauf: "bearbeiten", kontakte: "lesen" }))).toEqual({ angebot: "angebot", notiz: null });
  });

  it("lässt fremde Kommentare nur Inhaber löschen und taggt nur, was die Person bearbeiten darf", async () => {
    const bezug = { art: "angebot", id: quoteId } as const;
    const id = await p.schreibeKommentar(lena, { bezug, text: "Von Lena" });
    const verkauf = jan({ verkauf: "bearbeiten", kontakte: "lesen" });
    await expect(p.loescheKommentar(verkauf, id)).rejects.toThrow("gibt es nicht mehr");
    await p.setzeEintragTags(verkauf, { ...bezug, tags: ["Umbau"] });
    await expect(p.setzeEintragTags(jan({ verkauf: "lesen", kontakte: "bearbeiten" }), { ...bezug, tags: [] })).rejects.toThrow(FEHLT);
    await expect(p.setzeEintragTags(verkauf, { art: "notiz", id: crypto.randomUUID(), tags: [] })).rejects.toThrow(FEHLT);
  });
});

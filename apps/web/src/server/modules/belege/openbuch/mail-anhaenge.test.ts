import { zipSync } from "fflate";
import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dateiProzess } from "../../../datei-prozess.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { MailTransport, OutgoingMail } from "../../mail/transport.ts";
import { textPdf } from "../test-text-pdf.ts";
import { mailDateien } from "./mail-anhaenge.ts";
import { grund, pixel, tiff } from "./test-tiff.ts";

vi.mock("../../../datei-prozess.ts", async (original) => {
  const echt = await original<typeof import("../../../datei-prozess.ts")>();
  return { ...echt, dateiProzess: vi.fn(echt.dateiProzess) };
});

/* TIFF und ZIP als Beleg (B14): beim Hochladen und aus dem Postfach, und was der Absender einer unbrauchbaren Datei erfährt */

const fax = (wert: number) => tiff([{ felder: grund(1, 1, [8]), stuecke: [pixel((x) => [x < 9 ? wert : 255])] }]);
const zip = (dateien: Record<string, Uint8Array>) => Buffer.from(zipSync(dateien));
const pdf = (text: string) => textPdf([text]);

describe("ZIP im Anhang", () => {
  const oeffnen = (filename: string, content: Uint8Array) => mailDateien([{ filename, content: Buffer.from(content) } as never]);
  const namen = (filename: string, content: Uint8Array) => oeffnen(filename, content).dateien.map((d) => d.filename);
  const grundVon = (filename: string, content: Uint8Array) => oeffnen(filename, content).probleme.map((p) => p.grund);

  it("gibt die Dateien ohne Ordner und ohne das Beiwerk des Betriebssystems her", () => {
    const inhalt = zip({
      "2026/re 1.pdf": pdf("1"),
      "__MACOSX/2026/._re 1.pdf": pdf("x"),
      "2026/.DS_Store": pdf("x"),
      "Thumbs.db": pdf("x"),
      "re2.xml": pdf("2"),
    });
    expect(namen("Rechnungen.zip", inhalt)).toEqual(["re 1.pdf", "re2.xml"]);
    // Der Name entscheidet nicht
    expect(namen("anhang.dat", inhalt)).toHaveLength(2);
  });

  it("lässt Word und Excel ganz, auch beschädigt", () => {
    expect(namen("AGB.docx", zip({ "[Content_Types].xml": pdf("x"), "word/document.xml": pdf("x") }))).toEqual(["AGB.docx"]);
    expect(namen("AGB.docx", Buffer.from("PK\u0003\u0004 kaputt"))).toEqual(["AGB.docx"]);
  });

  it("sagt, warum sich ein ZIP nicht öffnen lässt", () => {
    expect(grundVon("a.zip", Buffer.from("PK\u0003\u0004 kaputt"))).toEqual(["a.zip: Das ZIP ist beschädigt und lässt sich nicht öffnen."]);
    expect(grundVon("a.zip", zip({ "leer/": new Uint8Array() }))).toEqual(["a.zip: Das ZIP ist leer."]);
    const viele = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`${i}.pdf`, new Uint8Array([i])]));
    expect(grundVon("a.zip", zip(viele))[0]).toContain("mehr als 50 Dateien");
    // Mit „zip -P“ verschlüsselt: re.txt mit „Rechnung“
    const geschuetzt = Buffer.from(
      "UEsDBAoACQAAAJFsnl2xkeYtFAAAAAgAAAAGAAAAcmUudHh04aiOqFMeXkSSAioCUXMkfCsYV0xQSwcIsZHmLRQAAAAIAAAAUEsBAh4DCgAJAAAAkWyeXbGR5i0UAAAACAAAAAYAAAAAAAAAAQAAAKSBAAAAAHJlLnR4dFBLBQYAAAAAAQABADQAAABIAAAAAAA=",
      "base64",
    );
    expect(grundVon("a.zip", geschuetzt)).toEqual(["a.zip: Das ZIP ist mit einem Passwort geschützt."]);
  });
});

/** Alle ZIP einer Mail teilen sich die Grenzen: Je ZIP gezählt, füllten viele kleine den Speicher */
describe("Viele ZIP in einer Mail", () => {
  const MB = 1024 * 1024;
  const mail = (...inhalte: Uint8Array[]) => mailDateien(inhalte.map((content, i) => ({ filename: `${i + 1}.zip`, content: Buffer.from(content) }) as never));

  it("entpackt zusammen höchstens 200 MB", () => {
    const gross = zip(Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${i}.pdf`, new Uint8Array(15 * MB)])));
    const { dateien, probleme } = mail(gross, gross, gross, zip({ "re.pdf": pdf("passt noch") }));
    expect(dateien).toHaveLength(11);
    expect(probleme.map((p) => p.grund)).toEqual(["3.zip: Das ZIP ist entpackt zu groß. Lade die Belege einzeln hoch."]);
  });

  it("nimmt zusammen höchstens 50 Dateien", () => {
    const dreissig = zip(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`${i}.pdf`, new Uint8Array([i])])));
    const { dateien, probleme } = mail(dreissig, dreissig);
    expect(dateien).toHaveLength(30);
    expect(probleme.map((p) => p.grund)).toEqual([expect.stringMatching(/^2\.zip: .*mehr als 50 Dateien/)]);
  });

  it("entpackt keine Datei über 20 MB, auch keine, die ihre Größe verschweigt", () => {
    const bombe = zip({ "a/1.pdf": pdf("a"), "b.bin": new Uint8Array(21 * MB) });
    const { dateien, probleme } = mail(bombe);
    expect(dateien.map((d) => d.filename)).toEqual(["1.pdf"]);
    expect(probleme).toEqual([{ filename: "b.bin", grund: "b.bin: größer als 20 MB." }]);
    // Im Verzeichnis steht die entpackte Größe an Byte 24 des Eintrags
    const gelogen = zip({ "b.bin": new Uint8Array(21 * MB) });
    gelogen.writeUInt32LE(1000, gelogen.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
    expect(mail(gelogen)).toMatchObject({ dateien: [], probleme: [{ grund: "1.zip: Das ZIP ist beschädigt und lässt sich nicht öffnen." }] });
  });
});

describe.skipIf(!testDatabaseUrl)("TIFF, ZIP und Rückmeldung (Postgres)", () => {
  let sql: postgres.Sql;
  let belege: typeof import("../index.ts");
  let inbox: typeof import("../inbox.ts");
  const actor = "test-user";
  const gesendet: OutgoingMail[] = [];
  const postfach = new Map<number, Buffer>();
  const bauer = nodemailer.createTransport({ streamTransport: true, buffer: true });
  type Mail = Parameters<typeof bauer.sendMail>[0];

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    belege = await import("../index.ts");
    inbox = await import("../inbox.ts");
    const mail = await import("../../mail/mail.ts");
    mail.setMailTransportForTests((): MailTransport => ({ sendMail: async (m) => void gesendet.push(m) }));
    inbox.setInboxConnectorForTests(async () => ({
      unseen: async () => [...postfach.keys()],
      envelopes: async function* (uids) {
        for (const uid of uids) yield { uid, sender: /^From: .*?([^\s<]+@[^\s>]+)/m.exec(String(postfach.get(uid)))![1]!, receiptAttachment: true };
      },
      source: async (uid) => ({ bytes: postfach.get(uid)!, tooLarge: false }),
      markSeen: async (uid) => void postfach.delete(uid),
      move: async () => {},
      remove: async (uid) => {
        postfach.delete(uid);
        geloescht.push(uid);
      },
      close: async () => {},
    }));
  }, 30_000);
  afterAll(async () => {
    inbox.setInboxConnectorForTests(null);
    await sql?.end();
  });
  const geloescht: number[] = [];

  beforeEach(async () => {
    gesendet.length = 0;
    geloescht.length = 0;
    postfach.clear();
    await leeren(sql)`truncate openbuch_postfach, openbuch_beleg_dateien, openbuch_beleg_seiten, inbox_messages, inbox_settings, mail_log, mail_settings,
      document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  const originale = () =>
    sql`select quelle_filename, seiten, ergebnis = (select sha256 from documents where id = document_id) as datei from openbuch_beleg_seiten`;

  it("legt ein TIFF als PDF ab, hebt das Original auf und erkennt es wieder", async () => {
    const bytes = fax(0);
    const { id } = await belege.uploadDocument(actor, { bytes, filename: "Fax 12.TIFF" });
    expect((await sql`select filename, mime_type from documents`)[0]).toMatchObject({ filename: "Fax 12.pdf", mime_type: "application/pdf" });
    expect(await originale()).toEqual([{ quelle_filename: "Fax 12.TIFF", seiten: [{ seite: 1, drehung: 0 }], datei: true }]);
    const [{ id: original }] = (await sql`select id from openbuch_beleg_seiten`) as unknown as [{ id: string }];
    const geladen = await belege.belegOriginalLaden(original);
    expect(geladen).toMatchObject({ filename: "Fax 12.TIFF", mimeType: "image/tiff" });
    expect(Buffer.from(geladen!.bytes).equals(Buffer.from(bytes))).toBe(true);
    expect(await belege.uploadDocument(actor, { bytes, filename: "nochmal.tif" })).toEqual({ id, duplicate: true });
    expect(await originale()).toHaveLength(1);
  });

  it("hängt ein TIFF als PDF an einen Beleg und räumt beim Entfernen auch das Original weg", async () => {
    const { id } = await belege.uploadDocument(actor, { bytes: pdf("Rechnung"), filename: "re.pdf" });
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: fax(1), filename: "Lieferschein.tif" }]);
    await belege.weitereDateienAnhaengen(actor, id, [{ bytes: fax(1), filename: "Lieferschein.tif" }]);
    const [datei, ...mehr] = await sql`select id, filename, mime_type from openbuch_beleg_dateien`;
    expect(datei).toMatchObject({ filename: "Lieferschein.pdf", mime_type: "application/pdf" });
    expect(mehr).toEqual([]);
    expect(await originale()).toHaveLength(1);
    await belege.weitereDateiEntfernen(actor, datei!.id);
    expect(await originale()).toEqual([]);
  });

  it("sagt bei einem kaputten TIFF, was fehlt, und legt nichts an", async () => {
    await expect(belege.uploadDocument(actor, { bytes: fax(0).subarray(0, 60), filename: "scan.tif" })).rejects.toThrow(
      "scan.tif: Die TIFF-Datei ist beschädigt.",
    );
    await expect(belege.uploadDocument(actor, { bytes: Buffer.from("Text"), filename: "a.txt" })).rejects.toThrow("HEIC, TIFF und E-Rechnungs-XML");
    expect(await sql`select 1 from documents`).toHaveLength(0);
  });

  async function einrichten(allowedSenders: string[], { rueckmeldung = true, afterFetch = "seen" as "seen" | "delete" } = {}) {
    const zugang = { host: "imap.example.com", port: 993, secure: true, username: "belege@testfirma.example", password: "geheim" };
    await inbox.saveInboxSettings(actor, { ...zugang, allowedSenders, afterFetch });
    await belege.speicherePostfachZusatz(actor, { adresse: "belege@testfirma.example", rueckmeldung });
    await sql`insert into mail_settings (id, host, port, secure, username, ciphertext, from_address, from_name, reminder_to)
      values (1, 'smtp.example.com', 465, true, 'x', ${Buffer.from("x")}, 'buero@testfirma.example', '', 'buero@testfirma.example')`;
  }
  async function zustellen(...mails: Mail[]) {
    for (const mail of mails) {
      const { message } = await bauer.sendMail({ from: "Eva <eva@lieferant.example>", to: "belege@testfirma.example", ...mail });
      postfach.set(postfach.size + 1, message as unknown as Buffer);
    }
    return inbox.fetchInbox(actor);
  }
  const word = { filename: "Rechnung.docx", content: zip({ "[Content_Types].xml": pdf("x") }) };

  it("macht aus jeder Datei im ZIP einen Beleg und löscht die Mail erst, wenn alle da sind", async () => {
    await einrichten([], { afterFetch: "delete" });
    const gut = { filename: "Mai.zip", content: zip({ "re1.pdf": pdf("eins"), "re2.pdf": pdf("zwei"), "fax.tif": fax(3) }) };
    const teils = { filename: "Juni.zip", content: zip({ "re3.pdf": pdf("drei"), "notiz.txt": Buffer.from("Hallo") }) };
    expect(await zustellen({ messageId: "<1@x>", attachments: [gut] }, { messageId: "<2@x>", attachments: [teils] })).toMatchObject({
      messages: 2,
      documents: 4,
      skipped: 1,
    });
    expect((await sql`select filename from documents order by filename`).map((d) => d.filename)).toEqual(["fax.pdf", "re1.pdf", "re2.pdf", "re3.pdf"]);
    expect(geloescht).toEqual([1]);
    expect((await sql`select skipped from inbox_messages where message_id = '<2@x>'`)[0]!.skipped).toEqual([
      "notiz.txt: Erlaubt sind PDF, JPEG, PNG, WebP, HEIC, TIFF und E-Rechnungs-XML.",
    ]);
  });

  it("holt eine Mail noch einmal, wenn sich ihr TIFF nur gerade nicht umwandeln ließ, und gibt nach dem dritten Mal auf", async () => {
    await einrichten(["lieferant.example"]);
    const stoerung = { fehler: "Der PDF-Verarbeitungsprozess konnte nicht gestartet werden.", voruebergehend: true };
    const anhaenge = [
      { filename: "fax.tif", content: Buffer.from(fax(7)) },
      { filename: "re.pdf", content: Buffer.from(pdf("sieben")) },
    ];
    vi.mocked(dateiProzess).mockResolvedValueOnce(stoerung);
    expect(await zustellen({ messageId: "<1@x>", subject: "Juli", attachments: anhaenge })).toMatchObject({ messages: 1, skipped: 1 });
    // Ungelesen, der andere Anhang ist schon da und nennt seine Herkunft, und dem Absender schreibt niemand
    expect([...postfach.keys()]).toEqual([1]);
    expect(await sql`select filename, note from documents`).toEqual([
      { filename: "re.pdf", note: "Per E-Mail von Eva <eva@lieferant.example>, Betreff „Juli“" },
    ]);
    expect(gesendet).toEqual([]);
    expect(await inbox.fetchInbox(actor)).toMatchObject({ messages: 1, documents: 1, duplicates: 1, skipped: 0 });
    expect(postfach.size).toBe(0);
    expect((await sql`select filename from documents order by filename`).map((d) => d.filename)).toEqual(["fax.pdf", "re.pdf"]);

    vi.mocked(dateiProzess).mockResolvedValueOnce(stoerung).mockResolvedValueOnce(stoerung).mockResolvedValueOnce(stoerung);
    await zustellen({ messageId: "<2@x>", attachments: [{ filename: "fax.tif", content: Buffer.from(fax(8)) }] });
    await inbox.fetchInbox(actor);
    expect(postfach.size).toBe(1);
    await inbox.fetchInbox(actor);
    expect(postfach.size).toBe(0);
    const gruende = await sql`select skipped from inbox_messages where message_id like '<2@x>%'`;
    expect(gruende.map((g) => g.skipped[0])).toEqual(Array(3).fill(`Verarbeitung fehlgeschlagen: fax.tif: ${stoerung.fehler}`));
  });

  it("schreibt einem freigegebenen Absender, dass etwas nicht ankam, aber nichts aus seiner Mail", async () => {
    await einrichten(["lieferant.example"]);
    await zustellen({ messageId: "<1@x>", subject: "Rechnung Mai", attachments: [word, { filename: "re.pdf", content: Buffer.from(pdf("ok")) }] });
    expect(gesendet).toHaveLength(1);
    const [mail] = gesendet;
    expect(mail).toMatchObject({ to: "eva@lieferant.example", inReplyTo: "<1@x>", headers: { "Auto-Submitted": "auto-replied" } });
    expect(mail!.text).toContain("aus Ihrer E-Mail konnten wir nicht alle Dateien übernehmen.\n\nBitte schicken Sie uns Rechnungen als PDF");
    // Der Absender lässt sich fälschen: Betreff und Dateinamen gingen sonst als Text der Firma an Fremde
    expect(JSON.stringify(mail)).not.toMatch(/Rechnung Mai|docx/);
    expect((await sql`select kind, recipient, ok from mail_log`)[0]).toMatchObject({ kind: "postfach", recipient: "eva@lieferant.example", ok: true });
    // Höchstens drei am Tag, egal wie viele Mails noch kommen
    const weitere = Array.from({ length: 5 }, (_, i): Mail => ({ messageId: `<n${i}@x>`, attachments: [word] }));
    await zustellen(...weitere);
    expect(gesendet).toHaveLength(3);
  });

  it("antwortet am Tag höchstens zwanzigmal, gleich an wen, und nennt eine auffällige Kennung nicht", async () => {
    await einrichten(["lieferant.example"]);
    await sql`insert into mail_log (kind, recipient, subject, ok) select 'postfach', 'nr' || n || '@lieferant.example', 'x', true from generate_series(1, 19) n`;
    const auffaellig = "<kauf jetzt http://boese.example@x>";
    await zustellen(
      ...["anna", "bert"].map((name): Mail => ({ messageId: auffaellig.replace("@", `${name}@`), from: `${name}@lieferant.example`, attachments: [word] })),
    );
    expect(gesendet).toHaveLength(1);
    expect(gesendet[0]!.inReplyTo).toBeUndefined();
  });

  it("schweigt zu Signatur, Termin und Visitenkarte neben einer Rechnung", async () => {
    await einrichten(["lieferant.example"]);
    const beiwerk = [
      { filename: "smime.p7s", contentType: "application/pkcs7-signature", content: Buffer.from("Signatur") },
      { filename: "eva.vcf", contentType: "text/vcard", content: Buffer.from("BEGIN:VCARD") },
      { filename: "termin.ics", contentType: "text/calendar", content: Buffer.from("BEGIN:VCALENDAR") },
    ];
    expect(await zustellen({ messageId: "<1@x>", attachments: [{ filename: "re.pdf", content: Buffer.from(pdf("neun")) }, ...beiwerk] })).toMatchObject({
      documents: 1,
      skipped: 0,
    });
    expect(gesendet).toEqual([]);
  });

  it("antwortet weder Unbekannten noch Automaten noch sich selbst", async () => {
    await einrichten(["lieferant.example", "belege@testfirma.example", "buero@testfirma.example"]);
    await zustellen(
      { messageId: "<1@x>", from: "fremd@anderswo.example", attachments: [word] },
      { messageId: "<2@x>", from: "noreply@lieferant.example", attachments: [word] },
      { messageId: "<3@x>", headers: { "Auto-Submitted": "auto-generated" }, attachments: [word] },
      { messageId: "<4@x>", headers: { Precedence: "bulk" }, attachments: [word] },
      { messageId: "<5@x>", headers: { "List-Id": "<neues.lieferant.example>" }, attachments: [word] },
      { messageId: "<6@x>", from: "belege@testfirma.example", attachments: [word] },
      { messageId: "<8@x>", from: '"opfer@anderswo.example,x"@lieferant.example', attachments: [word] },
      { messageId: "<7@x>", from: "buero@testfirma.example", attachments: [word] },
    );
    expect(await sql`select 1 from inbox_messages`).toHaveLength(7);
    expect(gesendet).toEqual([]);
  });

  it("schweigt ohne Absenderliste und ohne die Einstellung", async () => {
    await einrichten([]);
    await zustellen({ messageId: "<1@x>", attachments: [word] });
    await inbox.saveInboxSettings(actor, { ...(await zugangOhnePasswort()), allowedSenders: ["lieferant.example"] });
    await belege.speicherePostfachZusatz(actor, { adresse: "", rueckmeldung: false });
    await zustellen({ messageId: "<2@x>", attachments: [word] });
    expect(gesendet).toEqual([]);
    expect(await belege.postfachZusatz()).toEqual({ adresse: "", rueckmeldung: false });
  });
  const zugangOhnePasswort = async () => ({ host: "imap.example.com", port: 993, secure: true, username: "belege@testfirma.example" });
});

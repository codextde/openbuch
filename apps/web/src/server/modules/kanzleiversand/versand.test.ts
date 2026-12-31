import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { OutgoingMail } from "../mail/transport.ts";

/* Belege per E-Mail an die Kanzlei: jeder einmal, Fotos als PDF, was nicht geht mit Grund. Alle Daten sind erfunden. */

const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
/** Ein roter Bildpunkt */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const EIN = { aktiv: true, adresseEingang: "eingang@example.de", adresseAusgang: "", ab: "2026-10-01", nurGebucht: true, mitXml: false };

describe.skipIf(!testDatabaseUrl)("Belege an die Kanzlei (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let versand: typeof import("./index.ts");
  let speichern: typeof import("../../storage.ts")["storeFile"];
  let gesendet: OutgoingMail[] = [];
  let antwort: () => void = () => {};

  const beleg = async (
    nummer: string,
    typ: string,
    inhalt: Uint8Array,
    werte: { datum?: string; status?: "neu" | "gebucht"; ersetzt?: string; erfasst?: string } = {},
  ) => {
    const sha256 = await speichern(Buffer.from([...inhalt, ...new TextEncoder().encode(typ === "image/png" ? "" : nummer)]));
    const [zeile] = await sql<{ id: string }[]>`insert into documents
        (supplier_name, invoice_number, filename, mime_type, size, sha256, document_date, status, replaces_document_id, uploaded_at)
      values ('Bürobedarf Nord', ${nummer}, ${`${nummer}.bin`}, ${typ}, 1, ${sha256}, ${werte.datum ?? "2026-10-05"}, ${werte.status ?? "gebucht"},
        ${werte.ersetzt ?? null}, ${werte.erfasst ?? "2026-10-20"}) returning id`;
    return zeile!.id;
  };
  /** Nur der Vermerk: Die Gegenbuchung prüft das Modul der Belege, hier zählt, dass der Beleg weg ist */
  const storniere = (id: string) =>
    sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into document_cancellations (document_id, date, journal_entry_id) values (${id}, '2026-11-01', gen_random_uuid())`;
    });
  const stand = () =>
    sql<{ quelle_id: string; status: string; versuche: number }[]>`select quelle_id, status, versuche from openbuch_kanzleisendungen order by updated_at`;

  beforeAll(async () => {
    sql = await setupTestDb();
    versand = await import("./index.ts");
    speichern = (await import("../../storage.ts")).storeFile;
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async (message) => {
        antwort();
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
    )`truncate openbuch_kanzleisendungen, openbuch_kanzleiversand, openbuch_abruf_stoerungen, cash_entries, documents, mail_settings, mail_log, company, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max', 'max@example.de', 'inhaber')`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await (await import("../mail/index.ts")).saveMailSettings("max", {
      ...{ host: "smtp.example.com", port: 465, secure: true, username: "max", password: "geheim", fromAddress: "max@example.de" },
      ...{ reminderTo: "max@example.de", remindersEnabled: false, reminderDays: [] },
    });
    gesendet = [];
    antwort = () => {};
  });

  it("sendet jeden gebuchten Beleg ab dem Starttag einmal, Fotos als PDF, und nennt, was nicht geht", async () => {
    expect(await versand.runDueKanzleiversand()).toBeNull();
    await versand.speichereKanzleiversand("max", EIN);
    const pdf = await beleg("A-1", "application/pdf", PDF);
    await beleg("A-2", "image/png", PNG, { datum: "2026-10-06" });
    const xml = await beleg("A-3", "application/xml", new TextEncoder().encode("<a/>"), { datum: "2026-10-07" });
    await beleg("A-4", "application/pdf", PDF, { status: "neu" });
    await beleg("A-5", "application/pdf", PDF, { datum: "2026-09-30" });

    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 2, fehler: 1, rest: 0, postfach: null });
    expect(gesendet.map((m) => [m.to, m.subject, m.attachments!.map((a) => [a.filename, a.contentType])])).toEqual([
      ["eingang@example.de", "Eingangsbeleg A-1 Bürobedarf Nord", [[`2026-10-05_A-1_${pdf.slice(0, 8)}.pdf`, "application/pdf"]]],
      ["eingang@example.de", "Eingangsbeleg A-2 Bürobedarf Nord", [[expect.stringMatching(/^2026-10-06_A-2_.*\.pdf$/), "application/pdf"]]],
    ]);
    expect(Buffer.from(gesendet[1]!.attachments![0]!.content).subarray(0, 5).toString()).toBe("%PDF-");

    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 0, rest: 0, postfach: null });
    const uebersicht = await versand.kanzleiversandStand();
    expect(uebersicht).toMatchObject({ absender: "max@example.de", gesendet: 2, wartet: 0 });
    expect(uebersicht.probleme).toEqual([
      expect.objectContaining({ quelleId: xml, status: "geht_nicht", name: "Bürobedarf Nord A-3", fehler: expect.stringContaining("reine XML-Datei") }),
    ]);
    await versand.entscheideSendung("max", { id: uebersicht.probleme[0]!.id, was: "erledigt" });
    expect((await versand.kanzleiversandStand()).probleme).toEqual([]);
  });

  const FEHLER = {
    verbindung: { code: "ECONNREFUSED", syscall: "connect" },
    anmeldung: { code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" },
    dienst: { code: "EENVELOPE", responseCode: 421, command: "RCPT TO" },
    empfaenger: { code: "EENVELOPE", responseCode: 450, command: "RCPT TO" },
  };
  const scheitert = (art: keyof typeof FEHLER) => () => {
    throw Object.assign(new Error(`Fehler ${art}`), FEHLER[art]);
  };

  it("wiederholt einen Fehler am Beleg höchstens dreimal von selbst", async () => {
    await versand.speichereKanzleiversand("max", { ...EIN, nurGebucht: false });
    for (const nummer of ["B-1", "B-2", "B-3", "B-4"]) await beleg(nummer, "application/pdf", PDF, { status: "neu" });
    antwort = scheitert("empfaenger");
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 3, rest: 1, postfach: null });
    // Zuerst kommt, was noch nie an der Reihe war
    expect(await versand.runDueKanzleiversand()).toMatchObject({ fehler: 3 });
    expect((await stand()).map((z) => z.versuche).sort()).toEqual([1, 1, 2, 2]);
    for (const _ of [1, 2]) await versand.runDueKanzleiversand();
    expect((await stand()).map((z) => z.versuche)).toEqual([3, 3, 3, 3]);
    antwort = () => {};
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 0 });
    expect(await versand.sendeAnKanzlei("max", true)).toEqual({ gesendet: 4, fehler: 0, rest: 0, postfach: null });
  });

  it.each(["verbindung", "anmeldung", "dienst"] as const)("verbraucht keinen Versuch, solange das Postfach nicht geht: %s", async (art) => {
    await versand.speichereKanzleiversand("max", EIN);
    for (const nummer of ["B-1", "B-2"]) await beleg(nummer, "application/pdf", PDF);
    antwort = scheitert(art);
    for (const _ of [1, 2, 3, 4]) expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 0, rest: 2, postfach: `Fehler ${art}` });
    expect((await stand()).every((z) => z.versuche === 0)).toBe(true);
    const uebersicht = await versand.kanzleiversandStand();
    expect(uebersicht).toMatchObject({ wartet: 2, probleme: [], postfachFehler: `Fehler ${art}` });
    antwort = () => {};
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 2, fehler: 0, rest: 0, postfach: null });
    expect(await versand.kanzleiversandStand()).toMatchObject({ gesendet: 2, postfachFehler: null });
  });

  it("hört auf, wenn der Server den Empfang nicht bestätigt, statt jeden Beleg offen zu lassen", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    for (const nummer of ["B-1", "B-2"]) await beleg(nummer, "application/pdf", PDF);
    antwort = () => {
      throw Object.assign(new Error("Greeting never received"), { code: "ETIMEDOUT" });
    };
    expect(await versand.runDueKanzleiversand()).toMatchObject({ fehler: 1, rest: 1 });
    expect((await stand()).map((z) => z.status)).toEqual(["ungewiss"]);
  });

  it("meldet ein Postfach, das seit zwei Läufen nicht sendet, und vergisst es nach dem Versand", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    await beleg("B-1", "application/pdf", PDF);
    antwort = scheitert("verbindung");
    await versand.runDueKanzleiversand();
    expect(await versand.kanzleiversandGestoertSeit()).toBeNull();
    await sql`update openbuch_abruf_stoerungen set zuletzt_at = now() - interval '1 hour'`;
    await versand.runDueKanzleiversand();
    expect(await versand.kanzleiversandGestoertSeit()).toBeInstanceOf(Date);
    antwort = () => {};
    await versand.runDueKanzleiversand();
    expect(await versand.kanzleiversandGestoertSeit()).toBeNull();
  });

  it("sendet dieselbe Datei nach Storno und neuer Erfassung nicht noch einmal, eine andere schon", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    const alt = await beleg("D-1", "application/pdf", PDF);
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 1 });
    await storniere(alt);
    const neu = await beleg("D-1", "application/pdf", PDF, { ersetzt: alt });
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 0, rest: 0 });
    expect(await versand.kanzleiversandStand()).toMatchObject({ gesendet: 1, wartet: 0 });
    // Über zwei Ecken gilt dasselbe, mit einer weiteren Seite am Beleg nicht mehr
    await storniere(neu);
    const dritter = await beleg("D-1", "application/pdf", PDF, { ersetzt: neu });
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 0, rest: 0 });
    const seite = await speichern(Buffer.from("%PDF-1.4 Seite 2"));
    await sql`insert into openbuch_beleg_dateien (document_id, sha256, filename, mime_type, size, nach_buchung) values (${dritter}, ${seite}, 's2.pdf', 'application/pdf', 1, false)`;
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 1 });
    await beleg("D-2", "application/pdf", PDF, { ersetzt: dritter });
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 1 });
  });

  it("sendet eine Datei, die am Beleg und an der Kassenzeile hängt, einmal", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    const id = await beleg("K-1", "application/pdf", PDF);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      const [zeile] = await tx`insert into cash_entries (number, date, amount, kind, text) values (1, '2026-10-06', -100, 'entnahme', 'Porto') returning id`;
      await tx`insert into cash_entry_files (cash_entry_id, filename, sha256, mime_type, size) select ${zeile!.id}, 'k.pdf', sha256, mime_type, size from documents where id = ${id}`;
    });
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 1, fehler: 0, rest: 0, postfach: null });
    expect(await versand.kanzleiversandStand()).toMatchObject({ gesendet: 1, wartet: 0 });
  });

  it("nennt nachgetragene Belege mit Datum vor dem Starttag", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    await beleg("E-1", "application/pdf", PDF, { datum: "2026-09-28", erfasst: "2026-10-20" });
    await beleg("E-2", "application/pdf", PDF, { datum: "2025-03-01", erfasst: "2026-11-02" });
    await beleg("E-3", "application/pdf", PDF, { datum: "2026-09-28", erfasst: "2026-09-29" });
    await beleg("E-4", "application/pdf", PDF);
    expect(await versand.kanzleiversandStand()).toMatchObject({ wartet: 1, zuAlt: 2 });
    await versand.speichereKanzleiversand("max", { ...EIN, ab: "2025-01-01" });
    expect(await versand.kanzleiversandStand()).toMatchObject({ wartet: 4, zuAlt: 0 });
  });

  it("sieht in Groß- und Kleinschreibung der Adresse keine neue Adresse", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    await beleg("F-1", "application/pdf", PDF);
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 1 });
    const gross = { ...EIN, adresseEingang: "Eingang@Example.DE" };
    expect(await versand.kanzleiversandGeaendert(gross)).toBe(false);
    await versand.speichereKanzleiversand("max", gross);
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 0, rest: 0 });
  });

  it("gibt über Microsoft 365 nichts auf den Weg, was dort zu groß ist", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    await sql`update mail_settings set transport = 'graph', host = null, port = null, secure = null, username = null, graph_tenant_id = 'x', graph_client_id = 'y', graph_auth = 'secret'`;
    const gross = await beleg("G-1", "application/pdf", new Uint8Array(3_000_000).fill(65));
    await beleg("G-2", "application/pdf", PDF);
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 1, fehler: 1, rest: 0, postfach: null });
    expect((await versand.kanzleiversandStand()).probleme).toEqual([
      expect.objectContaining({ quelleId: gross, status: "geht_nicht", fehler: expect.stringContaining("Microsoft 365") }),
    ]);
  });

  it("fragt nach einem Abbruch nach, statt doppelt zu senden", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    const id = await beleg("C-1", "application/pdf", PDF);
    await sql`insert into openbuch_kanzleisendungen (art, quelle_id, adresse, status, updated_at) values ('beleg', ${id}, 'eingang@example.de', 'laeuft', now() - interval '1 hour')`;
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 0, rest: 0, postfach: null });
    const [problem] = (await versand.kanzleiversandStand()).probleme;
    expect(problem).toMatchObject({ status: "ungewiss", quelleId: id });
    await versand.entscheideSendung("max", { id: problem!.id, was: "erneut" });
    expect(await versand.sendeAnKanzlei("max")).toEqual({ gesendet: 1, fehler: 0, rest: 0, postfach: null });
  });

  it("verlangt eine Adresse und merkt, wenn Belege an eine neue gehen", async () => {
    expect(versand.kanzleiversandSchema.safeParse({ ...EIN, adresseEingang: "" }).success).toBe(false);
    expect(await versand.kanzleiversandGeaendert(EIN)).toBe(true);
    await versand.speichereKanzleiversand("max", EIN);
    expect(await versand.kanzleiversandGeaendert({ ...EIN, nurGebucht: false })).toBe(false);
    expect(await versand.kanzleiversandGeaendert({ ...EIN, adresseAusgang: "aus@example.de" })).toBe(true);
    expect(await versand.kanzleiversandGeaendert({ ...EIN, aktiv: false })).toBe(false);
  });
});

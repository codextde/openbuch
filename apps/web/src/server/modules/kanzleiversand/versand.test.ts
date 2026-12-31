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

  const beleg = async (nummer: string, typ: string, inhalt: Uint8Array, werte: { datum?: string; status?: "neu" | "gebucht" } = {}) => {
    const sha256 = await speichern(Buffer.from([...inhalt, ...new TextEncoder().encode(typ === "image/png" ? "" : nummer)]));
    const [zeile] = await sql<{ id: string }[]>`insert into documents (supplier_name, invoice_number, filename, mime_type, size, sha256, document_date, status)
      values ('Bürobedarf Nord', ${nummer}, ${`${nummer}.bin`}, ${typ}, 1, ${sha256}, ${werte.datum ?? "2026-10-05"}, ${werte.status ?? "gebucht"}) returning id`;
    return zeile!.id;
  };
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
    await leeren(sql)`truncate openbuch_kanzleisendungen, openbuch_kanzleiversand, documents, mail_settings, mail_log, company, "user" cascade`;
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

    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 2, fehler: 1, rest: 0 });
    expect(gesendet.map((m) => [m.to, m.subject, m.attachments!.map((a) => [a.filename, a.contentType])])).toEqual([
      ["eingang@example.de", "Eingangsbeleg A-1 Bürobedarf Nord", [[`2026-10-05_A-1_${pdf.slice(0, 8)}.pdf`, "application/pdf"]]],
      ["eingang@example.de", "Eingangsbeleg A-2 Bürobedarf Nord", [[expect.stringMatching(/^2026-10-06_A-2_.*\.pdf$/), "application/pdf"]]],
    ]);
    expect(Buffer.from(gesendet[1]!.attachments![0]!.content).subarray(0, 5).toString()).toBe("%PDF-");

    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 0, rest: 0 });
    const uebersicht = await versand.kanzleiversandStand();
    expect(uebersicht).toMatchObject({ absender: "max@example.de", gesendet: 2, wartet: 0 });
    expect(uebersicht.probleme).toEqual([
      expect.objectContaining({ quelleId: xml, status: "geht_nicht", name: "Bürobedarf Nord A-3", fehler: expect.stringContaining("reine XML-Datei") }),
    ]);
    await versand.entscheideSendung("max", { id: uebersicht.probleme[0]!.id, was: "erledigt" });
    expect((await versand.kanzleiversandStand()).probleme).toEqual([]);
  });

  it("wiederholt Fehler höchstens dreimal von selbst und hört auf, wenn das Postfach nicht geht", async () => {
    await versand.speichereKanzleiversand("max", { ...EIN, nurGebucht: false });
    for (const nummer of ["B-1", "B-2", "B-3", "B-4"]) await beleg(nummer, "application/pdf", PDF, { status: "neu" });
    antwort = () => {
      throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED", syscall: "connect" });
    };
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 3, rest: 1 });
    await versand.runDueKanzleiversand();
    await versand.runDueKanzleiversand();
    expect((await stand()).filter((z) => z.versuche === 3)).toHaveLength(3);
    antwort = () => {};
    expect(await versand.runDueKanzleiversand()).toMatchObject({ gesendet: 1 });
    expect(await versand.sendeAnKanzlei("max", true)).toEqual({ gesendet: 3, fehler: 0, rest: 0 });
  });

  it("fragt nach einem Abbruch nach, statt doppelt zu senden", async () => {
    await versand.speichereKanzleiversand("max", EIN);
    const id = await beleg("C-1", "application/pdf", PDF);
    await sql`insert into openbuch_kanzleisendungen (art, quelle_id, adresse, status, updated_at) values ('beleg', ${id}, 'eingang@example.de', 'laeuft', now() - interval '1 hour')`;
    expect(await versand.runDueKanzleiversand()).toEqual({ gesendet: 0, fehler: 0, rest: 0 });
    const [problem] = (await versand.kanzleiversandStand()).probleme;
    expect(problem).toMatchObject({ status: "ungewiss", quelleId: id });
    await versand.entscheideSendung("max", { id: problem!.id, was: "erneut" });
    expect(await versand.sendeAnKanzlei("max")).toEqual({ gesendet: 1, fehler: 0, rest: 0 });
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

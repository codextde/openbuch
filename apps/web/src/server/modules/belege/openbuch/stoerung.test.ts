import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { textPdf } from "../test-text-pdf.ts";

/* Wann der Abruf des Postfachs als gescheitert gilt (Postgres): Die Benachrichtigung sagt, dass seitdem Belege fehlen */
describe.skipIf(!testDatabaseUrl)("Gestörtes Postfach", () => {
  let sql: postgres.Sql;
  let inbox: typeof import("../inbox.ts");
  let stoerung: typeof import("./stoerung.ts");
  const stand = { erreichbar: true, zielordner: false };

  beforeAll(async () => {
    sql = await setupTestDb();
    inbox = await import("../inbox.ts");
    stoerung = await import("./stoerung.ts");
    const mail = Buffer.from(
      `From: eva@lieferant.example\r\nMessage-ID: <1@x>\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename="re.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(textPdf(["Rechnung"])).toString("base64")}`,
    );
    inbox.setInboxConnectorForTests(async () => {
      if (!stand.erreichbar) throw new Error("connect ECONNREFUSED");
      return {
        unseen: async () => [1],
        envelopes: async function* () {
          yield { uid: 1, sender: "eva@lieferant.example", receiptAttachment: true };
        },
        source: async () => ({ bytes: mail, tooLarge: false }),
        markSeen: async () => {},
        move: async () => {
          if (!stand.zielordner) throw new Error("Der Ordner „Erledigt“ fehlt");
        },
        remove: async () => {},
        close: async () => {},
      };
    });
  }, 60_000);
  afterAll(async () => {
    inbox.setInboxConnectorForTests(null);
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_abruf_stoerungen, inbox_messages, inbox_settings, document_amounts, documents cascade`;
    const zugang = { host: "imap.example.com", port: 993, secure: true, username: "belege", password: "geheim" };
    await inbox.saveInboxSettings("test-user", { ...zugang, allowedSenders: [], afterFetch: "move", archiveFolder: "Erledigt" });
  });

  it("ist nicht gestört, wenn sich eine abgeholte Mail nur nicht verschieben lässt", async () => {
    expect(await inbox.fetchInbox("test-user")).toMatchObject({ documents: 1 });
    expect((await sql`select last_error from inbox_settings`)[0]!.last_error).toContain("Erledigt");
    expect(await stoerung.abrufGestoertSeit(1)).toBeNull();
  });

  it("ist gestört, solange der Server nicht antwortet, und nach einem gelungenen Abruf nicht mehr", async () => {
    stand.erreichbar = false;
    await expect(inbox.fetchInbox("test-user")).rejects.toThrow("Abruf fehlgeschlagen");
    expect(await stoerung.abrufGestoertSeit(1)).toBeInstanceOf(Date);
    // Ein zweites Mal erst nach einer halben Stunde
    await expect(inbox.fetchInbox("test-user")).rejects.toThrow("Abruf fehlgeschlagen");
    expect(await stoerung.abrufGestoertSeit(2)).toBeNull();
    stand.erreichbar = true;
    await inbox.fetchInbox("test-user");
    expect(await stoerung.abrufGestoertSeit(1)).toBeNull();
  });
});

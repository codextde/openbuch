import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

const DIESES_JAHR = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" }).slice(0, 4));

describe.skipIf(!testDatabaseUrl)("Aufbewahrung gesendeter E-Mails (Postgres)", () => {
  let sql: postgres.Sql;
  let mail: typeof import("../index.ts");
  let speicher: typeof import("../../../storage.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    mail = await import("../index.ts");
    speicher = await import("../../../storage.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_mail_content_files, openbuch_mail_contents, openbuch_mail_files, mail_log cascade`;
  });

  async function gesendet(am: string, text: string, anhang: string) {
    const [body, datei] = [await speicher.storeFile(Buffer.from(text)), await speicher.storeFile(Buffer.from(anhang))];
    const [{ id }] = (await sql`insert into mail_log (kind, recipient, subject, ok, created_at)
      values ('rechnung', 'kunde@example.com', ${text}, true, ${am}) returning id`) as unknown as [{ id: string }];
    await sql`insert into openbuch_mail_contents (id, body_sha256) values (${id}, ${body})`;
    await sql`insert into openbuch_mail_content_files (mail_id, position, filename, mime_type, sha256, size, herkunft)
      values (${id}, 1, 'Anhang.pdf', 'application/pdf', ${datei}, ${anhang.length}, 'beleg')`;
    return { id, body, datei };
  }

  it("schlägt nach sechs vollen Jahren das Löschen vor und löscht nur auf Klick, höchstens bis zum angezeigten Jahr", async () => {
    const laeuft = await gesendet(`${DIESES_JAHR - 6}-01-02T10:00:00Z`, "Läuft noch", "Gemeinsam");
    expect(await mail.abgelaufeneMails()).toBeNull();

    const alt = await gesendet(`${DIESES_JAHR - 8}-06-01T10:00:00Z`, "Alt", "Nur alt");
    // 23:30 Uhr UTC am 31.12. ist in Berlin schon das nächste Jahr
    const knapp = await gesendet(`${DIESES_JAHR - 8}-12-31T23:30:00Z`, "Knapp", "Gemeinsam");
    expect(await mail.abgelaufeneMails()).toEqual({ anzahl: 2, bis: DIESES_JAHR - 7 });

    expect(await mail.loescheAbgelaufeneMails("max", DIESES_JAHR - 8)).toBe(1);
    expect(await mail.gesendeteMail(alt.id)).toBeNull();
    expect(await mail.gesendeteMail(knapp.id)).toMatchObject({ body: "Knapp" });
    expect(await mail.loescheAbgelaufeneMails("max", DIESES_JAHR)).toBe(1);
    expect(await mail.abgelaufeneMails()).toBeNull();

    // Wann was an wen ging, bleibt; eine Datei nur, solange noch eine E-Mail sie braucht
    expect(await sql`select 1 from mail_log`).toHaveLength(3);
    for (const weg of [alt.body, alt.datei, knapp.body]) expect(await speicher.fileSize(weg)).toBeNull();
    for (const da of [laeuft.body, laeuft.datei]) expect(await speicher.fileSize(da)).not.toBeNull();
    const protokoll = await sql`select actor, old_value::text as zeile from audit_log where table_name = 'openbuch_mail_contents' and action = 'DELETE'`;
    expect(protokoll).toHaveLength(2);
    expect(protokoll[0]).toMatchObject({ actor: "max", zeile: expect.not.stringContaining("Alt") });
  });

  it("lässt die Datenbank vor Ablauf der Frist nichts löschen oder ändern", async () => {
    const { id } = await gesendet(`${DIESES_JAHR - 6}-01-02T10:00:00Z`, "Läuft noch", "Anhang");
    const alt = await gesendet(`${DIESES_JAHR - 9}-01-02T10:00:00Z`, "Alt", "Anhang");
    const frist = /vor Ablauf der Aufbewahrungsfrist/;
    await expect(sql`delete from openbuch_mail_content_files where mail_id = ${id}`).rejects.toThrow(frist);
    await expect(sql`update openbuch_mail_contents set ungewiss = true where id = ${id}`).rejects.toThrow(frist);
    await expect(sql`update openbuch_mail_contents set ungewiss = true where id = ${alt.id}`).rejects.toThrow(frist);
    expect(await mail.loescheAbgelaufeneMails("max", DIESES_JAHR)).toBe(1);
    expect(await mail.gesendeteMail(id)).toMatchObject({ body: "Läuft noch", dateien: [{ filename: "Anhang.pdf" }] });
  });
});

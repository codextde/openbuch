import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Empfänger von Geschenken und freiwilligen Leistungen: Summe je Person im Zeitraum der Freigrenze. Namen und Beträge erfunden. */

describe.skipIf(!testDatabaseUrl)("Empfänger am Beleg (Postgres)", () => {
  let documents: typeof import("./documents.ts");
  let belege: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    belege = await import("./index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate seals, audit_log, audit_chain, document_cancellations, journal_lines, journal_entries, document_splits, document_amounts, documents, vat_returns, year_closings, company cascade`;
    await firma(1);
  });

  const firma = (beginn: number) => sql`
    insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, einkunftsart, taetigkeit, rechtsform, wirtschaftsjahr_beginn)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03', 'gewerbe', 'Tischlerei', 'einzelunternehmen', ${beginn})`;

  let nummer = 0;
  async function beleg(category: string, documentDate: string, net = 30_00) {
    nummer += 1;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 9, nummer % 256, 3]),
      filename: "beleg.jpg",
    });
    await documents.updateDocument(actor, id, {
      supplierName: `Händler ${nummer}`,
      supplierUstId: "",
      invoiceNumber: `R-${nummer}`,
      documentDate,
      dueDate: null,
      payment: "privat",
      note: "",
      reverseCharge: null,
      asset: null,
      amounts: [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }],
      positions: [{ category, taxRate: 1900, net, ownAccountId: null, kost1Id: null, kost2Id: null, parentId: null }],
    } as never);
    return id;
  }
  const eintragen = (documentId: string, art: "geschenk" | "mitarbeiter", empfaenger: string, betrag: number) =>
    belege.zuwendungEintragen(actor, { documentId, art, empfaenger, betrag });
  const zeilen = async (id: string) => (await belege.zuwendungenDesBelegs(id)).zeilen;

  it("Geschenke: zählt je Person im Wirtschaftsjahr, gleich in welcher Schreibweise", async () => {
    const [mai, juni, vorjahr] = [await beleg("geschenke", "2026-05-04"), await beleg("geschenke", "2026-06-10"), await beleg("geschenke", "2025-12-30")];
    await eintragen(vorjahr, "geschenk", "Erika Muster", 40_00);
    await eintragen(mai, "geschenk", "Erika Muster", 30_00);
    expect(await zeilen(mai)).toMatchObject([{ zusammen: 30_00, grenze: 50_00, weitere: [] }]);
    await eintragen(juni, "geschenk", "  erika  muster ", 25_00);
    expect(await zeilen(juni)).toMatchObject([
      { empfaenger: "erika muster", betrag: 25_00, zusammen: 55_00, grenze: 50_00, weitere: [{ documentId: mai, abgezogen: true, datum: "2026-05-04" }] },
    ]);
    // Derselbe Name ein zweites Mal am Beleg wäre doppelt gezählt
    await expect(eintragen(juni, "geschenk", "Erika Muster", 1_00)).rejects.toThrow(/steht schon in der Liste/);
  });

  it("Geschenke im abweichenden Wirtschaftsjahr", async () => {
    await sql`delete from company`;
    await firma(7);
    const [juni, juli] = [await beleg("geschenke", "2026-06-30"), await beleg("geschenkeNichtAbziehbar", "2026-07-01")];
    await eintragen(juni, "geschenk", "Erika Muster", 30_00);
    await eintragen(juli, "geschenk", "Erika Muster", 30_00);
    expect(await zeilen(juli)).toMatchObject([{ zusammen: 30_00, weitere: [] }]);
    expect((await belege.zuwendungenDesBelegs(juli)).arten.geschenk).toMatchObject({ zeitraum: "2026/27", namen: ["Erika Muster"] });
  });

  it("Leistungen an Mitarbeiter: zählt je Kalendermonat, getrennt von Geschenken", async () => {
    const [anfang, ende, danach] = [
      await beleg("personalFreiwillig", "2026-03-01"),
      await beleg("personalFreiwillig", "2026-03-31"),
      await beleg("personalFreiwillig", "2026-04-01"),
    ];
    for (const id of [anfang, ende, danach]) await eintragen(id, "mitarbeiter", "Max Beispiel", 30_00);
    expect(await zeilen(ende)).toMatchObject([{ art: "mitarbeiter", zusammen: 60_00, grenze: 50_00, weitere: [{ documentId: anfang }] }]);
    expect(await zeilen(danach)).toMatchObject([{ zusammen: 30_00 }]);
    expect((await belege.zuwendungenDesBelegs(ende)).arten.mitarbeiter.zeitraum).toBe("März 2026");
  });

  it("Ein Storno zählt nicht mehr, „Neu erfassen“ nimmt die Empfänger mit; der Beleg mit anderer Kategorie zählt nicht", async () => {
    const [alt, anderer] = [await beleg("geschenke", "2026-05-04"), await beleg("geschenke", "2026-05-05")];
    await eintragen(alt, "geschenk", "Erika Muster", 30_00);
    await documents.bookDocument(actor, alt);
    // Auch am gebuchten Beleg lassen sich Empfänger ergänzen
    await eintragen(alt, "geschenk", "Max Beispiel", 5_00);
    await eintragen(anderer, "geschenk", "Erika Muster", 30_00);
    const { cancelDocument, reenterDocument } = await import("./cancellation.ts");
    await cancelDocument(actor, alt, { reason: "Falsche Kategorie", allocationIds: [] }, "2026-06-01");
    expect(await zeilen(anderer)).toMatchObject([{ zusammen: 30_00, weitere: [] }]);
    await expect(eintragen(alt, "geschenk", "Neu", 1_00)).rejects.toThrow(/storniert/);

    const neu = await reenterDocument(actor, alt);
    expect((await zeilen(neu)).map((z) => [z.empfaenger, z.betrag])).toEqual([
      ["Erika Muster", 30_00],
      ["Max Beispiel", 5_00],
    ]);
    expect(await zeilen(anderer)).toMatchObject([{ zusammen: 60_00 }]);
    await sql`update document_splits set category = 'werbung' where document_id = ${neu}`;
    expect(await zeilen(anderer)).toMatchObject([{ zusammen: 30_00 }]);
  });

  it("Entfernen steht im Audit-Log; ein gelöschter Entwurf nimmt seine Empfänger mit", async () => {
    const id = await beleg("geschenke", "2026-05-04");
    await eintragen(id, "geschenk", "Erika Muster", 30_00);
    const [zeile] = await zeilen(id);
    await belege.zuwendungEntfernen(actor, zeile!.id);
    await belege.zuwendungEntfernen(actor, zeile!.id);
    expect(await zeilen(id)).toEqual([]);
    expect(await sql`select action from audit_log where table_name = 'openbuch_zuwendungen' order by id`).toMatchObject([
      { action: "INSERT" },
      { action: "DELETE" },
    ]);
    await eintragen(id, "geschenk", "Erika Muster", 30_00);
    await belege.deleteDocument(actor, id);
    expect(await sql`select id from openbuch_zuwendungen`).toHaveLength(0);
  });
});

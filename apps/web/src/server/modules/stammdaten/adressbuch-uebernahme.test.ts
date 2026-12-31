import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leseVcard } from "../../../openbuch/kontakte/adresskarte.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const karte = (...zeilen: string[]) => ["BEGIN:VCARD", "VERSION:3.0", ...zeilen, "END:VCARD", ""].join("\r\n");

describe.skipIf(!testDatabaseUrl)("Kontakte aus dem Telefonbuch übernehmen (Postgres)", () => {
  let sql: postgres.Sql;
  let stammdaten: typeof import("./index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    stammdaten = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate contacts, contact_persons cascade`;
  });

  const uebernehmen = (text: string, rolle: "kunde" | "lieferant" = "kunde") =>
    stammdaten.uebernehmeAdresskarten("test", stammdaten.uebernahmeSchema.parse({ karten: leseVcard(text), rolle }));

  it("legt Personen einer Firma als Ansprechpartner an einem Kontakt an, Privatpersonen einzeln", async () => {
    const stand = await uebernehmen(
      karte("N:Muster;Erika;;;", "FN:Erika Muster", "ORG:Muster GmbH", "TITLE:Einkauf", "EMAIL:erika@muster.example", "TEL;TYPE=CELL:+49 171 1234567") +
        karte("N:Muster;Max;;;", "FN:Max Muster", "ORG:muster  gmbh", "ADR:;;Weg 1;Berlin;;10115;Deutschland") +
        karte("N:Beispiel;Lena;;;", "FN:Lena Beispiel", "EMAIL:keine-adresse", "EMAIL:lena@beispiel.example", "TEL;TYPE=HOME:030 1234567", "TEL:n/a"),
    );
    expect(stand).toEqual({ kontakte: 2, personen: 2 });
    const kontakte = await sql`select id, name, strasse, ort, land, email, telefon, is_customer, is_supplier from contacts order by name`;
    expect(kontakte).toMatchObject([
      { name: "Lena Beispiel", email: "lena@beispiel.example", land: "DE", is_customer: true, is_supplier: false },
      { name: "muster  gmbh", strasse: "Weg 1", ort: "Berlin", email: "" },
    ]);
    expect(kontakte[0]!.telefon).toContain("1234567");
    const personen = await sql`select name, email, telefon, funktion from contact_persons where contact_id = ${kontakte[1]!.id} order by name`;
    expect(personen).toMatchObject([
      { name: "Erika Muster", email: "erika@muster.example", funktion: "Einkauf" },
      { name: "Max Muster", email: "" },
    ]);
    expect(await sql`select 1 from audit_log where table_name = 'contacts' and actor = 'test' and row_id = ${kontakte[0]!.id}`).toHaveLength(1);
  });

  it("erkennt vorhandene Kontakte am Namen und an der E-Mail-Adresse, archivierte nicht", async () => {
    await uebernehmen(karte("FN:Lena Beispiel", "EMAIL:lena@beispiel.example") + karte("FN:Alt Archiviert"), "lieferant");
    await sql`update contacts set archived_at = now() where name = 'Alt Archiviert'`;
    const treffer = await stammdaten.vorhandeneKontakte([
      { name: "LENA  beispiel", emails: [] },
      { name: "Büro", emails: ["Lena@Beispiel.example"] },
      { name: "Alt Archiviert", emails: [] },
      { name: "Neu", emails: ["neu@beispiel.example"] },
    ]);
    expect(treffer.map((kontakt) => kontakt?.name ?? null)).toEqual(["Lena Beispiel", "Lena Beispiel", null, null]);
  });

  it("legt bei einem Fehler keinen der Kontakte an", async () => {
    const gut = leseVcard(karte("FN:Lena Beispiel"))[0]!;
    await expect(stammdaten.uebernehmeAdresskarten("test", { karten: [gut, { ...gut, nachname: "Zwei", land: "D" }], rolle: "kunde" })).rejects.toThrow(
      "Lena Zwei: Ländercode",
    );
    expect(await sql`select 1 from contacts`).toHaveLength(0);
  });
});

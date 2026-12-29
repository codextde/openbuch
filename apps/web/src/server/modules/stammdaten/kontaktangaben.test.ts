import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Name in Teilen, Steuernummer und GLN am Kontakt und an der Person. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Zusätzliche Angaben am Kontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let stammdaten: typeof import("./index.ts");
  let doc: typeof import("../rechnungen/invoice-document.ts");
  const actor = "test-user";
  const input = (extra: Record<string, unknown> = {}) => ({
    kundennummer: "10001",
    name: "Neu",
    strasse: "Ahornweg 2",
    plz: "50667",
    ort: "Köln",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    ...extra,
  });
  const lena = { anrede: "Frau", titel: "Dr.", vorname: "Lena", nachname: "Fischer" };

  beforeAll(async () => {
    sql = await setupTestDb();
    stammdaten = await import("./index.ts");
    doc = await import("../rechnungen/invoice-document.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_persons, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
  });

  it("bildet den Namen aus den Teilen, behält ungenannte Angaben und druckt sie auf den Beleg", async () => {
    const { id } = await stammdaten.createContact(actor, input({ person: lena, steuernummer: "13/345/67890", gln: "43 99901 00000 1" }));
    const { contact } = (await stammdaten.getContact(id))!;
    expect(contact).toMatchObject({ name: "Dr. Lena Fischer", person: lena, steuernummer: "13/345/67890", gln: "4399901000001" });
    expect(doc.buyerFrom(contact)).toMatchObject({ name: "Dr. Lena Fischer", person: lena, gln: "4399901000001" });

    await stammdaten.updateContact(actor, id, input({ name: "Dr. Lena Fischer", ort: "Bonn" }));
    expect((await stammdaten.getContact(id))!.contact).toMatchObject({ ort: "Bonn", person: lena, gln: "4399901000001" });
    // Ein anderer Name ohne Teile, etwa aus dem Adressbuch, nimmt sie weg
    await stammdaten.updateContact(actor, id, input({ name: "Fischer Consulting GmbH" }));
    expect((await stammdaten.getContact(id))!.contact).toMatchObject({ name: "Fischer Consulting GmbH", person: null, steuernummer: "13/345/67890" });
  });

  it("lehnt eine GLN mit falscher Prüfziffer ab", async () => {
    await expect(stammdaten.createContact(actor, input({ name: "Nordwerk GmbH", gln: "4399901000008" }))).rejects.toThrow("Prüfziffer");
    expect(await sql`select 1 from contacts`).toHaveLength(0);
  });

  it("führt Anrede und Titel auch bei Ansprechpartnern und liefert sie dem Beleg", async () => {
    const { id } = await stammdaten.createContact(actor, input({ name: "Nordwerk GmbH" }));
    const personId = await stammdaten.createContactPerson(actor, id, { name: "Neu", email: "", telefon: "", person: { ...lena, titel: "" } });
    expect(await stammdaten.listContactPersons(id)).toMatchObject([{ name: "Lena Fischer", person: { anrede: "Frau", nachname: "Fischer" } }]);
    const { db } = await import("../../db/index.ts");
    expect(await stammdaten.ansprechpartnerSnapshot(db, personId)).toMatchObject({ name: "Lena Fischer", person: { anrede: "Frau" } });
    await stammdaten.updateContactPerson(actor, personId, { name: "Lena Berg", email: "", telefon: "" });
    expect(await stammdaten.listContactPersons(id)).toMatchObject([{ name: "Lena Berg", person: null }]);
  });
});

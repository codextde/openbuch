import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* Eine ohne PDF übernommene Ausgangsrechnung (#4203): Kundenportal und DATEV-Belegpaket geben die Originaldatei heraus, Byte für Byte */
describe.skipIf(!testDatabaseUrl)("XML als Original einer übernommenen Rechnung (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungId = "";
  const actor = "test-user";
  const xml = readFileSync(new URL("../../../test-fixtures/erechnung/cii-prefixes.xml", import.meta.url), "utf8");
  // Als ISO-8859-1 geschrieben und so angegeben: Der gespeicherte Text ergäbe andere Bytes
  const original = new Uint8Array(Buffer.from(xml.replace(/^<\?xml[^>]*\?>\s*/, '<?xml version="1.0" encoding="ISO-8859-1"?>\n'), "latin1"));

  beforeAll(async () => {
    sql = await setupTestDb();
    const foreign = await import("../rechnungen/fremdrechnung.ts");
    const contacts = await import("../stammdaten/contacts.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03')`;
    const kunde = await contacts.createContact(actor, {
      ...{ kundennummer: "", name: "Bäckerei Kranz", strasse: "Marktplatz 3", plz: "93047", ort: "Regensburg", land: "DE" },
      ...{ email: "", ustId: "", iban: "", leitwegId: "", defaultFormat: null },
    });
    const datei = { bytes: original, filename: "rechnung.xml", mimeType: "application/xml" };
    const { number, issueDate, dueDate, serviceFrom, serviceTo, taxTreatment, taxes } = await foreign.foreignInvoiceProposal(datei);
    const angaben = { number, issueDate, dueDate, serviceFrom, serviceTo, taxTreatment, taxes, contactId: kunde.id };
    rechnungId = (await foreign.adoptForeignInvoiceFile(actor, angaben, datei, kleinunternehmerStand)).id;
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("zeigt das Kundenportal ohne PDF, mit der Originaldatei zum Herunterladen", async () => {
    const { ladeBeleg } = await import("./beleg.ts");
    const { dateien } = (await ladeBeleg({ kind: "rechnung", id: rechnungId }))!;
    expect(dateien.map((d) => d.art)).toEqual(["xml"]);
    const datei = await dateien[0]!.laden();
    expect(Buffer.from(datei!.bytes).equals(original)).toBe(true);
  });

  it("legt das DATEV-Belegpaket als XML bei", async () => {
    const { paketBelege } = await import("../archiv/datev-belegpaket-quellen.ts");
    const [{ year }] = (await sql`select extract(year from issue_date)::int as year from invoices where id = ${rechnungId}`) as [{ year: number }];
    const beleg = (await paketBelege({ year, modus: "vorschlag" })).find((b) => b.id === rechnungId)!;
    expect(beleg.dateien.map((d) => [d.endung, d.bytes])).toEqual([["xml", original.length]]);
    expect(Buffer.from((await beleg.dateien[0]!.laden())!).equals(original)).toBe(true);
  });
});

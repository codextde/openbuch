import { buildEInvoice } from "@haben/dokumente";
import { sampleDocument } from "@haben/dokumente/samples";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfText } from "../rechnungen/test-pdf-text.ts";
import { sammelkontaktStand } from "../rechnungen/test-sammelkontakt-stand.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

const actor = "test-user";
const heute = "2026-10-28";
const jahr = { von: "2026-01-01", bis: "2026-12-31" };
const erika = { name: "Erika Muster", strasse: "Gartenweg 5", plz: "80331", ort: "München", land: "DE", email: "erika@example.com" };
const paul = { ...erika, name: "Paul Beispiel", email: "paul@example.com" };

/** Hinter einem Sammelkontakt stehen mehrere Kunden (#4484): Jeder bestätigt nur seinen eigenen Saldo. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Saldenbestätigung am Sammelkontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let fremd: typeof import("../rechnungen/fremdrechnung.ts");
  let konten: typeof import("./index.ts");
  let contactId: string;
  let nummer = 0;

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    fremd = await import("../rechnungen/fremdrechnung.ts");
    konten = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    contactId = await sammelkontaktStand(sql, actor, { kontenrahmen: "SKR03", versteuerung: "ist" });
  });

  async function rechnung(empfaenger: Partial<typeof erika> & { name: string }, net = 4_193, tax = 797) {
    nummer += 1;
    const angaben = {
      number: `WS-${nummer}`,
      issueDate: "2026-10-02",
      dueDate: "2026-10-16",
      contactId,
      taxes: [{ rate: 1900 as const, net, tax }],
      empfaenger,
    };
    return (await fremd.adoptForeignInvoice(actor, angaben, new TextEncoder().encode(`%PDF-1.7\n% ${nummer}\n`), kleinunternehmerStand)).id;
  }
  const empfaenger = async () =>
    (await konten.kontaktkonto(contactId, "kunde", jahr, heute))!.empfaenger?.map(({ name, saldo, offen, problem }) => [name, saldo, offen.length, problem]);
  const bestaetigung = (rechnungId?: string, seite: "kunde" | "lieferant" = "kunde") =>
    konten.kontoDatei(contactId, seite, jahr, "saldenbestaetigung", heute, rechnungId);

  it("gibt es nur je Empfänger, mit seinem Saldo und an seine Anschrift", async () => {
    const erste = await rechnung(erika);
    const zweite = await rechnung({ ...erika, name: "erika  muster" }, 1_000, 190);
    const andere = await rechnung(paul);
    expect(await bestaetigung()).toBeNull();
    expect(await bestaetigung(erste, "lieferant")).toBeNull();
    expect(await empfaenger()).toEqual([
      ["Erika Muster", 6_180, 2, null],
      ["Paul Beispiel", 4_990, 1, null],
    ]);
    for (const id of [erste, zweite]) expect((await bestaetigung(id))?.filename).toBe("Saldenbestaetigung-2026-10-28-Erika-Muster.pdf");
    // Der Auszug für die eigenen Bücher zeigt weiter alle
    expect((await konten.kontoDatei(contactId, "kunde", jahr, "csv", heute))?.filename).toMatch(/Webshop-Kunden\.csv$/);
    const brief = await bestaetigung(andere);
    expect(brief?.filename).toBe("Saldenbestaetigung-2026-10-28-Paul-Beispiel.pdf");
    const text = pdfText(brief?.art === "pdf" ? brief.pdf : new Uint8Array());
    if (text === null) return; // ohne pdftotext
    expect(text).toMatch(/Paul Beispiel\s+Gartenweg 5\s+80331 München/);
    expect(text).toContain(`WS-${nummer}`);
    expect(text).not.toMatch(/Erika Muster\b|Webshop/);
    expect(text).not.toContain(`WS-${nummer - 1}`);
  }, 30_000);

  it("nennt den Grund, wenn die Anschrift für einen Brief nicht reicht", async () => {
    const id = await rechnung({ ...erika, plz: "" });
    expect(await empfaenger()).toEqual([["Erika Muster", 4_990, 1, expect.stringMatching(/fehlt die vollständige Anschrift/)]]);
    expect(await bestaetigung(id)).toBeNull();
  });

  it("liest den Empfänger älterer Rechnungen aus der E-Rechnung und trennt auch nach dem Haken am Kontakt weiter", async () => {
    const id = await rechnung(erika);
    const { xml } = await buildEInvoice({ ...sampleDocument({ number: "WS-1", buyer: paul }), format: "zugferd" });
    await ohneTrigger(sql, (tx) => tx`update invoices set buyer = buyer - 'empfaenger', xml = ${xml} where id = ${id}`);
    expect(await empfaenger()).toEqual([["Paul Beispiel", 4_990, 1, null]]);
    const neue = await rechnung(erika);
    await sql`update contacts set is_sammelkontakt = false where id = ${contactId}`;
    expect((await bestaetigung(neue))?.filename).toMatch(/Erika-Muster/);
    expect(await bestaetigung()).toBeNull();
  });
});

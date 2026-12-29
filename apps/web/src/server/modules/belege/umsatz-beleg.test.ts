import { beforeEach, describe, expect, it } from "vitest";
import { actor, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { textPdf } from "./test-text-pdf.ts";
import { eigenbelegSchema, eigenbelegZumUmsatz, ladeBelegZumUmsatz, offeneBelegeZumUmsatz } from "./umsatz-beleg.ts";

/** Beleg vom Bankumsatz aus anlegen. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Beleg zum Bankumsatz (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const user = { id: actor, name: "Erika Muster" };
  const beleg = async (id: string) => (await u.sql`select * from documents where id = ${id}`)[0]!;
  const eigen = (transactionId: string, mehr = {}) =>
    eigenbelegZumUmsatz(
      user,
      eigenbelegSchema.parse({ transactionId, empfaenger: "Parkhaus Mitte", wofuer: "Parken", grund: "Automat ohne Beleg", kategorie: "fahrtkosten", ...mehr }),
    );

  beforeEach(async () => {
    await u.sql`delete from documents where locked_at is null`;
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
  });

  it("füllt einen Beleg, den niemand ausliest, aus dem Umsatz vor; danach passt der Umsatz zum Beleg", async () => {
    const contacts = await import("../stammdaten/index.ts");
    const kontakt = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Papierhandel Beispiel GmbH",
      strasse: "Weg 1",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "DE02120300000000202051",
      leitwegId: "",
      defaultFormat: null,
      isSupplier: true,
    });
    const id = await umsatzMit(u, { betrag: -12_345, name: "PAPIERHANDEL BSP", iban: "DE02120300000000202051" });
    const { id: documentId, duplicate } = await ladeBelegZumUmsatz(actor, id, { bytes: textPdf(["Quittung ohne lesbare Felder"]), filename: "quittung.pdf" });
    expect(duplicate).toBe(false);
    expect(await beleg(documentId)).toMatchObject({
      supplier_name: "Papierhandel Beispiel GmbH",
      supplier_contact_id: kontakt.id,
      document_date: "2026-10-01",
      status: "neu",
    });
    expect(Number((await beleg(documentId)).gross)).toBe(12_345);
    expect(await offeneBelegeZumUmsatz(id)).toEqual([expect.objectContaining({ id: documentId, filename: "quittung.pdf" })]);
  });

  it("lehnt Eingänge, zugeordnete Umsätze und schon gebuchte Dateien ab", async () => {
    await expect(ladeBelegZumUmsatz(actor, await umsatz(u, 1_000), { bytes: textPdf(["A"]), filename: "a.pdf" })).rejects.toThrow(/Eingang/);
    const id = await umsatz(u, -450, "2026-10-01", "Parkhaus");
    const { id: documentId } = await eigen(id);
    await expect(ladeBelegZumUmsatz(actor, id, { bytes: textPdf(["B"]), filename: "b.pdf" })).rejects.toThrow(/schon zugeordnet/);
    expect((await beleg(documentId)).status).toBe("gebucht");
  });

  it.each(["SKR03", "SKR04"] as const)("%s: Eigenbeleg bucht ohne Vorsteuer und ordnet den Umsatz gleich zu", async (kontenrahmen) => {
    await firma(u, { kontenrahmen, versteuerung: "soll" });
    const id = await umsatz(u, -450, "2026-10-01", "Parkhaus");
    const { id: documentId } = await eigen(id);
    expect(await beleg(documentId)).toMatchObject({ status: "gebucht", supplier_name: "Parkhaus Mitte", mime_type: "application/pdf" });
    expect(await u.sql`select amount::int as amount, document_id from allocations`).toEqual([{ amount: -450, document_id: documentId }]);
    const salden = await u.sql<{ account: string; saldo: number }[]>`
      select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by saldo`;
    expect(salden).toHaveLength(2);
    expect(salden[0]).toEqual({ account: kontenrahmen === "SKR03" ? "1200" : "1800", saldo: -450 });
    expect(salden[1]!.saldo).toBe(450);
  });

  it("scheitert das Buchen, bleibt kein Eigenbeleg liegen", async () => {
    const id = await umsatz(u, -450, "2025-10-01", "Parkhaus");
    await u.sql`insert into year_closings (year) values (2025)`;
    await expect(eigen(id)).rejects.toThrow(/2025/);
    expect(await u.sql`select id from documents`).toHaveLength(0);
    expect(await u.sql`select id from allocations`).toHaveLength(0);
  });
});

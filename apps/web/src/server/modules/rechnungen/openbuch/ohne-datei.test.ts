import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { EinnahmeInput } from "./einnahme.ts";

/* Einnahmen, Minderungen und Ausgaben ohne Datei, private Zahlungen und Dateien an Buchungen von Hand */

describe.skipIf(!testDatabaseUrl)("Ohne Datei erfassen (Postgres)", () => {
  let rechnungen: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let belege: typeof import("../../belege/index.ts");
  let buchhaltung: typeof import("../../buchhaltung/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let archiv: typeof import("../../archiv/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    belege = await import("../../belege/index.ts");
    buchhaltung = await import("../../buchhaltung/index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
    archiv = await import("../../archiv/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "soll", rechtsform = "einzelunternehmen") {
    await leeren(sql)`truncate openbuch_buchung_dateien, bank_manual_entries, bank_neutralizations, allocations, bank_transactions, bank_imports, bank_accounts,
      vat_returns, journal_lines, journal_entries, document_splits, document_amounts, documents, invoice_lines, invoices, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen}, ${rechtsform})`;
  }
  beforeEach(() => reset());

  /** Buchungssätze in der Reihenfolge des Journals: „1400 S 11900“ */
  async function journal() {
    const zeilen = await sql`select e.description, l.account, l.debit, l.credit from journal_entries e join journal_lines l on l.entry_id = e.id
      order by e.created_at, l.id`;
    return zeilen.map((z) => `${z.account} ${z.debit > 0 ? `S ${z.debit}` : `H ${z.credit}`}`);
  }

  const einnahme = (angaben: Partial<EinnahmeInput> = {}) =>
    rechnungen.einnahmeErfassen(
      actor,
      "Daniela Beispiel",
      {
        art: "einnahme",
        kontaktId: null,
        datum: "2026-05-04",
        wofuer: "Verkauf auf dem Markt",
        behandlung: "regulaer",
        betraege: [
          { satz: 1900, brutto: 119_00 },
          { satz: 700, brutto: 107_00 },
        ],
        ...angaben,
      },
      null,
      auswertungen.kleinunternehmerStand,
    );

  it.each([
    ["SKR03", ["1400 S 22600", "8400 H 10000", "8300 H 10000", "1776 H 1900", "1771 H 700"]],
    ["SKR04", ["1200 S 22600", "4400 H 10000", "4300 H 10000", "3806 H 1900", "3801 H 700"]],
  ] as const)("bucht eine Einnahme mit zwei Sätzen als Forderung (%s, soll)", async (kontenrahmen, erwartet) => {
    await reset(kontenrahmen);
    const { id, nummer } = await einnahme();
    expect(nummer).toBe("EIN-2026-0001");
    expect((await journal()).sort()).toEqual([...erwartet].sort());
    const [rechnung] =
      await sql`select i.gross, i.external_source, c.name, i.pdf_sha256 from invoices i join contacts c on c.id = i.contact_id where i.id = ${id}`;
    expect(rechnung).toMatchObject({ gross: 226_00, name: "Diverse Kunden" });
    expect(rechnung!.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await einnahme()).nummer).toBe("EIN-2026-0002");
    expect(await sql`select count(*)::int as n from contacts`).toEqual([{ n: 1 }]);
  });

  it("bucht die Umsatzsteuer bei Ist erst mit der Zahlung und nimmt sie auch privat an", async () => {
    await reset("SKR03", "ist");
    const { id } = await einnahme({ betraege: [{ satz: 1900, brutto: 119_00 }] });
    const vorher = await journal();
    expect(vorher).not.toContain("1776 H 1900");
    const zahlung = { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-06", betrag: 119_00 };
    await bank.privatZahlen(actor, zahlung);
    // Derselbe Klick zweimal
    await bank.privatZahlen(actor, zahlung);
    const danach = (await journal()).slice(vorher.length);
    expect(danach).toContain("1800 S 11900");
    expect(danach.filter((z) => z === "1776 H 1900")).toHaveLength(1);
    expect(await bank.offenerBeleg(id)).toBeNull();
    await expect(bank.privatZahlen(actor, { ...zahlung, id: crypto.randomUUID() })).rejects.toThrow("nicht offen");
  });

  it("nimmt Teilbeträge, aber nicht mehr als offen ist", async () => {
    const { id } = await einnahme({ betraege: [{ satz: 1900, brutto: 119_00 }] });
    await bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-06", betrag: 19_00 });
    expect(await bank.offenerBeleg(id)).toMatchObject({ offen: 100_00 });
    await expect(bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-06", betrag: 100_01 })).rejects.toThrow("höher");
  });

  it("bucht in der GmbH eine private Zahlung über das Verrechnungskonto", async () => {
    await reset("SKR04", "soll", "gmbh");
    const { id } = await einnahme({ betraege: [{ satz: 1900, brutto: 119_00 }] });
    const vorher = (await journal()).length;
    await bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-06", betrag: 119_00 });
    const danach = (await journal()).slice(vorher);
    expect(danach).toContain("1200 H 11900");
    expect(danach.some((z) => z.startsWith("2100"))).toBe(false);
  });

  it("mindert eine Einnahme ohne E-Rechnung und zahlt privat zurück", async () => {
    const { id } = await einnahme({ betraege: [{ satz: 1900, brutto: 119_00 }] });
    await bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-06", betrag: 119_00 });
    const vorher = (await journal()).length;
    const minderung = await einnahme({ art: "minderung", bezugId: id, datum: "2026-05-20", wofuer: "Rücknahme", betraege: [{ satz: 1900, brutto: 11_90 }] });
    expect(minderung.nummer).toBe("MIN-2026-0001");
    expect((await journal()).slice(vorher)).toEqual(expect.arrayContaining(["8400 S 1000", "1776 S 190", "1400 H 1190"]));
    expect(await bank.offenerBeleg(minderung.id)).toMatchObject({ offen: -11_90 });
    await bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: minderung.id, datum: "2026-05-21", betrag: 11_90 });
    expect(await bank.offenerBeleg(minderung.id)).toBeNull();
    const zuViel = einnahme({ art: "minderung", bezugId: id, datum: "2026-05-20", wofuer: "Rücknahme", betraege: [{ satz: 1900, brutto: 200_00 }] });
    await expect(zuViel).rejects.toThrow();
  });

  it("mindert den Umsatz ohne Bezug erst mit der Rückzahlung", async () => {
    const { id } = await einnahme({ art: "minderung", wofuer: "Bonus für 2025", betraege: [{ satz: 1900, brutto: 119_00 }] });
    expect(await journal()).not.toContain("1776 S 1900");
    await bank.privatZahlen(actor, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-05-21", betrag: 119_00 });
    expect(await journal()).toContain("1776 S 1900");
  });

  it("nimmt steuerfreie Einnahmen nur zu 0 % und nichts aus der Zukunft", async () => {
    await expect(einnahme({ behandlung: "steuerfrei", vorschrift: "§ 4 Nr. 11 UStG" })).rejects.toThrow("0 %");
    await expect(einnahme({ datum: "2999-01-01" })).rejects.toThrow("Zukunft");
    await einnahme({ behandlung: "steuerfrei", vorschrift: "§ 4 Nr. 11 UStG", betraege: [{ satz: 0, brutto: 50_00 }] });
    expect((await journal()).some((z) => z.startsWith("17"))).toBe(false);
  });

  const ausgabe = {
    datum: "2026-05-04",
    empfaenger: "Parkhaus am Bahnhof",
    wofuer: "Parken beim Kunden",
    warum: "Automat ohne Quittung",
    betrag: 12_00,
    category: "fahrtkosten",
    payment: "privat",
    laden: null,
    buchen: true,
  } as const;

  it("bucht eine Ausgabe ohne Rechnung mit Eigenbeleg und ohne Vorsteuer", async () => {
    const ergebnis = await belege.eigenbelegErfassen(actor, "Daniela Beispiel", ausgabe);
    expect(ergebnis).toMatchObject({ gebucht: true, grund: null });
    const zeilen = await journal();
    expect(zeilen).toHaveLength(2);
    expect(zeilen).toContain("1890 H 1200");
    const [beleg] = await sql`select filename, mime_type, tax, gross, supplier_name from documents where id = ${ergebnis.id}`;
    expect(beleg).toEqual({
      filename: "Eigenbeleg 2026-05-04 Parkhaus am Bahnhof.pdf",
      mime_type: "application/pdf",
      tax: 0,
      gross: 12_00,
      supplier_name: "Parkhaus am Bahnhof",
    });
  });

  it("rechnet geladenen Strom selbst und lässt den Entwurf stehen, wenn sich nicht buchen lässt", async () => {
    const laden = { fahrzeug: "ID.3, R-AB 12", von: "2026-04-01", bis: "2026-04-30", zaehlerAnfang: "", zaehlerEnde: "", kwh: "100", centJeKwh: "32" };
    const { id } = await belege.eigenbelegErfassen(actor, "Daniela Beispiel", { ...ausgabe, betrag: 1, category: "kfzBetrieb", laden });
    expect((await sql`select gross from documents where id = ${id}`)[0]).toEqual({ gross: 32_00 });
    const kasse = await belege.eigenbelegErfassen(actor, "Daniela Beispiel", { ...ausgabe, payment: "kasse" });
    expect(kasse.gebucht).toBe(false);
    expect(kasse.grund).toContain("Kasse");
    expect((await sql`select locked_at from documents where id = ${kasse.id}`)[0]).toEqual({ locked_at: null });
  });

  it("hängt Dateien an eine Buchung von Hand, nur dazu und nur dort", async () => {
    const pdf = (text: string) => ({ bytes: new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`), filename: `${text}.pdf` });
    const buchung = {
      date: "2026-05-04",
      description: "Arbeitsmittel gegen Privat",
      lines: [
        { account: "4980", debit: 50_00, credit: 0 },
        { account: "1890", debit: 0, credit: 50_00 },
      ],
    };
    const id = await buchhaltung.createManualEntry(actor, buchung, "2026-05-05", (tx, entryId) =>
      buchhaltung.buchungDateienAnhaengenIn(tx, entryId, [pdf("Liste")]),
    );
    await buchhaltung.buchungDateienAnhaengen(actor, id, [pdf("Liste"), pdf("Vertrag")]);
    const dateien = await buchhaltung.buchungDateien(id);
    expect(dateien.map((d) => d.filename)).toEqual(["Liste.pdf", "Vertrag.pdf"]);
    expect(await buchhaltung.buchungDateiLaden(dateien[0]!.id)).toMatchObject({ mimeType: "application/pdf" });
    await expect(sql`delete from openbuch_buchung_dateien`).rejects.toThrow();
    const pruefung = await archiv.zeitraumExport("pruefung", { von: "2026-05-01", bis: "2026-05-31", dateien: "1" });
    const zip = unzipSync(new Uint8Array(await new Response((pruefung as { strom: ReadableStream }).strom).arrayBuffer()));
    expect(Object.keys(zip).filter((name) => name.startsWith("buchungen/2026-05-04_"))).toHaveLength(2);
    // Eine unzulässige Datei verhindert auch die Buchung
    const falsch = { bytes: new TextEncoder().encode("hallo"), filename: "notiz.txt" };
    await expect(
      buchhaltung.createManualEntry(actor, buchung, "2026-05-05", (tx, entryId) => buchhaltung.buchungDateienAnhaengenIn(tx, entryId, [falsch])),
    ).rejects.toThrow("notiz.txt");
    expect((await sql`select count(*)::int as n from journal_entries`)[0]).toEqual({ n: 1 });
    await einnahme();
    const [fremd] = await sql`select id from journal_entries where source_type <> 'manuell'`;
    await expect(buchhaltung.buchungDateienAnhaengen(actor, fremd!.id as string, [pdf("X")])).rejects.toThrow("gibt es nicht");
  });
});

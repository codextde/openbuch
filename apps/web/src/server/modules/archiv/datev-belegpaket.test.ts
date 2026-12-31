import { parseDatevBuchungsstapel } from "@haben/import";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

// Keine KI-Auslesung im Test
vi.mock("../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 0xff, 0xd9]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0, 0, 0, 0]);

/** Spalten 20 (Beleglink), 14 (Buchungstext), 40 (USt-IdNr.) und 115 (Leistungsdatum) der Datenzeilen */
function spalten(bytes: Uint8Array) {
  const [kopf, , ...zeilen] = new TextDecoder("windows-1252").decode(bytes).trimEnd().split("\r\n");
  const felder = (zeile: string) => zeile.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((f) => f.replace(/^"|"$/g, "").replaceAll('""', '"'));
  return {
    kopf: felder(kopf!),
    zeilen: zeilen.map(felder).map((f) => ({ konto: f[6], gegenkonto: f[7], text: f[13], link: f[19], ustId: f[39], leistung: f[114], periode: f[115] })),
  };
}

describe.skipIf(!testDatabaseUrl)("DATEV-Stapel mit Belegpaket und Optionen (Postgres)", () => {
  let sql: postgres.Sql;
  let paket: typeof import("./datev-belegpaket.ts");
  let datev: typeof import("../auswertungen/index.ts");
  let documents: typeof import("../belege/documents.ts");
  const actor = "test-user";
  const inhaber = { id: actor, role: "inhaber", festhalten: true } as const;
  const jetzt = new Date("2026-04-05T10:00:00Z");
  // DATEV schreibt GUIDs groß; Stapel und Paket müssen gleich lauten
  const guid = (id: string) => id.toUpperCase();
  const beleg = { rechnung: "", jpeg: "", webp: "", offen: "" };

  async function hochladen(bytes: Uint8Array, filename: string, supplierName: string, documentDate: string, buchen = true) {
    const { id } = await documents.uploadDocument(actor, { bytes, filename });
    const angaben = {
      supplierName,
      supplierUstId: "",
      invoiceNumber: `RE-${documentDate}`,
      documentDate,
      dueDate: null,
      category: "telefon",
      payment: "bank",
      note: "",
    };
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({ ...angaben, category: "telefon", payment: "bank", amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }] }),
    );
    if (buchen) await documents.bookDocument(actor, id);
    return id;
  }

  beforeAll(async () => {
    vi.useFakeTimers({ now: jetzt, toFake: ["Date"] });
    sql = await setupTestDb();
    paket = await import("./datev-belegpaket.ts");
    datev = await import("../auswertungen/index.ts");
    documents = await import("../belege/documents.ts");
    const invoices = await import("../rechnungen/index.ts");
    const contacts = await import("../stammdaten/contacts.ts");
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, datev_berater_nr, datev_mandant_nr)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03', '29098', '55003')`;
    await sql`insert into "user" (id, name, email, role) values (${actor}, 'Max Mustermann', 'max@example.com', 'inhaber') on conflict do nothing`;
    const kunde = await contacts.createContact(actor, {
      ...{ kundennummer: "10001", name: "Nord & Süd B.V.", strasse: "Kade 5", plz: "1011", ort: "Amsterdam", land: "NL" },
      ...{ email: "", ustId: "NL123456789B01", iban: "", leitwegId: "", defaultFormat: null },
    });
    const entwurf = await invoices.createDraft(actor, {
      contactId: kunde.id,
      issueDate: "2026-03-10",
      serviceFrom: "2026-02-01",
      serviceTo: "2026-02-28",
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment: "reverse_charge",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 500_00, taxRate: 0 }],
    });
    beleg.rechnung = (await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand)).id;
    beleg.jpeg = await hochladen(JPEG, "quittung.jpg", "Müller GmbH", "2026-03-12");
    beleg.webp = await hochladen(WEBP, "foto.webp", "Foto Laden", "2026-03-13");
    beleg.offen = await hochladen(new Uint8Array([...JPEG, 9]), "offen.jpg", "Noch Offen", "2026-03-20", false);
  }, 120_000);

  afterAll(async () => {
    vi.useRealTimers();
    await sql?.end();
  });

  const zip = async (wahl: Parameters<typeof paket.datevPaketPlan>[0]) => {
    const plan = await paket.datevPaketPlan(wahl);
    const [teil] = plan.teile;
    const { strom, filename } = await paket.datevPaket({ ...wahl, teil: { von: teil!.von, bis: teil!.bis, stand: plan.stand } }, jetzt);
    const dateien = unzipSync(new Uint8Array(await new Response(strom).arrayBuffer()));
    return { plan, filename, dateien, xml: new TextDecoder().decode(dateien["document.xml"]) };
  };

  it("packt die Bilder zu den Buchungen, jede Datei unverändert und mit derselben GUID wie im Stapel", async () => {
    // Die Rechnung ist nach Soll im Leistungsmonat Februar gebucht
    const wahl = { year: 2026, zeitraum: "q1", modus: "stapel" } as const;
    const { plan, filename, dateien, xml } = await zip(wahl);
    expect(filename).toBe("Belege_2026-Q1.zip");
    expect(plan.belege).toBe(2);
    expect(plan.probleme).toEqual([{ id: beleg.webp, art: "beleg", text: "Beleg RE-2026-03-13: Das Format WEBP nimmt DATEV nicht an." }]);
    const bild = Object.keys(dateien).find((name) => name.endsWith(".jpg"))!;
    expect(dateien[bild]).toEqual(JPEG);
    expect(Object.keys(dateien).some((name) => name.endsWith(".pdf"))).toBe(true);

    const { bytes } = await datev.datevExport(2026, jetzt, undefined, "q1", undefined, { belege: true });
    const links = new Set(spalten(bytes).zeilen.map((z) => z.link));
    expect(links).toEqual(new Set([`BEDI "${guid(beleg.rechnung)}"`, `BEDI "${guid(beleg.jpeg)}"`, ""]));
    for (const id of [beleg.rechnung, beleg.jpeg]) expect(xml).toContain(guid(id));
    expect(xml).not.toContain(guid(beleg.webp));

    // Ein zweiter Export nennt dieselben GUIDs; ohne Bilder bleibt die Spalte leer
    expect((await zip(wahl)).xml).toBe(xml);
    const ohne = await datev.datevExport(2026, jetzt, undefined, "q1");
    expect(spalten(ohne.bytes).zeilen.every((z) => z.link === "")).toBe(true);
  });

  it("nimmt die Größe des Rechnungs-PDFs aus dem Speicher, ohne es zu lesen", async () => {
    const { fileSize, loadFile } = await import("../../storage.ts");
    const [r] = await sql<{ sha: string }[]>`select pdf_sha256 as sha from invoices where id = ${beleg.rechnung}`;
    const groesse = (await loadFile(r!.sha)).byteLength;
    expect(await fileSize(r!.sha)).toBe(groesse);
    expect(await fileSize("0".repeat(64))).toBeNull();
    const { paketBelege } = await import("./datev-belegpaket-quellen.ts");
    const belege = await paketBelege({ year: 2026, zeitraum: "m3", modus: "vorschlag" });
    expect(belege.find((b) => b.id === beleg.rechnung)!.dateien[0]).toMatchObject({ endung: "pdf", bytes: groesse });
  });

  it("gibt ohne Stapel auch offene Belege mit Rechnungsdaten und Kontovorschlag mit", async () => {
    const { plan, filename, dateien, xml } = await zip({ year: 2026, zeitraum: "m3", modus: "vorschlag" });
    expect(filename).toBe("Belege-mit-Vorschlag_2026-03.zip");
    expect(plan.belege).toBe(4);
    expect(xml).toContain(guid(beleg.offen));
    const daten = Object.entries(dateien).filter(([name]) => name.endsWith("_Daten.xml"));
    expect(daten).toHaveLength(4);
    const offen = new TextDecoder().decode(daten.find(([name]) => name.includes(beleg.offen.slice(0, 8)))![1]);
    expect(offen).toContain("4920");
    expect(offen).toContain("119.00");
    const rechnung = new TextDecoder().decode(daten.find(([name]) => name.includes(beleg.rechnung.slice(0, 8)))![1]);
    expect(rechnung).toContain("NL123456789B01");
    expect(rechnung).toContain("500.00");
  });

  it("lehnt einen Teil ab, dessen Belege sich seit dem Plan geändert haben; das ganze Paket nimmt, was da ist", async () => {
    const wahl = { year: 2026, zeitraum: "m3", modus: "stapel" } as const;
    await expect(paket.datevPaket({ ...wahl, teil: { von: 0, bis: 2, stand: "0".repeat(16) } }, jetzt)).rejects.toThrow("geändert");
    const { strom, filename } = await paket.datevPaket(wahl, jetzt);
    expect(filename).toBe("Belege_2026-03.zip");
    expect(Object.keys(unzipSync(new Uint8Array(await new Response(strom).arrayBuffer())))).toEqual(Object.keys((await zip(wahl)).dateien));
    await expect(paket.datevPaketPlan({ year: 2025, modus: "stapel" })).resolves.toMatchObject({ belege: 0, teile: [], probleme: [] });
  });

  it("nennt vor dem Download offene Punkte", async () => {
    expect(await datev.datevOffenes(2026, "m3")).toMatchObject({ belege: 1, umsaetze: 0, rechnungsentwuerfe: 0, nachgebucht: [] });
    expect((await datev.datevOffenes(2026, "m1")).buchungen).toBe(0);
  });

  it("passt Kontenlänge, Kontonummern, Leistungsdatum, USt-IdNr. und Buchungstext nur im Stapel an", async () => {
    await datev.speichereDatevOptionen(actor, { kontenlaenge: 6, leistungsdatum: true, ustId: true, paketMb: 100 });
    await datev.speichereDatevKonto(actor, { kontenrahmen: "SKR03", konto: "1600", ziel: "16050" });
    await expect(datev.speichereDatevKonto(actor, { kontenrahmen: "SKR03", konto: "8400", ziel: "8500" })).rejects.toThrow("Automatikkonto");
    await datev.speichereKanzleiBuchungstext(actor, beleg.jpeg, "  Handy   März ");
    const { bytes } = await datev.datevExport(2026, jetzt, undefined, "q1");
    const { kopf, zeilen } = spalten(bytes);
    expect(kopf[13]).toBe("6");
    const rechnung = zeilen.find((z) => z.ustId !== "")!;
    expect(rechnung).toMatchObject({ ustId: "NL123456789B01", leistung: "28022026" });
    expect(rechnung.periode).toMatch(/^\d{8}$/);
    const handy = zeilen.filter((z) => z.text === "Handy März");
    expect(handy.length).toBeGreaterThan(0);
    expect(handy.flatMap((z) => [z.konto, z.gegenkonto])).toEqual(expect.arrayContaining(["492000", "160500"]));
    // Das Journal bleibt vierstellig
    expect((await sql`select distinct length(account) as n from journal_lines`).map((r) => r.n)).toEqual([4]);

    await expect(datev.speichereDatevOptionen(actor, { kontenlaenge: 4, leistungsdatum: false, ustId: false, paketMb: 100 })).rejects.toThrow("16050");
    await datev.speichereDatevKonto(actor, { kontenrahmen: "SKR03", konto: "1600", ziel: "" });
    await datev.speichereDatevOptionen(actor, { kontenlaenge: 4, leistungsdatum: false, ustId: false, paketMb: 100 });
    await expect(datev.speichereDatevKonto(actor, { kontenrahmen: "SKR03", konto: "1600", ziel: "16050" })).rejects.toThrow("4 Stellen");
    await datev.speichereKanzleiBuchungstext(actor, beleg.jpeg, "");
    expect(await datev.kanzleiBuchungstext(beleg.jpeg)).toBe("");
    const wiederStandard = await datev.datevExport(2026, jetzt, undefined, "q1");
    expect(parseDatevBuchungsstapel(wiederStandard.bytes).bookings.length).toBe(zeilen.length);
    expect(spalten(wiederStandard.bytes).kopf[13]).toBe("4");
  });

  it("exportiert nur die Nachbuchungen eines Monats, mit ihren Belegen", async () => {
    const nur = { belege: true, nachbuchungen: true };
    await datev.datevExport(2026, jetzt, inhaber, "m3");
    await expect(datev.datevExport(2026, jetzt, inhaber, "m3", undefined, nur)).rejects.toThrow("nichts dazu");
    await expect(datev.datevExport(2026, jetzt, inhaber, undefined, undefined, nur)).rejects.toThrow("je Monat");

    await documents.bookDocument(actor, beleg.offen);
    expect((await datev.datevOffenes(2026)).nachgebucht).toEqual([{ monat: "2026-03", buchungen: 1 }]);
    const { plan, filename, xml } = await zip({ year: 2026, zeitraum: "m3", modus: "stapel", nachbuchungen: true });
    expect(plan.belege).toBe(1);
    expect(filename).toBe("Belege_2026-03_Nachbuchungen.zip");
    expect(xml).toContain(guid(beleg.offen));
    const stapel = await datev.datevExport(2026, jetzt, inhaber, "m3", undefined, nur);
    expect(stapel.filename).toBe("EXTF_Buchungsstapel_2026-03-Nachbuchungen.csv");
    expect(new Set(spalten(stapel.bytes).zeilen.map((z) => z.link))).toEqual(new Set([`BEDI "${guid(beleg.offen)}"`]));
    expect((await datev.datevOffenes(2026)).nachgebucht).toEqual([]);
  });

  it("schlägt nach dem Zusammenführen das Personenkonto des bleibenden Kontakts vor, wie im Stapel", async () => {
    const { createContact, kontakteZusammenfuehren } = await import("../stammdaten/index.ts");
    const { belegsaetzeDerRechnungen, belegsatzVorgaben } = await import("./datev-belegsatz.ts");
    const [alt] = await sql<{ id: string }[]>`select contact_id as id from invoices where id = ${beleg.rechnung}`;
    const bleibt = await createContact(actor, {
      ...{ kundennummer: "10007", name: "Nord & Süd Holding B.V.", strasse: "Kade 5", plz: "1011", ort: "Amsterdam", land: "NL", debitorNr: 10007 },
      ...{ email: "", ustId: "", iban: "", leitwegId: "", defaultFormat: null },
    });
    await kontakteZusammenfuehren(actor, { ziel: bleibt.id, quelle: alt!.id });
    const saetze = await belegsaetzeDerRechnungen([beleg.rechnung], { ...(await belegsatzVorgaben(2026)), personenkonten: true });
    expect(saetze.get(beleg.rechnung)?.partner.personenkonto).toBe("10007");
  });
});

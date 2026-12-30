import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

describe.skipIf(!testDatabaseUrl)("Anlagen stornieren und monatliche AfA (Postgres)", () => {
  let buchhaltung: typeof import("./index.ts");
  let documents: typeof import("../belege/documents.ts");
  let cancellation: typeof import("../belege/cancellation.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let db: typeof import("../../db/index.ts").db;
  let sql: postgres.Sql;
  const actor = "test-user";
  const reason = "Nutzungsdauer vertippt";

  beforeAll(async () => {
    sql = await setupTestDb();
    db = (await import("../../db/index.ts")).db;
    buchhaltung = await import("./index.ts");
    documents = await import("../belege/documents.ts");
    cancellation = await import("../belege/cancellation.ts");
    reports = await import("../auswertungen/reports.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate year_closings, annual_submissions, openbuch_anlagen_storno, openbuch_anlagen_afa_storno, asset_depreciations, assets, allocations, bank_transactions, bank_imports,
      bank_accounts, journal_lines, journal_entries, document_cancellations, document_amounts, documents, cost_centers, company cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland) values (1, 'Testfirma', 'ist', 'SKR03', 'BY')`;
    await sql`update openbuch_afa_einstellung set monatlich_ab = null`;
  });

  const uebernahme = {
    name: "Drehbank",
    kind: "sonstiges" as const,
    method: "linear" as const,
    acquisitionDate: "2024-01-10",
    cost: 3_600_000,
    usefulLifeMonths: 72,
    openingDate: "2025-01-01",
    openingBookValue: 3_000_000,
    disposalDate: null,
    note: "",
  };

  async function belegMitAnlage(usefulLifeMonths = 36) {
    const { id } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7]), filename: "regal.jpg" });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Regalbau",
        supplierUstId: "",
        invoiceNumber: "R-1",
        documentDate: "2025-03-15",
        serviceFrom: null,
        dueDate: null,
        category: "anlage",
        payment: "privat",
        note: "",
        amounts: [{ taxRate: 1900, net: 1_200_000, tax: 228_000 }],
        asset: { name: "Lagerregal", kind: "buero", method: "linear", usefulLifeMonths },
      }),
    );
    await documents.bookDocument(actor, id);
    const [anlage] = await buchhaltung.assetsOfDocument(id);
    return { belegId: id, anlageId: anlage!.id };
  }

  const salden = async (sourceId: string) =>
    Object.fromEntries(
      (
        await sql`select l.account, sum(l.debit - l.credit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_id = ${sourceId} group by l.account having sum(l.debit - l.credit) <> 0 order by l.account`
      ).map((r) => [r.account, r.saldo]),
    );

  const euerAfa = async (year: number) => (await reports.euerForYear(year)).ausgaben.find((l) => l.key === "afa")?.amount;

  it("nimmt das letzte Jahr zurück, danach lässt es sich mit Abgang neu buchen", async () => {
    const { id } = await buchhaltung.createAsset(actor, uebernahme);
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    // Buchwert 30.000 € auf 60 Monate
    expect(await salden(id)).toMatchObject({ "4830": 1_200_000 });

    expect(await buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2026, reason })).toEqual({ year: 2026 });
    expect(await salden(id)).toMatchObject({ "4830": 600_000 });
    expect((await buchhaltung.getAsset(id))!.bookedYears).toEqual([2025]);
    const gegen =
      await sql`select date::text, description, reverses_id is not null as storno from journal_entries where source_id = ${id} order by created_at desc limit 1`;
    expect(gegen[0]).toMatchObject({ date: "2026-12-31", description: "Storno: AfA 2026 · Drehbank", storno: true });

    await buchhaltung.updateAsset(actor, id, { name: "Drehbank", disposalDate: "2026-06-30" });
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    // AfA bis Juni, Rest über den Abgang; das Anlagekonto steht auf null
    expect(await salden(id)).toMatchObject({ "4830": 900_000 });
    expect((await salden(id))["0490"]).toBeUndefined();
    await expect(buchhaltung.updateAsset(actor, id, { name: "Drehbank", disposalDate: null })).rejects.toThrow("schon gebucht");
  });

  it("lässt nach Rücknahme, Abgang und Sonder-AfA die Kette heil, prüft die zurückgenommene Zeile selbst aber weiter", async () => {
    const { checkIntegrity } = await import("../auswertungen/index.ts");
    // Was frühere Tests geleert haben, fehlt der Kette; hier zählt nur, was dazukommt
    const alle = async () => (await checkIntegrity()).problems.map((p) => ({ schluessel: `${p.tabelle} ${p.zeile} ${p.befund}`, ...p }));
    const vorher = new Set((await alle()).map((p) => p.schluessel));
    const neue = async () => (await alle()).filter((p) => !vorher.has(p.schluessel));
    const { id } = await buchhaltung.createAsset(actor, uebernahme);
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    await buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2026, reason });
    await buchhaltung.updateAsset(actor, id, { name: "Drehbank", disposalDate: "2026-06-30" });
    expect(await neue()).toEqual([]);
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    expect(await neue()).toEqual([]);

    const befunde = async () => (await neue()).filter((p) => p.tabelle === "asset_depreciations").map((p) => p.befund);
    const [zurueck] = await sql<{ id: string }[]>`select depreciation_id as id from openbuch_anlagen_afa_storno`;
    await ohneTrigger(sql, (tx) => tx`update asset_depreciations set depreciation = depreciation + 1 where id = ${zurueck!.id}`);
    expect(await befunde()).toContain("Tabellen weichen vom Dokument ab");
    await ohneTrigger(sql, (tx) => tx`update asset_depreciations set depreciation = depreciation - 1 where id = ${zurueck!.id}`);
    expect(await befunde()).toEqual([]);
    // Eine geltende AfA hängt weiter an den Angaben der Anlage
    await ohneTrigger(sql, (tx) => tx`update assets set disposal_date = '2025-06-30' where id = ${id}`);
    expect(await befunde()).toContain("Tabellen weichen vom Dokument ab");
  });

  it("nennt vor der Rücknahme schon abgegebene Erklärungen des Jahres", async () => {
    const { id } = await buchhaltung.createAsset(actor, uebernahme);
    expect((await buchhaltung.getAsset(id))!.abgegeben).toBeNull();
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    expect((await buchhaltung.getAsset(id))!.abgegeben).toEqual({ erklaerung: false, voranmeldung: false });
    await sql`insert into annual_submissions (form, year, kind, ok, code, message, transfer_ticket, filed_on, figures, request_xml, response_xml, server_response_xml)
      values ('euer', 2025, 'vermerk', true, 0, '', 'T-1', '2026-06-02', '{}', '', '', '')`;
    expect((await buchhaltung.getAsset(id))!.abgegeben).toEqual({ erklaerung: true, voranmeldung: false });
  });

  it("nimmt nach einer Rücknahme wieder Anlagen aus einer CSV für das Jahr an", async () => {
    const { id } = await buchhaltung.createAsset(actor, uebernahme);
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    expect(await buchhaltung.assetImportStichtagProblem(db, "2025-01-01")).toContain("Für 2025 ist die AfA schon gebucht");
    await buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2025, reason });
    expect(await buchhaltung.assetImportStichtagProblem(db, "2025-01-01")).toBeNull();
  });

  it("lässt die Grundlagen nach dem Zurücknehmen gesperrt und lehnt ältere Jahre und abgeschlossene Jahre ab", async () => {
    const { id } = await buchhaltung.createAsset(actor, { ...uebernahme, openingDate: "2025-01-01" });
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    const [erste] = await sql`select id from asset_depreciations where asset_id = ${id} and year = 2025`;
    await expect(sql`insert into openbuch_anlagen_afa_storno (depreciation_id, reason) values (${erste!.id}, 'x')`).rejects.toThrow(
      "Erst die AfA der Jahre nach 2025",
    );
    await buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2026, reason });
    // Ein zweiter Tab zeigt noch 2026: Das Jahr davor geht dann nicht versehentlich mit zurück
    await expect(buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2026, reason })).rejects.toThrow("Zuletzt gebucht ist die AfA 2025, nicht 2026");
    await buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2025, reason });
    await expect(buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2025, reason })).rejects.toThrow("keine AfA gebucht");
    await buchhaltung.updateAsset(actor, id, { name: "Drehbank", usefulLifeMonths: 120 });
    expect((await buchhaltung.getAsset(id))!.asset.usefulLifeMonths).toBe(72);
    await expect(sql`update assets set useful_life_months = 120 where id = ${id}`).rejects.toThrow("unveränderlich");
    // Die Eröffnung steht noch, das Jahr 2025 ist wieder offen
    expect(await salden(id)).toEqual({ "0490": 3_000_000, "9000": -3_000_000 });
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    await sql`insert into year_closings (year, equity) values (2025, 0)`.catch(async () => sql`insert into year_closings (year) values (2025)`);
    await expect(buchhaltung.afaJahrZuruecknehmen(actor, { id, year: 2025, reason })).rejects.toThrow("abgeschlossen");
    await expect(buchhaltung.anlageStornieren(actor, { id, reason, neu: false })).rejects.toThrow("abgeschlossen");
  });

  it("storniert und erfasst am selben Beleg neu, mit alten Angaben und änderbarer Nutzungsdauer", async () => {
    const { belegId, anlageId } = await belegMitAnlage(36);
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    const { neueId } = await buchhaltung.anlageStornieren(actor, { id: anlageId, reason, neu: true });
    expect(await salden(anlageId)).toEqual({});
    expect(await buchhaltung.assetsOfDocument(belegId)).toEqual([{ id: neueId, name: "Lagerregal" }]);
    expect((await buchhaltung.listAssets(2025)).map((a) => a.id)).toEqual([neueId]);

    await buchhaltung.updateAsset(actor, neueId!, { name: "Lagerregal", usefulLifeMonths: 168 });
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    // 12.000 € auf 14 Jahre, zehn Monate
    expect((await salden(neueId!))["4830"]).toBe(71_429);
    expect(await euerAfa(2025)).toBe(71_429);

    await expect(buchhaltung.updateAsset(actor, anlageId, { name: "Neu" })).rejects.toThrow("nicht gefunden");
    await expect(buchhaltung.anlageStornieren(actor, { id: anlageId, reason, neu: false })).rejects.toThrow("schon storniert");
    await expect(buchhaltung.anlageNeuErfassen(actor, anlageId)).rejects.toThrow("schon neu erfasst");
    await expect(sql`update assets set name = 'x' where id = ${anlageId}`).rejects.toThrow("storniert");
    await expect(
      sql`insert into assets (name, kind, method, account, acquisition_date, cost, document_id) values ('x', 'buero', 'linear', '0420', '2025-03-15', 1, ${belegId})`,
    ).rejects.toThrow("gibt es die Anlage 1 schon");
  });

  it("storniert den Beleg nach der Anlage und nimmt eine neu erfasste mit", async () => {
    const { belegId, anlageId } = await belegMitAnlage();
    const { neueId } = await buchhaltung.anlageStornieren(actor, { id: anlageId, reason, neu: true });
    await buchhaltung.anlageStornieren(actor, { id: neueId!, reason, neu: false });
    expect(await buchhaltung.stornierteAnlagen(belegId)).toMatchObject([
      { id: neueId, fehlt: true, reason },
      { id: anlageId, fehlt: false },
    ]);
    const dritte = await buchhaltung.anlageNeuErfassen(actor, neueId!);
    await buchhaltung.anlagenAngabenSpeichern(actor, { id: dritte, inventarnummer: "INV-7", seriennummer: "", standort: "Lager", person: "", antrieb: null });
    await buchhaltung.bookDepreciation(actor, 2025, "2025-12-31");
    await cancellation.cancelDocument(actor, belegId, { reason: "Doppelt", allocationIds: [] }, "2025-04-01");
    expect((await salden(dritte))["4830"] ?? 0).toBe(0);
    expect(await buchhaltung.getAsset(dritte)).toMatchObject({ storniert: true, storno: null });
    expect(await buchhaltung.stornierteAnlagen()).toMatchObject([{ fehlt: false }, { fehlt: false }]);
    await expect(buchhaltung.anlageStornieren(actor, { id: dritte, reason, neu: false })).rejects.toThrow("schon storniert");
  });

  it("bucht monatlich, einmal je Monat, und am Jahresende nur den Rest", async () => {
    const { id } = await buchhaltung.createAsset(actor, {
      ...uebernahme,
      acquisitionDate: "2025-01-10",
      openingDate: "2026-01-01",
      openingBookValue: 3_000_000,
      usefulLifeMonths: 72,
    });
    const { anlageId } = await belegMitAnlage(36);
    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    const euer = await euerAfa(2026);
    const bwa = await import("../auswertungen/bwa-monate.ts");
    const vorher = await bwa.bwaMonate(2026);
    await buchhaltung.afaMonatlichStellen(actor, true, "2026-09-10");
    expect(await buchhaltung.runDueMonatsAfa("2026-09-29")).toEqual({ gebucht: 0 });
    expect(await buchhaltung.runDueMonatsAfa("2026-09-30")).toEqual({ gebucht: 2 });
    expect(await buchhaltung.runDueMonatsAfa("2026-10-02")).toEqual({ gebucht: 0 });
    // 30.000 € auf 60 Monate, neun davon in einer Summe
    expect((await salden(id))["4830"]).toBe(450_000);
    expect(await buchhaltung.runDueMonatsAfa("2026-12-31")).toEqual({ gebucht: 6 });
    const texte = await sql`select date::text, description from journal_entries where source_id = ${id} and description like 'AfA%' order by date`;
    expect(texte.map((r) => `${r.date} ${r.description}`)).toEqual([
      "2026-09-30 AfA bis 09/2026 · Drehbank",
      "2026-10-31 AfA 10/2026 · Drehbank",
      "2026-11-30 AfA 11/2026 · Drehbank",
      "2026-12-31 AfA 12/2026 · Drehbank",
    ]);
    expect(await euerAfa(2026)).toBe(euer);
    // Die BWA zeigt die Monate aus dem Plan und zählt die gebuchten nicht noch einmal
    expect(await bwa.bwaMonate(2026)).toEqual(vorher);

    const stand = await buchhaltung.afaBuchenStand(2026, "2026-12-31");
    expect(stand).toMatchObject({ anlagen: 2, summe: 0, buchbar: true });
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    expect((await salden(id))["4830"]).toBe(600_000);
    expect(Object.values(await salden(anlageId)).reduce((s: number, b) => s + (b as number), 0)).toBe(0);
    expect(await euerAfa(2026)).toBe(euer);
    expect(await bwa.bwaMonate(2026)).toEqual(vorher);
    expect(await buchhaltung.runDueMonatsAfa("2026-12-31")).toEqual({ gebucht: 0 });
  });

  it("gleicht eine geänderte Nutzungsdauer und einen Abgang mitten im Jahr aus und räumt beim Storno alles ab", async () => {
    const { anlageId } = await belegMitAnlage(36);
    await buchhaltung.afaMonatlichStellen(actor, true, "2025-03-01");
    await buchhaltung.runDueMonatsAfa("2025-06-30");
    // Vier Monate zu 333,33 €
    expect((await salden(anlageId))["4830"]).toBe(133_333);
    await buchhaltung.updateAsset(actor, anlageId, { name: "Lagerregal", usefulLifeMonths: 168 });
    await buchhaltung.runDueMonatsAfa("2025-07-31");
    // Fünf Monate zu 71,43 €: Der Juli nimmt das Zuviel zurück
    expect((await salden(anlageId))["4830"]).toBe(35_715);
    await buchhaltung.updateAsset(actor, anlageId, { name: "Lagerregal", disposalDate: "2025-05-20" });
    await buchhaltung.bookDepreciation(actor, 2025, "2025-12-31");
    expect(await salden(anlageId)).toMatchObject({ "4830": 21_429, "0420": -1_200_000 });
    await buchhaltung.anlageStornieren(actor, { id: anlageId, reason, neu: false });
    expect(await salden(anlageId)).toEqual({});
  });

  it("führt Inventarnummer und Antrieb, nimmt sie zur neuen Anlage mit und druckt Verzeichnis, Karte und Etiketten", async () => {
    const wagen = { ...uebernahme, name: "Transporter", kind: "kfz" as const };
    const { id } = await buchhaltung.createAsset(actor, wagen);
    const { id: zweite } = await buchhaltung.createAsset(actor, uebernahme);
    await buchhaltung.anlagenAngabenSpeichern(actor, { id, inventarnummer: "INV-0009", standort: "Hof", antrieb: "hybrid" });
    expect((await buchhaltung.getAsset(zweite))!.angaben).toMatchObject({ inventarnummer: null, vorschlag: "INV-0010" });
    await expect(buchhaltung.anlagenAngabenSpeichern(actor, { id: zweite, inventarnummer: "inv-0009" })).rejects.toThrow("hat schon „Transporter“");
    await expect(buchhaltung.anlagenAngabenSpeichern(actor, { id: zweite, antrieb: "elektro" })).rejects.toThrow("nur Fahrzeuge");

    const { aveuerAnlagen } = await import("../jahreserklaerung/euer-figuren.ts");
    expect(aveuerAnlagen(await buchhaltung.listAssets(2025)).find((a) => a.bezeichnung === "Transporter")).toMatchObject({ elektro: true });

    await buchhaltung.bookDepreciation(actor, 2025, "2026-06-01");
    const { neueId } = await buchhaltung.anlageStornieren(actor, { id, reason, neu: true });
    expect((await buchhaltung.getAsset(neueId!))!.angaben).toMatchObject({ inventarnummer: "INV-0009", standort: "Hof", antrieb: "hybrid" });

    const verzeichnis = await buchhaltung.anlagenverzeichnisDatei(2026, "csv", "2026-12-01");
    expect(verzeichnis.format === "csv" && verzeichnis.csv).toMatch(/INV-0009;Transporter;Hof;10\.01\.2024;6 J\.;36000,00/);
    const start = (pdf?: Uint8Array) => new TextDecoder().decode(pdf?.slice(0, 5));
    expect(start((await buchhaltung.anlageKartePdf(neueId!, "2026-12-01"))?.pdf)).toBe("%PDF-");
    expect(start((await buchhaltung.anlagenEtikettenPdf(2026, null, "2026-12-01"))?.pdf)).toBe("%PDF-");
    expect(await buchhaltung.anlageKartePdf("00000000-0000-4000-8000-000000000000", "2026-12-01")).toBeNull();
  });
});

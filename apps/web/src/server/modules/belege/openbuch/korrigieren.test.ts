import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { DocumentInput } from "../beleg-schema.ts";

/*
 * Belege ohne Sackgasse berichtigen (BE-116, BE-121, BE-K103): Storno eines Belegs mit Anlagegut samt gebuchter AfA, Abzug
 * auf einer anderen Kategorie im selben Steuersatz und nachberechnete Umsatzsteuer.
 */

type Position = NonNullable<DocumentInput["positions"]>[number];
const AUTOMAT = { name: "Kaffeeautomat", kind: "sonstiges", method: "linear", usefulLifeMonths: 60 } as const;

describe.skipIf(!testDatabaseUrl)("Belege berichtigen (Postgres)", () => {
  let sql: postgres.Sql;
  let belege: typeof import("../index.ts");
  let buchhaltung: typeof import("../../buchhaltung/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let abgleich: typeof import("../../auswertungen/abgleich.ts");
  let fahrtenbuch: typeof import("../../fahrtenbuch/index.ts");
  const actor = "test-user";
  let nr = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("../index.ts");
    buchhaltung = await import("../../buchhaltung/index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
    abgleich = await import("../../auswertungen/abgleich.ts");
    fahrtenbuch = await import("../../fahrtenbuch/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04", rechtsform = "einzelunternehmen", versteuerung = "ist") {
    await leeren(sql)`truncate vehicles, document_cancellations, vat_returns, annual_submissions, write_offs, allocations, bank_transactions, bank_imports,
      bank_accounts, cash_entries, asset_additions, asset_depreciations, assets, journal_lines, journal_entries, document_splits, document_amounts,
      documents, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen},
        ${rechtsform})`;
  }

  async function gebucht(positions: Partial<Position>[], felder: Partial<DocumentInput> = {}, buchen = true) {
    nr++;
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nr, 7]), filename: `r-${nr}.jpg` });
    await belege.updateDocument(actor, id, {
      ...{ supplierName: "Automaten GmbH", supplierUstId: "", invoiceNumber: `R-${nr}`, documentDate: "2026-07-10", dueDate: null, payment: "privat" },
      ...{ note: "", amounts: [], positions: positions.map((p) => ({ category: "anlage", taxRate: 1900, net: 0, description: "", ...p })) as Position[] },
      ...felder,
    } as DocumentInput);
    if (buchen) await belege.bookDocument(actor, id);
    return id;
  }
  const anlage = (net: number, felder: Partial<DocumentInput> = {}) => gebucht([{ net } as Partial<Position>], { asset: AUTOMAT, ...felder });
  const anlageVon = async (id: string) => (await sql<{ id: string }[]>`select id from assets where document_id = ${id}`)[0]!.id;
  /** Salden aller Konten, ohne ausgeglichene */
  const salden = async () =>
    Object.fromEntries(
      (
        await sql<
          { account: string; s: number }[]
        >`select account, sum(debit - credit)::int as s from journal_lines group by account having sum(debit - credit) <> 0`
      ).map((z) => [z.account, z.s]),
    );

  it.each([
    ["SKR03", "einzelunternehmen", "ist"],
    ["SKR04", "gmbh", "soll"],
  ] as const)("%s, %s: Storno nimmt Anlage, Vorsteuer und gebuchte AfA zurück, die Neuerfassung bringt die Angaben mit", async (kr, rechtsform, art) => {
    await reset(kr, rechtsform, art);
    const id = await anlage(300_000);
    const alte = await anlageVon(id);
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-05");
    expect((await buchhaltung.listAssets(2026)).map((a) => a.closing)).toEqual([270_000]);
    expect(await belege.stornoHindernisse((await belege.getDocument(id))!.document, "2026-12-20")).toEqual([]);

    await belege.cancelDocument(actor, id, { reason: "Netto und Brutto verwechselt" }, "2026-12-20");
    expect(await salden()).toEqual({});
    // Die AfA geht an ihrem Tag zurück, der Beleg an seinem
    const zurueck = await sql`select date::text as tag, description from journal_entries where reverses_id is not null order by date`;
    expect(zurueck.map((z) => [z.tag, z.description])).toEqual([
      ["2026-07-10", expect.stringMatching(/^Storno: Beleg/)],
      ["2026-12-31", "Storno: AfA 2026 · Kaffeeautomat"],
    ]);
    // Die Zeile bleibt, zählt aber nirgends mehr
    expect(await buchhaltung.listAssets(2026)).toEqual([]);
    expect(await buchhaltung.listAssets(2027)).toEqual([]);
    expect((await buchhaltung.depreciationForEuer(2026)).afa).toBe(0);
    expect((await buchhaltung.getAsset(alte))!.storniert).toBe(true);
    await expect(buchhaltung.updateAsset(actor, alte, { name: "Neu" })).rejects.toThrow("nicht gefunden");
    await expect(buchhaltung.bookDepreciation(actor, 2027, "2028-01-02")).rejects.toThrow("keine AfA");

    const neu = await belege.reenterDocument(actor, id);
    const entwurf = (await belege.getDocument(neu))!;
    expect(entwurf.document.asset).toMatchObject(AUTOMAT);
    await belege.updateDocument(actor, neu, {
      ...{ supplierName: "Automaten GmbH", supplierUstId: "", invoiceNumber: "R-richtig", documentDate: "2026-07-10", dueDate: null, payment: "privat" },
      ...{ note: "", amounts: [], asset: AUTOMAT, positions: [{ category: "anlage", taxRate: 1900, net: 240_000, description: "" }] as Position[] },
    });
    await belege.bookDocument(actor, neu);
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-21");
    expect((await buchhaltung.listAssets(2026)).map((a) => [a.cost, a.closing, a.pending])).toEqual([[240_000, 216_000, false]]);
    if (rechtsform === "einzelunternehmen") {
      expect((await auswertungen.euerForYear(2026)).ausgaben.find((l) => l.key === "afa")?.amount).toBe(24_000);
      expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
    }
  });

  it("ein neu erfasstes Auto behält private Nutzung, Sonderabschreibung und Fahrtenbuch; das stornierte steht nicht mehr zur Wahl", async () => {
    await reset("SKR03");
    const auto = { name: "Kombi", kind: "kfz", method: "linear", usefulLifeMonths: 72 } as const;
    const privateUse = { listPrice: 5_000_000, drive: "verbrenner", rate: 100, vat: true } as const;
    const specialDepreciation = [{ year: 2026, amount: 1_000_000 }];
    const neuErfassen = async (altId: string, net: number) => {
      await belege.cancelDocument(actor, altId, {}, "2026-12-20");
      const neu = await belege.reenterDocument(actor, altId);
      nr++;
      await belege.updateDocument(actor, neu, {
        ...{ supplierName: "Autohaus", supplierUstId: "", invoiceNumber: `A-${nr}`, documentDate: "2026-07-10", dueDate: null, payment: "privat" },
        ...{ note: "", amounts: [], asset: auto, positions: [{ category: "anlage", taxRate: 1900, net, description: "" }] as Position[] },
      });
      await belege.bookDocument(actor, neu);
      return { neu, asset: (await buchhaltung.getAsset(await anlageVon(neu)))!.asset };
    };
    const id = await anlage(3_000_000, { asset: auto });
    const altesAuto = await anlageVon(id);
    await buchhaltung.updateAsset(actor, altesAuto, { name: "Kombi", privateUse, specialDepreciation, note: "Winterreifen im Keller" });
    const fahrzeug = { name: "Kombi", licensePlate: "XX-HB 1", assignment: "betrieblich", leasedVehicleId: null } as const;
    await fahrtenbuch.createVehicle(actor, { ...fahrzeug, assetId: altesAuto });

    const { neu, asset } = await neuErfassen(id, 2_800_000);
    expect(asset).toMatchObject({ cost: 2_800_000, privateUse, specialDepreciation, note: "Winterreifen im Keller" });
    expect((await fahrtenbuch.listVehicles()).map((v) => v.assetId)).toEqual([asset.id]);
    expect((await fahrtenbuch.vehicleReferences()).assets.map((a) => a.id)).toEqual([asset.id]);
    await expect(fahrtenbuch.createVehicle(actor, { ...fahrzeug, licensePlate: "XX-HB 2", assetId: altesAuto })).rejects.toThrow("nicht gefunden");

    // Zu viel für die neuen Kosten: Der Beleg bucht trotzdem, und die Notiz nennt, was fehlt
    const { asset: kleiner } = await neuErfassen(neu, 500_000);
    expect(kleiner).toMatchObject({ cost: 500_000, privateUse, specialDepreciation: [] });
    expect(kleiner.note).toMatch(/^Winterreifen im Keller\nDie Sonderabschreibung der stornierten Anlage passt hier nicht mehr: .+ Trag sie neu ein\.$/);
  });

  it("nennt, was dem Storno einer Anlage im Weg steht", async () => {
    await reset("SKR03");
    const id = await anlage(300_000);
    const assetId = await anlageVon(id);
    const issues = async (tag = "2026-12-20") => (await belege.stornoHindernisse((await belege.getDocument(id))!.document, tag))[0];

    await buchhaltung.updateAsset(actor, assetId, { name: "Kaffeeautomat", disposalDate: "2026-11-30" });
    expect(await issues()).toMatch(/Abgang am 30\.11\.2026/);
    await buchhaltung.updateAsset(actor, assetId, { name: "Kaffeeautomat", disposalDate: null });
    expect(await issues()).toBeUndefined();

    // Nachträgliche Kosten aus einem späteren Beleg gehen zuerst zurück; danach zählen sie nicht mehr
    const spaeter = await gebucht([{ net: 60_000 } as Partial<Position>], {
      documentDate: "2026-09-10",
      asset: { ...AUTOMAT, assetId },
    } as Partial<DocumentInput>);
    expect((await buchhaltung.listAssets(2026))[0]!.anschaffungskosten).toBe(360_000);
    expect(await issues()).toMatch(/nachträgliche Anschaffungskosten aus einem anderen Beleg/);
    await belege.cancelDocument(actor, spaeter, {}, "2026-12-20");
    expect((await buchhaltung.listAssets(2026))[0]!.anschaffungskosten).toBe(300_000);
    expect(await issues()).toBeUndefined();

    await sql`insert into year_closings (year) values (2026)`;
    expect(await issues()).toMatch(/Das Jahr 2026 ist abgeschlossen oder schon erklärt.*Abgang/);
    await expect(belege.cancelDocument(actor, id, {}, "2027-01-10")).rejects.toThrow("abgeschlossen");
    expect(await buchhaltung.listAssets(2026)).toHaveLength(1);
  });

  it("nachträgliche Kosten, für die schon AfA gebucht ist, bleiben", async () => {
    await reset("SKR03");
    const assetId = await anlageVon(await anlage(300_000));
    const spaeter = await gebucht([{ net: 60_000 } as Partial<Position>], {
      documentDate: "2026-09-10",
      asset: { ...AUTOMAT, assetId },
    } as Partial<DocumentInput>);
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-05");
    await expect(belege.cancelDocument(actor, spaeter, {}, "2026-12-20")).rejects.toThrow("gebuchten AfA 2026");
  });

  it("GmbH: kein Storno ins nächste Jahr, wenn der Zeitraum der Anschaffung schon gemeldet ist; im Einzelunternehmen geht es", async () => {
    for (const [rechtsform, geht] of [
      ["gmbh", false],
      ["einzelunternehmen", true],
    ] as const) {
      await reset("SKR03", rechtsform, "soll");
      const id = await anlage(300_000);
      await sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 7, 'sent', 'manuell', now(), now())`;
      const storno = belege.cancelDocument(actor, id, {}, "2027-01-10");
      if (geht) await storno;
      else await expect(storno).rejects.toThrow("fiele ins Jahr 2027");
      expect(await buchhaltung.listAssets(2026)).toHaveLength(geht ? 0 : 1);
    }
  });

  it.each(["SKR03", "SKR04"] as const)("%s: Abzug auf einer anderen Kategorie im selben Satz, gebucht und in der EÜR", async (kr) => {
    await reset(kr);
    const positions = [
      { category: "software", net: 12_000 },
      { category: "buero", net: -2_000 },
    ] as Partial<Position>[];
    await gebucht(positions);
    const euer = await auswertungen.euerForYear(2026);
    const zeile = (key: string) => euer.ausgaben.find((l) => l.key === key)?.amount;
    expect([zeile("ausgabe:software"), zeile("ausgabe:buero"), zeile("vorsteuer")]).toEqual([12_000, -2_000, 1_900]);
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  it("nachberechnete Umsatzsteuer: allein die Vorsteuer, auch nach dem Neuöffnen", async () => {
    await reset("SKR03");
    const id = await gebucht(
      [{ category: "software", net: 0 } as Partial<Position>],
      { amounts: [{ taxRate: 1900, net: 0, tax: 19_000 }] } as Partial<DocumentInput>,
      false,
    );
    const { document, positionen, amounts } = (await belege.getDocument(id))!;
    expect([document.gross, positionen[0]!.tax, amounts[0]!.tax]).toEqual([19_000, 19_000, 19_000]);
    await belege.bookDocument(actor, id);
    expect(await sql`select l.account, l.debit, l.credit from journal_lines l order by l.debit desc`).toEqual([
      { account: "1576", debit: 19_000, credit: 0 },
      { account: "1890", debit: 0, credit: 19_000 },
    ]);
    expect((await auswertungen.euerForYear(2026)).ausgaben.find((l) => l.key === "vorsteuer")?.amount).toBe(19_000);
  });

  it("archiviert nur erledigte Belege; ohne Zahlung stehen sie wieder unter „Gebucht“", async () => {
    await reset("SKR03");
    const software = [{ category: "software", net: 10_000 }] as Partial<Position>[];
    const [offen, privat, entwurf] = [await gebucht(software, { payment: "bank" }), await gebucht(software), await gebucht(software, {}, false)];
    const ergebnis = await belege.belegeSammeln(actor, [offen, privat, entwurf], { aktion: "archivieren" });
    expect(ergebnis.erledigt).toBe(1);
    expect(JSON.stringify(ergebnis)).toContain("noch nicht ganz bezahlt");
    expect(JSON.stringify(ergebnis)).toContain("noch nicht gebucht");
    const zeigt = async (status: "alle" | "gebucht" | "archiviert") => {
      const { documents, anzahl } = await belege.belegliste({ status } as never, "SKR03");
      return { ids: documents.map((b) => b.id), archiviert: anzahl.archiviert };
    };
    expect(await zeigt("gebucht")).toEqual({ ids: [offen], archiviert: 1 });
    expect(await zeigt("archiviert")).toEqual({ ids: [privat], archiviert: 1 });
    expect((await zeigt("alle")).ids).toHaveLength(3);
    expect((await belege.belegeSammeln(actor, [privat], { aktion: "zurueckholen" })).erledigt).toBe(1);
    expect((await zeigt("gebucht")).ids).toHaveLength(2);

    // Ein Merker an einem Beleg, der wieder offen ist, blendet ihn nicht aus
    await sql`insert into openbuch_beleg_angaben (document_id, archiviert_at) values (${offen}, now())`;
    expect((await zeigt("gebucht")).ids).toContain(offen);
  });
});

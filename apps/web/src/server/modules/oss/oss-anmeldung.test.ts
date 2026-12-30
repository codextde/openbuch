import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { HEUTE, ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* Schwelle, Anmeldung beim BZSt und § 3f UStG: was gilt, was in die Erklärung gehört und was daneben liegt; Regeln: packages/core/src/oss-registrierung.test.ts */
describe.skipIf(!testDatabaseUrl)("Anmeldung zum One-Stop-Shop (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let oss: typeof import("./index.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;
  const actor = "oss";
  const PRIVAT = { isPrivateCustomer: true, supplyKind: "electronic_or_distance" } as const;
  const Q3 = { jahr: 2026, quartal: 3 };
  const Q4 = { jahr: 2026, quartal: 4 };
  const seit = (ab: string) => oss.speichereOssWechsel(actor, { ab, verfahren: "zielland", grund: "schwelle" });
  const zurueck = (ab: string) => oss.speichereOssWechsel(actor, { ab, verfahren: "inland", grund: null });

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../rechnungen/index.ts");
    oss = await import("./index.ts");
    aufbau = await ossAufbau(sql);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await aufbau.firma();
  });

  it("Verkäufe ohne Rechnung zählen zur Schwelle, netto und nach dem Tag der Leistung: 60.500 € brutto in die Niederlande", async () => {
    await seit("2025-10-01");
    const [erster, zweiter, dienst] = await aufbau.umsaetze(
      { datum: "10.10.25", betrag: "48.400,00", zweck: "Auszahlung A" },
      { datum: "02.01.26", betrag: "12.100,00", zweck: "Auszahlung B" },
      { datum: "03.01.26", betrag: "121,00", zweck: "Auszahlung C" },
    );
    await aufbau.buche(erster!, 4_840_000, { oss: { land: "NL", leistungstag: "2025-10-08" } });
    await aufbau.buche(zweiter!, 1_210_000, { oss: { land: "NL", leistungstag: "2025-12-30" } });
    // Andere Leistungen hängen nicht an der Schwelle
    await aufbau.buche(dienst!, 12_100, { kategorie: "oss_dienst", oss: { land: "NL", leistungstag: "2025-12-31" } });
    const stand = await rechnungen.euSchwellenStand(2026);
    expect(stand).toMatchObject({ stufe: "vorjahr", vorjahr: { schwelle: 5_000_000 }, laufend: { schwelle: 0 } });
    expect(stand.rechnungen).toMatchObject([
      { quelle: "bank", id: zweiter, nummer: "02.01.2026", land: "NL", leistungstag: "2025-12-30", netto: 1_000_000 },
      { quelle: "bank", id: erster, netto: 4_000_000 },
    ]);
    await expect(zurueck("2026-01-01")).rejects.toThrow("2025 lagen deine Umsätze über der Schwelle");
  });

  it("Ab 2027 gilt mit der Anmeldung die Steuer des Ziellands, auch unter der Schwelle (§ 3f Satz 4 UStG)", async () => {
    const lyon = await aufbau.kunde();
    await oss.speichereOssAnmeldung(actor, { von: "2026-10-01", bis: null });
    const inland = { treatment: "regulaer", satz: 1900, euConsumer: PRIVAT } as const;
    await expect(aufbau.rechnung(lyon, { ...inland, tag: "2026-11-10" })).resolves.toMatchObject({ status: "final" });
    const imNeuenJahr = await aufbau.entwurf(lyon, { ...inland, tag: "2026-12-28" });
    await sql`update invoices set service_from = '2027-01-04', service_to = '2027-01-04' where id = ${imNeuenJahr}`;
    await expect(aufbau.festschreiben(imNeuenJahr)).rejects.toThrow("gilt hier die Steuer des Ziellands");
    await expect(zurueck("2027-01-01")).rejects.toThrow("schon die deutsche");
  });

  it("Nur für andere Leistungen angemeldet: Nullmeldung und Frist gibt es trotzdem, deutsche Rechnungen gehen bis Ende 2026", async () => {
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    const quartale = await oss.ossQuartale(HEUTE);
    expect(quartale.map((q) => [q.quartal, q.teilnahme, q.frist])).toEqual([
      [4, true, "2027-01-31"],
      [3, true, "2026-10-31"],
    ]);
    await aufbau.vermerken(Q3, "2026-10-20");
    expect((await oss.ossMeldung(Q3, HEUTE))!.meldung).toMatchObject({ zeilen: [], zahlbetrag: 0 });
    // Mit vermerkter Abgabe bleibt die Anmeldung stehen
    const [anmeldung] = await sql`select id from openbuch_oss_registrierungen`;
    await expect(oss.entferneOssAnmeldung(actor, anmeldung!.id)).rejects.toThrow("3. Quartal 2026");
    await expect(oss.speichereOssAnmeldung(actor, { von: "2026-12-01", bis: null })).rejects.toThrow("schon eine Anmeldung");
  });

  it("Ohne Anmeldung gibt es nichts zu vermerken; Umsätze vor ihr fehlen in der Erklärung und stehen im Hinweis", async () => {
    await seit("2026-07-01");
    await aufbau.rechnung(await aufbau.kunde(), { tag: "2026-07-10" });
    const q3 = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(q3).toMatchObject({ teilnahme: false, zeilen: [{ land: "FR", netto: 10_000 }] });
    expect(q3.hinweise.map((h) => h.text).join(" ")).toContain("keine Anmeldung beim BZSt");
    await expect(aufbau.vermerken(Q3, "2026-10-20")).rejects.toThrow("Trag zuerst deine Anmeldung");
    await oss.speichereOssAnmeldung(actor, { von: "2026-08-01", bis: null });
    const danach = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(danach).toMatchObject({ teilnahme: true, zeilen: [], belege: [] });
    expect(danach.hinweise.map((h) => h.text).join(" ")).toContain(
      "100,00\u00a0€ netto liegen vor deiner Anmeldung und fehlen hier. Erkläre diese Umsätze direkt in Frankreich",
    );
  });

  it("Rechnungen mit deutscher Steuer aus der Zeit nach dem Wechsel fallen auf, bis sie storniert sind", async () => {
    const lyon = await aufbau.kunde();
    const inland = { treatment: "regulaer", satz: 1900, euConsumer: PRIVAT } as const;
    await aufbau.rechnung(lyon, { ...inland, tag: "2026-06-30" });
    const falsch = await aufbau.rechnung(lyon, { ...inland, tag: "2026-07-15" });
    const sonstige = await aufbau.rechnung(lyon, { treatment: "eu_sonstige", satz: 0, euConsumer: PRIVAT, tag: "2026-08-15" });
    await aufbau.rechnung(lyon, { ...inland, tag: "2026-08-20", euConsumer: { isPrivateCustomer: true, supplyKind: "other_supply" } });
    expect(await rechnungen.ossMitDeutscherSteuer()).toEqual([]);
    await seit("2026-07-01");
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    expect(await rechnungen.ossMitDeutscherSteuer()).toMatchObject([
      { id: falsch.id, land: "FR", netto: 10_000, deutscheSteuer: true, ohneErsatz: null },
      { id: sonstige.id, deutscheSteuer: false },
    ]);
    expect((await oss.ossMeldung(Q3, HEUTE))!.hinweise.map((h) => h.text).join(" ")).toContain(
      "2 Rechnungen an Privatkunden stehen noch ohne die Steuer des Ziellands",
    );
    await rechnungen.cancelInvoice(actor, falsch.id, HEUTE);
    expect((await rechnungen.ossMitDeutscherSteuer()).map((r) => r.id)).toEqual([sonstige.id]);
  });

  it("Fristen: angemeldet auch ohne Umsätze eine Nullmeldung, mit Umsätzen ohne Anmeldung ein Hinweis darauf", async () => {
    const { listFristen } = await import("../finanzamt/index.ts");
    const fristen = async () => (await listFristen("2026-10-05")).filter((f) => f.art === "oss").map((f) => [f.datum, f.detail, f.status]);
    await seit("2026-07-01");
    expect(await fristen()).toEqual([]);
    // Nur andere Leistungen, die nicht an der Schwelle hängen
    await aufbau.rechnung(await aufbau.kunde(), { treatment: "oss_dienst" });
    expect(await fristen()).toEqual([["2026-10-31", expect.stringContaining("keine Anmeldung beim BZSt eingetragen"), "offen"]]);
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    expect(await fristen()).toEqual([["2026-10-31", expect.stringContaining("die Steuer zahlen"), "offen"]]);
    await aufbau.firma();
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    expect(await fristen()).toEqual([["2026-10-31", "Nullmeldung an das BZSt", "offen"]]);
  });

  it("„EU: Sonstige“ für Digitales an Privatkunden geht nach dem Wechsel nicht mehr durch", async () => {
    await seit("2026-07-01");
    const lyon = await aufbau.kunde();
    const digital = await aufbau.entwurf(lyon, { treatment: "eu_sonstige", satz: 0, euConsumer: PRIVAT });
    await expect(aufbau.festschreiben(digital)).rejects.toThrow("wähle bei Umsatzsteuer „Digitale Leistung mit Steuer des Ziellands“");
    await expect(
      aufbau.rechnung(lyon, { treatment: "eu_sonstige", satz: 0, euConsumer: { isPrivateCustomer: true, supplyKind: "other_supply" } }),
    ).resolves.toMatchObject({ status: "final" });
  });

  it("Berichtigungen nach dem Ende der Teilnahme stehen in keiner Erklärung mehr", async () => {
    await seit("2026-05-04");
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    const inv = await aufbau.rechnung(await aufbau.kunde());
    await aufbau.vermerken(Q3, "2026-10-20");
    const [anmeldung] = await sql`select id from openbuch_oss_registrierungen`;
    const beende = (bis: string) => oss.speichereOssAnmeldung(actor, { id: anmeldung!.id, von: "2026-07-01", bis });
    await expect(beende("2026-06-30")).rejects.toThrow("vor der Anmeldung");
    await beende("2026-09-30");
    await rechnungen.cancelInvoice(actor, inv.id, HEUTE);
    const berichtigung = { ...Q3, land: "FR", bisher: 2_000, berichtigt: 0 };
    const stand = await oss.ossStand(HEUTE);
    expect(stand.quartale.map((q) => [q.quartal, q.berichtigungen])).toEqual([[3, []]]);
    expect(stand.direkt).toEqual([berichtigung]);
    expect((await oss.ossMeldung(Q3, HEUTE))!.hinweise.map((h) => h.text).join(" ")).toContain("berichtigst du das direkt in diesem Land");
    // Mit einem offenen Quartal gehört sie dorthin
    await beende("2026-12-31");
    expect(await oss.ossStand(HEUTE)).toMatchObject({ direkt: [], quartale: [{ quartal: 4, berichtigungen: [berichtigung] }, { quartal: 3 }] });
    expect((await oss.ossMeldung(Q4, HEUTE))!.berichtigungen).toEqual([berichtigung]);
  });

  it("Abmelden über der Schwelle braucht erst den Eintrag dazu, sonst gälte wieder deutsche Steuer", async () => {
    await oss.speichereOssAnmeldung(actor, { von: "2026-07-01", bis: null });
    const lyon = await aufbau.kunde();
    const inland = { treatment: "regulaer", satz: 1900, euConsumer: PRIVAT, tag: "2026-11-10" } as const;
    await aufbau.rechnung(lyon, { ...inland, netto: 990_000 });
    const [anmeldung] = await sql`select id from openbuch_oss_registrierungen`;
    const beende = (bis: string) => oss.speichereOssAnmeldung(actor, { id: anmeldung!.id, von: "2026-07-01", bis });
    await beende("2026-12-31");
    await seit("2026-11-20");
    await aufbau.rechnung(lyon, { netto: 50_000, tag: "2026-11-20" });
    await expect(zurueck("2027-01-01")).rejects.toThrow("2026 lagen deine Umsätze über der Schwelle");
    // Nur angemeldet, ohne Eintrag: 2026 über der Schwelle, das Ende der Teilnahme brächte sonst die deutsche Steuer zurück
    await sql`delete from openbuch_oss_wechsel`;
    await expect(beende("2027-03-31")).rejects.toThrow("Trag zuerst „Schwelle überschritten“");
  });
});

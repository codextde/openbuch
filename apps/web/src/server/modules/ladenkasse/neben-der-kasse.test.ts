import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { eroeffne, laden, lea, stelle } from "./test/laden.ts";
import { rechnung } from "./test/rechnung.ts";

/* Bargeld von Kunden neben einer laufenden Kasse: abgelehnt, oder mit Grund gebucht und für die Prüfung aufgelistet */

describe.skipIf(!testDatabaseUrl)("Bargeld an der Ladenkasse vorbei (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);
  afterEach(() => void vi.useRealTimers());
  const heute = "2027-01-04";
  const steuer = { behandlung: "regulaer", steuersatz: 1900 } as const;
  const kassenbuch = async () => (await l.sql<{ n: number }[]>`select count(*)::int as n from cash_entries`)[0]!.n;
  const auffaellig = async () =>
    (await l.kasse.bereiteExportVor(lea.id, { kasseId: l.kasseId, von: "2027-01-01", bis: "2027-01-31" }, l.jetzt)).besonderheiten
      .filter(({ titel }) => titel.startsWith("Geld von Kunden"))
      .flatMap(({ zeilen }) => zeilen);

  it("nimmt auf gestern datiertes Bargeld nur mit einem Grund, und der steht im Export", async () => {
    const einnahme = { date: "2027-01-03", amount: 25_00, text: "Kerzen", steuer };
    for (const nachtrag of [undefined, "", "xx"])
      await expect(l.bank.createCashIncome(lea.id, { ...einnahme, ...(nachtrag === undefined ? {} : { nachtrag }) }, heute)).rejects.toMatchObject({
        felder: ["nachtrag"],
      });
    const invoiceId = await rechnung();
    const bar = { invoiceId, date: "2027-01-03", amount: 119_00 };
    await expect(l.bank.createCashInvoiceEntry(lea.id, bar, heute)).rejects.toThrow("warum du es erst jetzt einträgst");
    expect(await kassenbuch()).toBe(0);
    await l.bank.createCashIncome(lea.id, { ...einnahme, nachtrag: "Zettel lag in der Schublade" }, heute);
    await l.bank.createCashInvoiceEntry(lea.id, { ...bar, nachtrag: "Quittung vergessen" }, heute);
    const zeilen = await auffaellig();
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]).toContain("Zettel lag in der Schublade");
    expect(zeilen[1]).toContain("Quittung vergessen");
    // Auch an der Datenbank vorbei gibt es keine alte Zeile ohne Grund
    await expect(
      l.sql`insert into cash_entries (number, date, amount, kind, text, tax_treatment, tax_rate) values (9, '2027-01-03', 100, 'einnahme', 'x', 'regulaer', 1900)`,
    ).rejects.toThrow("Bargeld von Kunden geht über die Ladenkasse");
  });

  it("nimmt eine Tageseinnahme nur als Abschluss einer anderen Kasse mit Namen und Nummer", async () => {
    const tag = { datum: heute, umsaetze: [{ steuer, betrag: 25_00 }] };
    for (const halb of [
      { kasse: "Kasse 2", zNummer: null },
      { kasse: "", zNummer: 7 },
      { kasse: "", zNummer: null },
    ])
      await expect(l.bank.bucheTageseinnahme(lea.id, { ...tag, ...halb }, heute)).rejects.toMatchObject({ felder: ["kasse", "zNummer"] });
    expect(await kassenbuch()).toBe(0);
    await l.bank.bucheTageseinnahme(lea.id, { ...tag, kasse: "Kasse 2", zNummer: 7 }, heute);
    expect(await auffaellig()).toEqual([expect.stringMatching(/25,00.*Abschluss einer anderen Kasse: Kasse 2, Z 7/)]);
  });

  it("will auch zum Z-Bon aus der Zeit vor der Kasse einen Grund und listet ihn", async () => {
    const tag = { datum: "2027-01-03", kasse: "Kasse 3", zNummer: 1, umsaetze: [{ steuer, betrag: 25_00 }] };
    await expect(l.bank.bucheTageseinnahme(lea.id, tag, heute)).rejects.toMatchObject({ felder: ["nachtrag"] });
    expect(await kassenbuch()).toBe(0);
    await l.bank.bucheTageseinnahme(lea.id, { ...tag, nachtrag: "Z-Bon kam mit der Post" }, heute);
    expect(await auffaellig()).toEqual([expect.stringMatching(/Aus der Zeit vor der Ladenkasse: .*Kasse 3 \(Z-Bon kam mit der Post\), vom 03\.01\.2027/)]);
    // Auch an der Datenbank vorbei reichen Name und Nummer nicht für einen Tag vor der Kasse
    await expect(
      l.sql.begin(async (sql) => {
        const [zeile] = await sql<{ id: string }[]>`insert into cash_entries (number, date, amount, kind, text, tax_treatment, tax_rate)
          values (9, '2027-01-03', 100, 'einnahme', 'x', 'regulaer', 1900) returning id`;
        const [am] = await sql<{ id: string }[]>`insert into openbuch_tageseinnahmen (date, kasse, z_nummer, bestand, created_by)
          values ('2027-01-03', 'Kasse 4', 2, 0, 'test') returning id`;
        await sql`insert into openbuch_tageseinnahme_zeilen (cash_entry_id, tageseinnahme_id) values (${zeile!.id}, ${am!.id})`;
      }),
    ).rejects.toThrow("Bargeld von Kunden geht über die Ladenkasse");
  });

  it("liest die Abschlüsse einer anderen Kasse von davor ein und listet sie als eingelesen", async () => {
    const datei = new TextEncoder().encode("Datum;Z-Nummer;Kasse;Umsatz 19 %\r\n02.01.2027;5;K1;119,00");
    const klein = await (await import("../stammdaten/index.ts")).kleinunternehmerStand();
    const { tage } = await l.bank.zeigeKassenimport(datei, klein, heute, []);
    await l.bank.bucheKassenimport(lea.id, datei, { kassen: { K1: "Theke" }, anbieter: {}, tage: tage.map(({ id }) => id) }, klein, heute);
    expect(await auffaellig()).toEqual([expect.stringMatching(/119,00.*Theke \(Eingelesen aus dem Export einer anderen Kasse\)/)]);
  });

  it("fragt bei „Privat erhalten“, ob es bar war: bar geht nur über die Kasse, das andere steht im Export", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: l.jetzt });
    const invoiceId = await rechnung();
    const zahlung = { id: crypto.randomUUID(), invoiceId, datum: heute, betrag: 119_00 };
    await expect(l.bank.privatZahlen(lea.id, zahlung)).rejects.toMatchObject({ felder: ["womit"] });
    await expect(l.bank.privatZahlen(lea.id, { ...zahlung, womit: "bar" })).rejects.toThrow("über die Ladenkasse „Tresen“");
    expect(await l.sql`select 1 from bank_manual_entries`).toHaveLength(0);
    await l.bank.privatZahlen(lea.id, { ...zahlung, womit: "konto" });
    expect(await auffaellig()).toEqual([expect.stringMatching(/119,00.*Auf ein privates Konto: .*auf ein privates Konto, vom 04\.01\.2027/)]);
  });

  it("listet auch, was jemand während des Betriebs mit einem früheren Datum auf ein privates Konto bucht", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: l.jetzt });
    const invoiceId = await rechnung();
    await l.bank.privatZahlen(lea.id, { id: crypto.randomUUID(), invoiceId, datum: "2027-01-03", betrag: 119_00, womit: "konto" });
    expect(await auffaellig()).toEqual([expect.stringMatching(/119,00.*Auf ein privates Konto: .*vom 03\.01\.2027/)]);
  });

  it("listet eine bar erhaltene Kaution, obwohl sie kein Umsatz ist", async () => {
    const { db } = await import("../../db/index.ts");
    const { postenAnlegen } = await import("../posten/index.ts");
    const { id: postenId } = await postenAnlegen(lea.id, {
      id: crypto.randomUUID(),
      art: "kautionErhalten",
      bezeichnung: "Kaution Leihgerät",
      partner: "Gasthof Muster",
      beginn: heute,
    });
    const buche = (amount: number) => db.transaction((tx) => l.bank.buchePostenBarIn(tx, { postenId, date: heute, amount }, heute));
    await buche(200_00);
    await buche(-50_00);
    expect(await auffaellig()).toEqual([expect.stringMatching(/200,00.*Bar, kein Umsatz: Kaution erhalten, Kaution Leihgerät/)]);
  });

  it("findet einen Nachtrag auch in dem Zeitraum, in dem ihn jemand eingetragen hat", async () => {
    await l.bank.createCashIncome(lea.id, { date: "2026-12-30", amount: 77_00, text: "Kerzen", steuer, nachtrag: "Zettel gefunden" }, heute);
    const im = async (von: string, bis: string) => (await l.bank.ladenbuch.nebenDerLadenkasse({ von, bis })).map(({ betrag }) => betrag);
    // created_at setzt die Datenbank, nach der echten Uhr
    const [am] = await l.sql<{ tag: string }[]>`select (created_at at time zone 'Europe/Berlin')::date::text as tag from cash_entries`;
    expect(await im(am!.tag, am!.tag)).toEqual([77_00]);
    expect(await im("2026-12-30", "2026-12-30")).toEqual([77_00]);
    expect(await im("2026-11-01", "2026-11-30")).toEqual([]);
  });

  it("übernimmt Bargeld aus einem anderen Programm nur aus der Zeit vor der Kasse und kennzeichnet es", async () => {
    const { db } = await import("../../db/index.ts");
    const importiere = (date: string) =>
      db.transaction((tx) => l.bank.addImportedCashEntries(tx, [{ date, amount: 25_00, text: "Barverkauf Kerzen", journalEntryId: null as never }]));
    await expect(importiere(heute)).rejects.toThrow("über die Ladenkasse „Tresen“");
    await importiere("2027-01-02");
    expect(await auffaellig()).toEqual([expect.stringContaining("Übernommen aus einem anderen Programm")]);
  });

  it("nimmt eine an der Kasse bezahlte Rechnung nur mit dem Storno an der Kasse zurück", async () => {
    const invoiceId = await rechnung();
    const { vorgangId } = await l.kasse.kassiereRechnung(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, invoiceId, betrag: 119_00 }, l.jetzt);
    const [zeile] = await l.sql<{ id: string }[]>`select id from cash_entries`;
    await expect(l.bank.reverseCashEntry(lea.id, zeile!.id, heute)).rejects.toThrow("Storniere dort den Beleg 1");
    await expect(l.bank.storniereKassenzeile(lea.id, { id: zeile!.id, grund: "Doch nicht" }, heute)).rejects.toThrow("Storniere dort den Beleg 1");
    expect(await kassenbuch()).toBe(1);
    await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId, grund: "Doch Überweisung" }, l.jetzt);
    expect(await kassenbuch()).toBe(2);
  });

  it("lässt auch nach der Außerbetriebnahme nichts rückwirkend an der Kasse vorbei", async () => {
    stelle(l, "2027-01-06");
    await l.kasse.nimmAusserBetrieb(lea.id, { id: l.kasseId, grund: "Laden zu" }, l.jetzt);
    const einnahme = { amount: 25_00, text: "Kerzen", steuer };
    await expect(l.bank.createCashIncome(lea.id, { ...einnahme, date: "2027-01-05" }, "2027-01-07")).rejects.toThrow("über die Ladenkasse „Tresen“");
    await l.bank.createCashIncome(lea.id, { ...einnahme, date: "2027-01-07" }, "2027-01-07");
  });
});

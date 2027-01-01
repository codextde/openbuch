import { ACCOUNTS, addDays, KAPITAL_KONTEN, type Kontenrahmen, kontoImKontenrahmen, wirtschaftsjahrZu } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { today } from "../../../today.ts";

/*
 * Kontenrahmen wechseln, wenn bilanziert wird: nach dem Jahresabschluss und vor der ersten Buchung des neuen Wirtschaftsjahres. Die
 * Tage sind echt, denn die Datenbank prüft dieselbe Sperre mit der Uhr des Servers.
 */
describe.skipIf(!testDatabaseUrl)("Kontenrahmen wechseln mit Bilanz (Postgres)", () => {
  let sql: postgres.Sql;
  let a: typeof import("../index.ts");
  let buch: typeof import("../../buchhaltung/index.ts");
  let abschluss: typeof import("../../jahresabschluss/index.ts");
  let jahreserklaerung: typeof import("../../jahreserklaerung/index.ts");
  let withActor: typeof import("../../../db/actor.ts").withActor;
  const actor = "test:wechsel";
  const heute = today();
  // Ein abweichendes Wirtschaftsjahr, das in diesem Monat begonnen hat
  const abweichend = heute.slice(5, 7) === "01" ? 7 : Number(heute.slice(5, 7));

  beforeAll(async () => {
    sql = await setupTestDb();
    a = await import("../index.ts");
    buch = await import("../../buchhaltung/index.ts");
    abschluss = await import("../../jahresabschluss/index.ts");
    jahreserklaerung = await import("../../jahreserklaerung/index.ts");
    ({ withActor } = await import("../../../db/actor.ts"));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_kontenrahmen_vortraege, openbuch_kontenrahmen_konten, own_accounts, openbuch_partner_contributions,
      openbuch_partner_details, gbr_shares, gbr_partners, accounting_transitions, year_closings, journal_lines, journal_entries, company cascade`;
  });

  const jahrDavor = (beginnMonat: number) => {
    const jetzt = wirtschaftsjahrZu(heute, { beginnMonat });
    return { jetzt, davor: wirtschaftsjahrZu(addDays(jetzt.von, -1), { beginnMonat }) };
  };

  const firma = (kr: Kontenrahmen, rechtsform: string, beginnMonat: number) =>
    sql`insert into company (id, name, rechtsform, kontenrahmen, versteuerung, einkunftsart, wirtschaftsjahr_beginn)
      values (1, 'Nordlicht', ${rechtsform}, ${kr}, 'soll', 'gewerbe', ${beginnMonat})`;

  const buche = (date: string, zeilen: [konto: string, saldo: number][], partner: number | null = null) =>
    withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        date,
        description: "Test",
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        gbrPartnerNumber: partner,
        lines: zeilen.map(([account, saldo]) => ({ account, debit: Math.max(saldo, 0), credit: Math.max(-saldo, 0), taxCode: null })),
      }),
    );

  /** Zwei Jahre einer GmbH: Gründung und Verlust, danach Gewinn mit offener Rechnung */
  async function gmbh(kr: Kontenrahmen, beginnMonat = 1) {
    await firma(kr, "gmbh", beginnMonat);
    const { davor } = jahrDavor(beginnMonat);
    const [k, kapital] = [ACCOUNTS[kr], KAPITAL_KONTEN[kr]];
    const frueher = addDays(davor.von, -40);
    await buche(frueher, [
      [k.bank, 2_500_000],
      [kapital.gezeichnet, -2_500_000],
    ]);
    await buche(frueher, [
      [kr === "SKR03" ? "4930" : "6815", 100_000],
      [k.bank, -100_000],
    ]);
    await buche(addDays(davor.von, 20), [
      [k.forderungen, 1_190_000],
      [k.erloese[1900], -1_000_000],
      [k.ust[1900], -190_000],
    ]);
    return { k, davor };
  }

  const abschliessen = (jahr: number) => abschluss.closeYear(actor, jahr, heute);
  const liste = (jahr: number, beginnMonat: number) => buch.saldenliste(buch.ledgerRange({ beginnMonat }, jahr), {});
  const wechsle = (von: Kontenrahmen, bestaende: Record<string, string> = {}) => a.wechsleKontenrahmen(actor, { von, nummern: {}, bestaende }, heute);
  const fehler = async (aenderung: Promise<unknown>) =>
    aenderung.then(
      () => "",
      (e: unknown) => (e as Error).message,
    );

  it.each([
    ["SKR03", "SKR04", 1],
    ["SKR04", "SKR03", 1],
    ["SKR03", "SKR04", abweichend],
    ["SKR04", "SKR03", abweichend],
  ] as const)("GmbH %s → %s, Beginn im Monat %i: Bestände laufen weiter, das alte Jahr bleibt", async (alt, neu, beginnMonat) => {
    const { k, davor } = await gmbh(alt, beginnMonat);
    expect((await a.settingsLocks(heute)).kontenrahmen).toMatch(/noch nicht abgeschlossen/);
    await expect(wechsle(alt)).rejects.toThrow(/noch nicht abgeschlossen/);
    expect(await fehler(sql`update company set kontenrahmen = ${neu}`)).toMatch(/noch nicht abgeschlossen/);
    await abschliessen(davor.jahr);
    expect((await a.settingsLocks(heute)).kontenrahmen).toBeNull();

    const vorher = await abschluss.jahresabschluss(davor.jahr, heute);
    const buchungen = await sql`select id, kontenrahmen, locked_at from journal_entries order by id`;
    const vorschau = await a.kontenrahmenVorschau(heute);
    expect(vorschau).toMatchObject({ bilanz: true, sperre: null, ab: jahrDavor(beginnMonat).jetzt.von });
    expect(vorschau.bestaende.every((b) => b.neu !== null)).toBe(true);
    expect(vorschau.bestaende.reduce((summe, b) => summe + b.saldo, 0)).toBe(0);
    await wechsle(alt);

    // Das neue Jahr beginnt mit denselben Beträgen auf den neuen Konten, ohne eine Buchung
    const n = ACCOUNTS[neu];
    const eroeffnung = await liste(davor.jahr + 1, beginnMonat);
    expect(eroeffnung.every((z) => z.kontenrahmen === neu)).toBe(true);
    expect(Object.fromEntries(eroeffnung.map((z) => [z.account, z.eroeffnung]))).toEqual({
      [n.bank]: 2_400_000,
      [n.forderungen]: 1_190_000,
      [n.ust[1900]]: -190_000,
      [KAPITAL_KONTEN[neu].gezeichnet]: -2_500_000,
      // Verlust und Gewinn der beiden Jahre stehen zusammen im Ergebnisvortrag wie ohne Wechsel
      [kontoImKontenrahmen(alt, neu, alt === "SKR03" ? "0860" : "2970")!]: -900_000,
    });
    expect(await sql`select id, kontenrahmen, locked_at from journal_entries order by id`).toEqual(buchungen);

    // Der Abschluss des alten Jahres rechnet weiter in seinem Kontenrahmen
    const nachher = await abschluss.jahresabschluss(davor.jahr, heute);
    expect(nachher).toEqual(vorher);
    expect(vorher).toMatchObject({ bilanzierend: true, kontenrahmen: alt, status: { intact: true } });
    const jetzt = await abschluss.jahresabschluss(davor.jahr + 1, heute);
    expect(jetzt.bilanzierend && [jetzt.kontenrahmen, jetzt.report.aktiva, jetzt.report.passiva]).toEqual([neu, 3_590_000, 3_590_000]);

    // Die Zahlung gleicht die alte Forderung auf dem neuen Konto aus; danach steht der Wechsel fest
    await buche(heute, [
      [n.bank, 1_190_000],
      [n.forderungen, -1_190_000],
    ]);
    const salden = new Map((await liste(davor.jahr + 1, beginnMonat)).map((z) => [z.account, z.saldo]));
    expect([salden.get(n.bank), salden.get(n.forderungen)]).toEqual([3_590_000, 0]);
    await expect(wechsle(neu)).rejects.toThrow(/gibt es schon Buchungen/);
    expect(await fehler(sql`update company set kontenrahmen = ${alt}`)).toMatch(/gibt es schon Buchungen/);
    expect(await fehler(sql`delete from openbuch_kontenrahmen_vortraege`)).toMatch(/steht fest/);
    await expect(
      buche(davor.bis, [
        [k.bank, 100],
        [k.forderungen, -100],
      ]),
    ).rejects.toThrow(/abgeschlossen/);
  });

  it("zurück geht es, solange im neuen Jahr nichts gebucht ist; ein zweiter Wechsel zur selben Zeit wird abgelehnt", async () => {
    const { davor } = await gmbh("SKR03");
    await abschliessen(davor.jahr);
    const vorher = await liste(davor.jahr + 1, 1);
    const ergebnisse = await Promise.allSettled([wechsle("SKR03"), wechsle("SKR03")]);
    expect(ergebnisse.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await wechsle("SKR04");
    expect(await liste(davor.jahr + 1, 1)).toEqual(vorher);
    expect(await sql`select 1 from openbuch_kontenrahmen_vortraege`).toHaveLength(0);
    await wechsle("SKR03");
    expect((await liste(davor.jahr + 1, 1)).every((z) => z.kontenrahmen === "SKR04")).toBe(true);
  });

  it("ein Bestand ohne Konto gleicher Bedeutung braucht deine Wahl, und sie muss in denselben Posten der Bilanz", async () => {
    const { k, davor } = await gmbh("SKR03");
    // 0500 kennt OpenBuch nicht: Anteile an verbundenen Unternehmen im Anlagevermögen
    await buche(addDays(davor.von, 30), [
      ["0500", 500_000],
      [k.bank, -500_000],
    ]);
    await abschliessen(davor.jahr);
    const [offen] = (await a.kontenrahmenVorschau(heute)).bestaende.filter((b) => b.neu === null);
    expect(offen).toMatchObject({ konto: "0500", saldo: 500_000 });
    await expect(wechsle("SKR03")).rejects.toThrow(/Konto 0500 gibt es im SKR04 kein eindeutiges Konto/);
    await expect(wechsle("SKR03", { "0500": "4400" })).rejects.toThrow(/kein Bestandskonto/);
    await expect(wechsle("SKR03", { "0500": "3300" })).rejects.toThrow(/anderen Posten/);
    expect((await sql`select kontenrahmen from company`)[0]!.kontenrahmen).toBe("SKR03");
    await wechsle("SKR03", { "0500": "0800" });
    expect((await liste(davor.jahr + 1, 1)).find((z) => z.account === "0800")?.eroeffnung).toBe(500_000);
  });

  it("Einzelunternehmen mit Bilanz: das Kapital läuft mit den Entnahmen auf einem eigenen Konto weiter, im ersten Bilanzjahr bleibt der Rahmen", async () => {
    const { jetzt, davor } = jahrDavor(1);
    const beginn = (jahr: number) =>
      sql.begin(async (tx) => {
        await tx`insert into company (id, name, rechtsform, kontenrahmen, versteuerung, einkunftsart, bilanz_ab_jahr, bilanz_einstieg)
          values (1, 'Nordlicht', 'einzelunternehmen', 'SKR03', 'soll', 'gewerbe', ${jahr}, 'direkt')`;
        await tx`insert into accounting_transitions (year, kind, balances, corrections) values (${jahr}, 'direkt', '[]', '[]')`;
      });
    await beginn(jetzt.jahr);
    expect(await fehler(sql`update company set kontenrahmen = 'SKR04'`)).toMatch(/bleibt in ihrem ersten Jahr/);
    await leeren(sql)`truncate accounting_transitions, company cascade`;

    await beginn(davor.jahr);
    const { createOwnAccount } = await import("../../eigene-konten/index.ts");
    await createOwnAccount(actor, { account: "1801", name: "Entnahmen Haushalt", parentCategory: "privatentnahmen" } as never);
    const k = ACCOUNTS.SKR03;
    await buche(addDays(davor.von, 3), [
      [k.bank, 900_000],
      [k.privateinlagen, -900_000],
    ]);
    await buche(addDays(davor.von, 5), [
      ["1801", 40_000],
      [k.bank, -40_000],
    ]);
    await abschliessen(davor.jahr);
    const vorschau = await a.kontenrahmenVorschau(heute);
    expect(vorschau.eigene).toMatchObject([{ account: "1801", vorschlag: "2101" }]);
    expect(vorschau.bestaende).toMatchObject([
      { konto: "0881", saldo: -860_000, neu: "2011" },
      { konto: "1200", saldo: 860_000, neu: "1800" },
    ]);
    await wechsle("SKR03");
    expect((await liste(jetzt.jahr, 1)).map((z) => [z.account, z.eroeffnung])).toEqual([
      ["1800", 860_000],
      ["2011", -860_000],
    ]);
  });

  it.each([
    ["SKR03", "SKR04"],
    ["SKR04", "SKR03"],
  ] as const)("OHG %s → %s: jeder Gesellschafter beginnt mit seinem Kapital", async (alt, neu) => {
    await firma(alt, "ohg", 1);
    const { gesellschafterSpeichern } = await import("../../stammdaten/index.ts");
    const leer = { street: "", postalCode: "", city: "", country: "DE", taxNumber: "", taxOffice: "", taxId: "", birthDate: null, receivesNotices: false };
    for (const [number, name] of [
      [1, "Vera"],
      [2, "Viktor"],
    ] as const)
      await gesellschafterSpeichern(actor, { ...leer, number, name, role: "vollhafter", person: "natuerlich", enteredOn: null, leftOn: null });
    const { davor } = jahrDavor(1);
    const k = ACCOUNTS[alt];
    const tag = addDays(davor.von, 10);
    await buche(
      tag,
      [
        [k.bank, 500_000],
        [k.privateinlagen, -500_000],
      ],
      1,
    );
    await buche(
      tag,
      [
        [k.bank, 300_000],
        [k.privateinlagen, -300_000],
      ],
      2,
    );
    await buche(
      tag,
      [
        [k.privatentnahmen, 80_000],
        [k.bank, -80_000],
      ],
      2,
    );
    await sql`insert into year_closings (year) values (${davor.jahr})`;
    const kapital = async () =>
      (await jahreserklaerung.kapitalkonten(davor.jahr + 1)).rows.map((r) => [r.gesellschafter.name, r.eigenkapital.anfang, r.eigenkapital.ende]);
    const vorher = await kapital();
    expect(vorher).toEqual([
      ["Vera", 500_000, 500_000],
      ["Viktor", 220_000, 220_000],
    ]);
    await wechsle(alt);
    expect(await kapital()).toEqual(vorher);
    expect((await jahreserklaerung.kapitalkonten(davor.jahr)).rows.map((r) => r.eigenkapital.ende)).toEqual([500_000, 220_000]);
    expect((await liste(davor.jahr + 1, 1)).map((z) => [z.account, z.saldo])).toEqual(
      [
        [ACCOUNTS[neu].bank, 720_000],
        [neu === "SKR03" ? "0880" : "2010", -720_000],
      ].sort(([x], [y]) => String(x).localeCompare(String(y))),
    );
  });

  it("offene Löhne und Steuerrückstellungen aus der Zeit davor bleiben offen", async () => {
    const { k, davor } = await gmbh("SKR03");
    await buche(davor.bis, [
      ["4120", 300_000],
      ["1740", -300_000],
    ]);
    await buche(davor.bis, [
      ["2200", 90_000],
      ["0963", -90_000],
    ]);
    expect(k.bank).toBe("1200");
    await abschliessen(davor.jahr);
    await wechsle("SKR03");
    const { offeneLohnposten } = await import("../../lohnbuero/offen.ts");
    expect((await offeneLohnposten("SKR04")).gesamt.netto).toBe(300_000);
    const { lohnverbindlichkeitSaldo } = await import("../../lohn/index.ts");
    const { db } = await import("../../../db/index.ts");
    expect(await lohnverbindlichkeitSaldo(db, "3720", "SKR04")).toBe(300_000);
  });
});

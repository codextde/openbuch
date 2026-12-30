import { ebilanzPruefen } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

const actor = "test-user";
const heute = "2027-02-01";

/** Ein Jahr einer KG vom Kapital bis zum Abschluss: Einlagen, Entnahme, Vergütung, Verteilung, Vortrag, Sperre */
describe.skipIf(!testDatabaseUrl)("Personengesellschaft mit Bilanz (Postgres)", () => {
  let sql: postgres.Sql;
  let stammdaten: typeof import("../../stammdaten/index.ts");
  let jahr: typeof import("../index.ts");
  let buch: typeof import("../../buchhaltung/index.ts");
  let abschluss: typeof import("../../jahresabschluss/index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    stammdaten = await import("../../stammdaten/index.ts");
    jahr = await import("../index.ts");
    buch = await import("../../buchhaltung/index.ts");
    abschluss = await import("../../jahresabschluss/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate journal_lines, journal_entries, year_closings, accounting_transitions, openbuch_profit_rules, openbuch_profit_advances, openbuch_profit_distributions,
      openbuch_partner_contributions, openbuch_partner_details, gbr_assignments, gbr_special_items, gbr_shares, gbr_partners, company cascade`;
  });

  const person = (number: number, name: string, role: "vollhafter" | "teilhafter", art: "natuerlich" | "koerperschaft" = "natuerlich") =>
    stammdaten.gesellschafterSpeichern(actor, {
      number,
      name,
      role,
      person: art,
      street: "",
      postalCode: "",
      city: "",
      country: "DE",
      taxNumber: "",
      taxOffice: "",
      taxId: "",
      birthDate: null,
      enteredOn: null,
      leftOn: null,
      receivesNotices: false,
      neu: true,
    });

  async function kg(kontenrahmen: "SKR03" | "SKR04") {
    await sql`insert into company (id, name, rechtsform, kontenrahmen, einkunftsart, versteuerung) values (1, 'Nordlicht', 'gmbh_co_kg', ${kontenrahmen}, 'gewerbe', 'soll')`;
    await person(1, "Nordlicht Verwaltungs GmbH", "vollhafter", "koerperschaft");
    await person(2, "Karla Kommanditistin", "teilhafter");
    await person(3, "Kurt Kommanditist", "teilhafter");
    await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: 2, validFrom: "2026-01-01", agreed: 60_000_00, liability: 6_000_00 });
    await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: 3, validFrom: "2026-01-01", agreed: 40_000_00, liability: 4_000_00 });
  }

  /** Buchung am Hauptbuch vorbei an den Formularen, wie sie Bank und Belege machen */
  const buche = async (date: string, soll: string, haben: string, cent: number, partner?: number) => {
    const { withActor } = await import("../../../db/actor.ts");
    return withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        date,
        description: "Test",
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        gbrPartnerNumber: partner ?? null,
        lines: [
          { account: soll, debit: cent, credit: 0, taxCode: null },
          { account: haben, debit: 0, credit: cent, taxCode: null },
        ],
      }),
    );
  };
  const KONTEN = {
    SKR03: { bank: "1200", erloes: "8400", aufwand: "4980", entnahme: "1800", einlage: "1890", variabelTH: "9141" },
    SKR04: { bank: "1800", erloes: "4400", aufwand: "6300", entnahme: "2100", einlage: "2180", variabelTH: "9141" },
  } as const;

  it.each(["SKR03", "SKR04"] as const)("KG in %s: vom Kapital bis zum Abschluss", async (kr) => {
    const k = KONTEN[kr];
    await kg(kr);
    await jahr.einlageBuchen(actor, { partnerNumber: 2, date: "2026-01-02" }, heute);
    await jahr.einlageBuchen(actor, { partnerNumber: 3, date: "2026-01-02" }, heute);
    await expect(jahr.einlageBuchen(actor, { partnerNumber: 3, date: "2026-01-02" }, heute)).rejects.toThrow("schon gebucht");
    // Einzahlung über die Bank: wird beim Kommanditisten zu 1990/2580, dann auf die ausstehende Einlage umgebucht
    await buche("2026-01-05", k.bank, k.einlage, 60_000_00, 2);
    await jahr.kapitalUmbuchen(actor, { partnerNumber: 2, date: "2026-01-05", von: "darlehen", nach: "ausstehend", amount: 60_000_00 }, heute);
    await buche("2026-06-30", k.bank, k.erloes, 200_000_00);
    await buche("2026-07-31", k.aufwand, k.bank, 50_000_00);
    await buche("2026-08-31", k.entnahme, k.bank, 5_000_00, 2);

    const liste = await buch.saldenliste({ from: "2026-01-01", to: "2027-01-01" });
    const konto = (nr: string) => liste.find((z) => z.account === nr)?.saldo;
    expect(konto(kr === "SKR03" ? "1900" : "2500")).toBe(5_000_00);
    expect(konto(k.entnahme)).toBeUndefined();

    // 24.000 Tätigkeit an Karla waren als sonstiger Aufwand gebucht
    await jahr.verguetungBuchen(actor, { partnerNumber: 2, date: "2026-12-31", art: "taetigkeit", amount: 24_000_00, konto: k.aufwand }, heute);

    await jahr.verteilungSpeichern(actor, {
      year: 2026,
      regel: { zins: 500, zinsBasis: "fest", nurAusGewinn: true, gewinnVollhafter: "darlehen", gewinnTeilhafter: "darlehen", verlustkonto: false },
      vorab: [{ partner: 1, art: "haftung", betrag: 1_250_00 }],
      schluessel: [
        { partnerNumber: 1, weight: 0 },
        { partnerNumber: 2, weight: 60 },
        { partnerNumber: 3, weight: 40 },
      ],
    });
    const vorher = await jahr.verteilung(2026);
    expect(vorher.ergebnis).toBe(150_000_00);
    // Ein Kapital zu Jahresbeginn gab es noch nicht, also keine Zinsen
    expect(vorher.rows.map((r) => r.anteil.gesamt)).toEqual([1_250_00, 89_250_00, 59_500_00]);
    const offen = await abschluss.jahresabschluss(2026, heute);
    expect(offen.bilanzierend && offen.issues.map((i) => i.text).join()).toContain("noch nicht auf die Gesellschafter verteilt");
    await expect(abschluss.closeYear(actor, 2026, heute)).rejects.toThrow("noch nicht auf die Gesellschafter verteilt");

    await jahr.verteilungBuchen(actor, 2026, heute);
    await jahr.verteilungBuchen(actor, 2026, heute);
    const [anzahl] = await sql`select count(*)::int as n from journal_entries where description like 'Gewinnanteil%'`;
    expect(anzahl!.n).toBe(6);
    expect((await jahr.verteilung(2026)).gebucht).toMatchObject({ betrag: 150_000_00, aktuell: true });

    const konten = await jahr.kapitalkonten(2026);
    const karla = konten.rows[1]!;
    expect(karla.konten.fest).toMatchObject({ anfang: 0, einlagen: 0, umbuchungen: 60_000_00, ende: 60_000_00 });
    expect(karla.konten.ausstehend?.ende).toBe(0);
    expect(karla.konten.darlehen).toMatchObject({ einlagen: 60_000_00, entnahmen: -5_000_00, umbuchungen: -60_000_00, ergebnis: 89_250_00, ende: 84_250_00 });
    expect(konten.rows[2]!.konten.ausstehend?.ende).toBe(-40_000_00);
    expect(konten.ohneZuordnung).toEqual([]);

    // Feststellung: steuerlicher Gewinn je Person mit Vergütung, Gewerbesteuer der Gesellschaft mit Freibetrag 24.500
    const feststellung = await jahr.gbrFeststellung(2026, await jahr.gesamthandsgewinn(2026));
    expect(feststellung.rows.map((r) => r.gewinnGesamt)).toEqual([1_250_00, 113_250_00, 59_500_00]);
    const gewst = await jahr.gbrGewerbesteuerJahr(2026, 150_000_00);
    expect(gewst).not.toBeNull();
    await jahr.saveGbrGewerbesteuerAngaben(actor, 2026, { hebesatz: 400, verlustvortrag: 0, kuerzungen: 0, gewstBescheid: null } as never);
    const steuer = await jahr.gbrGewerbesteuerJahr(2026, 150_000_00);
    // (150.000 + 24.000 − 24.500) × 3,5 % = 5.232,50 → 5.232
    expect(steuer?.steuer).toMatchObject({ sonderergebnis: 24_000_00, freibetrag: 24_500_00, messbetrag: 5_232_00, gewst: 20_928_00 });
    expect(steuer?.anteile.map((a) => a.prozent)).toEqual([0, 6000, 4000]);

    await abschluss.closeYear(actor, 2026, heute);
    const folge = await jahr.kapitalkonten(2027);
    expect(folge.rows.map((r) => r.konten.darlehen?.anfang ?? 0)).toEqual([1_250_00, 84_250_00, 59_500_00]);
    const vortrag = await buch.saldenliste({ from: "2027-01-01", to: "2028-01-01" });
    expect(vortrag.reduce((s, z) => s + z.eroeffnung, 0)).toBe(0);
    expect(vortrag.find((z) => z.account === (kr === "SKR03" ? "0920" : "2070"))?.eroeffnung).toBe(-(84_250_00 + 59_500_00));
    expect(vortrag.some((z) => z.account.startsWith("96") || z.account.startsWith("97"))).toBe(false);
    // Zinsen im Folgejahr auf das gezahlte Festkapital: 5 % auf 60.000, bei Kurt steht die Einlage aus
    await buche("2027-01-15", k.bank, k.erloes, 10_000_00);
    expect((await jahr.verteilung(2027)).rows.map((r) => r.anteil.arten.verzinsung ?? 0)).toEqual([0, 3_000_00, 0]);
    await pruefeEbilanz(kr);
  });

  /** E-Bilanz desselben Jahres und des nächsten: Gewinnanteile stehen auf Verrechnungskonten, Kurts Einlage steht aus */
  async function pruefeEbilanz(kr: "SKR03" | "SKR04") {
    const { ebilanzDaten } = await import("../ebilanz.ts");
    const company = await stammdaten.loadCompany();
    const { daten, issues } = await ebilanzDaten(2026, company);
    expect(issues).toEqual([{ tone: "hinweis", text: expect.stringContaining("Für Karla Kommanditistin sendet sie die Steuerberatung") }]);
    const summen = ebilanzPruefen({ year: 2026, ...daten });
    const kapital = "bs.eqLiab.equity.subscribed.limitedLiablePartners";
    expect(daten.konten.filter((k) => k.position === kapital)).toEqual([
      { account: kr === "SKR03" ? "0900" : "2050", name: expect.any(String), position: kapital, betrag: 100_000_00 },
    ]);
    expect(summen.get("bs.ass.currAss.receiv.unpaidCapitalPartners.limitedLiable")).toBe(40_000_00);
    expect(summen.get("bs.eqLiab.liab.shareholders.limitedPartner")).toBe(143_750_00);
    expect(summen.get("bs.eqLiab.liab.shareholders.unlimitedPartner")).toBe(1_250_00);
    expect(summen.get("is.netIncome.regular.operatingTC.staff.salaries.salariedPartnersEStG15")).toBe(24_000_00);
    expect(daten.bvv).toEqual({ eigenkapitalVorjahr: 0, einlagen: 100_000_00, ausschuettungen: 150_000_00 });
    expect(daten.gesellschafter?.map((g) => [g.rolle, g.anteil, g.konten.map((k) => [k.art, k.einlagen, k.ergebnis, k.entnahmen, k.ende])])).toEqual([
      [
        "vollhafter",
        { zaehler: 0, nenner: 100 },
        [
          ["fest", 0, 0, 0, 0],
          ["variabel", 0, 1_250_00, -1_250_00, 0],
        ],
      ],
      [
        "teilhafter",
        { zaehler: 60, nenner: 100 },
        [
          ["fest", 60_000_00, 0, 0, 60_000_00],
          ["variabel", 0, 89_250_00, -89_250_00, 0],
        ],
      ],
      [
        "teilhafter",
        { zaehler: 40, nenner: 100 },
        [
          ["fest", 40_000_00, 0, 0, 40_000_00],
          ["variabel", 0, 59_500_00, -59_500_00, 0],
        ],
      ],
    ]);
    // Restlaufzeiten je Konto, Einlagen und Entnahmen im Verrechnungskonto; Davon-Positionen gehen in den Verbindlichkeiten auf
    const verrechnung = kr === "SKR03" ? "0920" : "2070";
    const { zeilen } = (await jahr.restlaufzeitenAnsicht(2026))!.jahr;
    expect(zeilen.find((z) => z.account === verrechnung)).toMatchObject({ art: "verbindlichkeit", betrag: 143_750_00 });
    await jahr.saveRestlaufzeiten(actor, 2026, {
      jahr: zeilen.filter((z) => z.eingabe).map((z) => ({ account: z.account, ueber1Jahr: z.account === verrechnung ? 50_000_00 : 0 })),
    });
    const { werte } = (await ebilanzDaten(2026, company)).daten;
    expect(werte["bs.eqLiab.liab.shareholders.above1year"]).toBe(50_000_00);
    expect(werte["bs.eqLiab.liab.shareholders.upTo1year"]).toBe(95_000_00);
    expect(werte["bs.eqLiab.liab.upTo1year"]! + werte["bs.eqLiab.liab.above1year"]!).toBe(summen.get("bs.eqLiab.liab"));
    const bilanz = await abschluss.jahresabschluss(2026, heute);
    if (!bilanz.bilanzierend) throw new Error("ohne Bilanz");
    const ausweis = await jahr.mitKapitalausweis(2026, company, bilanz.report);
    const vermerke = jahr.vermerkeZusammen((await jahr.bilanzVermerkeFuer(2026, kr)).jahr, ausweis);
    const laufzeiten = vermerke.filter((v) => v.posten === "passiva.C" && v.label.includes("Restlaufzeit")).map((v) => v.betrag);
    expect(laufzeiten).toEqual([ausweis.report.bilanz["passiva.C"] - 50_000_00, 50_000_00]);
    expect(Object.keys(werte).filter((p) => p.includes("unpaidCapital") && p.endsWith("1year"))).toEqual([]);
    // Folgejahr mit Taxonomie 6.10: Vortrag stimmt, ab jetzt braucht jeder Gesellschafter eine Nummer
    await jahr.verteilungBuchen(actor, 2027, "2028-02-01");
    const folge = await ebilanzDaten(2027, company);
    expect(folge.issues.map((i) => i.text).join()).toContain("Für Kurt Kommanditist fehlt die IdNr.");
    expect(folge.daten.bvv.eigenkapitalVorjahr).toBe(100_000_00);
    expect(() => ebilanzPruefen({ year: 2027, ...folge.daten })).not.toThrow();
  }

  it("die E-Bilanz weist Kapital ohne Gesellschafter und unverteilte Vorjahre zurück", async () => {
    await kg("SKR03");
    await buche("2026-01-05", "1200", "0870", 5_000_00);
    await buche("2026-06-30", "1200", "8400", 1_000_00);
    const { ebilanzDaten } = await import("../ebilanz.ts");
    const company = await stammdaten.loadCompany();
    expect((await ebilanzDaten(2026, company)).issues.map((i) => i.text)).toEqual([
      "Kapital ohne Gesellschafter (5.000,00\u00a0€). Ordne es unter Gesellschafter › Kapitalkonten zu.",
    ]);
    expect((await ebilanzDaten(2027, company)).issues.map((i) => i.text).join()).toContain("Konto 0865");
  });

  it("verteilt eine gemeinsame Eröffnung auf die Gesellschafter einer OHG", async () => {
    await sql`insert into company (id, name, rechtsform, kontenrahmen) values (1, 'Nordlicht', 'ohg', 'SKR03')`;
    await person(1, "Anna", "vollhafter");
    await person(2, "Ben", "vollhafter");
    await buch.createManualEntry(
      actor,
      {
        kind: "eroeffnung",
        date: "2026-01-01",
        description: "Eröffnung",
        lines: [
          { account: "1200", debit: 30_000_00, credit: 0 },
          { account: "0880", debit: 0, credit: 30_000_00 },
        ],
      } as never,
      heute,
    );
    expect(await jahr.offenesAnfangskapital(2026)).toEqual([{ account: "0880", betrag: 30_000_00 }]);
    await expect(jahr.kapitalVerteilen(actor, { year: 2026, zeilen: [{ partnerNumber: 1, stelle: "fest", amount: 10_000_00 }] })).rejects.toThrow(
      "Der Unterschied",
    );
    await jahr.kapitalVerteilen(actor, {
      year: 2026,
      zeilen: [
        { partnerNumber: 1, stelle: "fest", amount: 25_000_00 },
        { partnerNumber: 1, stelle: "darlehen", amount: -5_000_00 },
        { partnerNumber: 2, stelle: "fest", amount: 10_000_00 },
      ],
    });
    expect(await jahr.offenesAnfangskapital(2026)).toEqual([]);
    const { rows, ohneZuordnung } = await jahr.kapitalkonten(2026);
    expect(rows.map((r) => [r.konten.fest?.anfang, r.konten.darlehen?.anfang])).toEqual([
      [25_000_00, -5_000_00],
      [10_000_00, undefined],
    ]);
    expect(ohneZuordnung).toEqual([]);
    const report = await abschluss.jahresabschluss(2026, heute);
    expect(report.bilanzierend && report.issues.filter((i) => i.text.includes("ausgeglichen"))).toEqual([]);
  });

  it("verteilt das Anfangskapital einer KG auch auf Verlustkonto und ausstehende Einlage", async () => {
    await kg("SKR03");
    await buch.createManualEntry(
      actor,
      {
        kind: "eroeffnung",
        date: "2026-01-01",
        description: "Eröffnung",
        lines: [
          { account: "1200", debit: 55_000_00, credit: 0 },
          { account: "0900", debit: 0, credit: 55_000_00 },
        ],
      } as never,
      heute,
    );
    await jahr.kapitalVerteilen(actor, {
      year: 2026,
      zeilen: [
        { partnerNumber: 2, stelle: "fest", amount: 60_000_00 },
        { partnerNumber: 2, stelle: "verlust", amount: -20_000_00 },
        { partnerNumber: 3, stelle: "fest", amount: 40_000_00 },
        { partnerNumber: 3, stelle: "ausstehend", amount: -25_000_00 },
      ],
    });
    expect(await jahr.offenesAnfangskapital(2026)).toEqual([]);
    const { rows } = await jahr.kapitalkonten(2026);
    expect(rows.map((r) => [r.konten.verlust?.anfang, r.konten.ausstehend?.anfang, r.eigenkapital.anfang])).toEqual([
      [undefined, undefined, 0],
      [-20_000_00, undefined, 40_000_00],
      [undefined, -25_000_00, 40_000_00],
    ]);
  });

  it("eine GbR wechselt zur Bilanz und verteilt das Kapital der Eröffnung", async () => {
    const wechsel = await import("../../gewinnermittlung/index.ts");
    await sql`insert into company (id, name, rechtsform, kontenrahmen) values (1, 'Nordlicht', 'gbr', 'SKR04')`;
    await person(1, "Anna", "vollhafter");
    await person(2, "Ben", "vollhafter");
    const { stand, hindernisse } = await wechsel.bilanzEntwurf({ year: 2026, kind: "direkt" }, heute);
    expect(hindernisse).toEqual([]);
    await wechsel.bilanzFestschreiben(
      actor,
      { year: 2026, kind: "direkt", stand, balances: [{ account: "1800", saldo: 9_000_00 }], corrections: [], bestaetigt: true },
      heute,
    );
    expect(await jahr.offenesAnfangskapital(2026)).toEqual([{ account: "2010", betrag: 9_000_00 }]);
    await jahr.kapitalVerteilen(actor, {
      year: 2026,
      zeilen: [
        { partnerNumber: 1, stelle: "variabel", amount: 6_000_00 },
        { partnerNumber: 2, stelle: "variabel", amount: 3_000_00 },
      ],
    });
    expect((await jahr.kapitalkonten(2026)).rows.map((r) => r.eigenkapital.anfang)).toEqual([6_000_00, 3_000_00]);
    await buche("2026-05-01", "1800", "4400", 300_00);
    await jahr.verteilungBuchen(actor, 2026, heute);
    expect((await jahr.kapitalkonten(2026)).rows.map((r) => r.eigenkapital.ende)).toEqual([6_150_00, 3_150_00]);
    // Einzelunternehmen geht mit diesen Buchungen nicht mehr
    await expect(sql`update company set rechtsform = 'einzelunternehmen'`).rejects.toThrow("schon Buchungen");
  });

  it("bucht eine nachträglich zugeordnete Entnahme auf den Kommanditisten um und zurück", async () => {
    await kg("SKR03");
    const entnahme = await buche("2026-03-01", "1800", "1200", 700_00);
    await jahr.assignGbrPartner(actor, { entryId: entnahme, partnerNumber: 2 });
    const saldo = async (nr: string) => (await buch.saldenliste({ from: "2026-01-01", to: "2027-01-01" })).find((z) => z.account === nr)?.saldo ?? 0;
    expect([await saldo("1800"), await saldo("1900")]).toEqual([0, 700_00]);
    await jahr.assignGbrPartner(actor, { entryId: entnahme, partnerNumber: 1 });
    expect([await saldo("1800"), await saldo("1900")]).toEqual([700_00, 0]);
    await jahr.assignGbrPartner(actor, { entryId: entnahme, partnerNumber: 3 });
    expect((await jahr.kapitalkonten(2026)).rows.map((r) => r.konten.darlehen?.ende ?? 0)).toEqual([0, 0, -700_00]);
    await buch.reverseManualEntry(actor, entnahme, async () => {}, "2026-03-02");
    expect([await saldo("1800"), await saldo("1900"), await saldo("1200")]).toEqual([0, 0, 0]);
  });
});

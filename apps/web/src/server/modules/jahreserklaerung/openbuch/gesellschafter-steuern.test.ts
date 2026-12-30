import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

const actor = "test-user";
const heute = "2028-02-01";
const OHNE = { ergaenzungsergebnis: null, ergaenzungskapital: null, verrechenbar: null, haftungGenutzt: null, ausgeglichen: null };

/** Feststellung einer KG über zwei Jahre: Verlust über das Kapital, dann Gewinn; Vergütung, Ergänzungsbilanz, Übergabe */
describe.skipIf(!testDatabaseUrl)("Steuern der Gesellschafter (Postgres)", () => {
  let sql: postgres.Sql;
  let jahr: typeof import("../index.ts");
  let stammdaten: typeof import("../../stammdaten/index.ts");
  let buch: typeof import("../../buchhaltung/index.ts");
  let withActor: typeof import("../../../db/actor.ts").withActor;

  beforeAll(async () => {
    sql = await setupTestDb();
    jahr = await import("../index.ts");
    stammdaten = await import("../../stammdaten/index.ts");
    buch = await import("../../buchhaltung/index.ts");
    ({ withActor } = await import("../../../db/actor.ts"));
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate journal_lines, journal_entries, year_closings, accounting_transitions, openbuch_profit_rules, openbuch_profit_advances, openbuch_profit_distributions,
      openbuch_partner_contributions, openbuch_partner_details, openbuch_partner_tax_inputs, openbuch_special_assets, gbr_assignments, gbr_special_items, gbr_shares,
      gbr_partners, company cascade`;
  });

  async function gesellschafter(number: number, name: string, role: "vollhafter" | "teilhafter", einlage: number, haftsumme: number | null) {
    const leer = {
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
    };
    await stammdaten.gesellschafterSpeichern(actor, { number, name, role, person: "natuerlich", ...leer, receivesNotices: number === 1, neu: true });
    await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: number, validFrom: "2026-01-01", agreed: einlage, liability: haftsumme });
  }
  const buche = (date: string, soll: string, haben: string, cent: number, partner?: number) =>
    withActor(actor, async (tx) =>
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

  const KONTEN = {
    SKR03: { bank: "1200", erloes: "8400", aufwand: "4980", einlage: "1890", spende: "1840" },
    SKR04: { bank: "1800", erloes: "4400", aufwand: "6300", einlage: "2180", spende: "2250" },
  } as const;

  async function kg(kr: "SKR03" | "SKR04") {
    const k = KONTEN[kr];
    await sql`insert into company (id, name, rechtsform, kontenrahmen, einkunftsart, versteuerung) values (1, 'Nordlicht KG', 'kg', ${kr}, 'gewerbe', 'soll')`;
    await gesellschafter(1, "Vera Vollhaft", "vollhafter", 0, null);
    await gesellschafter(2, "Karla Kommanditistin", "teilhafter", 60_000_00, 80_000_00);
    await gesellschafter(3, "Kurt Kommanditist", "teilhafter", 40_000_00, 4_000_00);
    for (const [nr, betrag] of [
      [2, 60_000_00],
      [3, 40_000_00],
    ] as const) {
      await jahr.einlageBuchen(actor, { partnerNumber: nr, date: "2026-01-02" }, heute);
      await buche("2026-01-05", k.bank, k.einlage, betrag, nr);
      await jahr.kapitalUmbuchen(actor, { partnerNumber: nr, date: "2026-01-05", von: "darlehen", nach: "ausstehend", amount: betrag }, heute);
    }
    await jahr.verteilungSpeichern(actor, {
      year: 2026,
      regel: { zins: 0, zinsBasis: "fest", nurAusGewinn: true, gewinnVollhafter: "variabel", gewinnTeilhafter: "variabel", verlustkonto: false },
      vorab: [],
      schluessel: [
        { partnerNumber: 1, weight: 0 },
        { partnerNumber: 2, weight: 60 },
        { partnerNumber: 3, weight: 40 },
      ],
    });
    return k;
  }

  it.each(["SKR03", "SKR04"] as const)("KG in %s: Verlust nach § 15a EStG, im Folgejahr verrechnet", async (kr) => {
    const k = await kg(kr);
    await buche("2026-06-30", k.aufwand, k.bank, 150_000_00);
    const vorschau = await jahr.gesellschafterSteuern(2026);
    expect(vorschau.rows.map((r) => r.gewicht)).toEqual([0, 60, 40]);
    expect(vorschau.rows[1]?.verlust?.vorlaeufig).toBe(true);
    await jahr.verteilungBuchen(actor, 2026, heute);
    const { rows } = await jahr.gesellschafterSteuern(2026);
    expect(rows[1]?.verlust).toMatchObject({ vorlaeufig: false, ueberzogen: 0 });
    // Karla: 60.000 gezahlt, 80.000 Haftsumme; Verlust 90.000 → 60.000 aus Kapital, 20.000 wegen Haftung, 10.000 nur verrechenbar
    expect(rows[1]?.verlust?.aufstellung).toMatchObject({
      kapital: { anfang: 0, ende: -30_000_00 },
      ausgleichsfaehig: 80_000_00,
      davonHaftung: 20_000_00,
      nichtAusgleichsfaehig: 10_000_00,
      haftung: { haftsumme: 80_000_00, geleistet: 60_000_00, wiederaufgelebt: 0, offen: 20_000_00 },
    });
    // Kurt: 40.000 gezahlt, Verlust 60.000 → 20.000 nur verrechenbar
    expect(rows[2]?.verlust?.aufstellung).toMatchObject({ ausgleichsfaehig: 40_000_00, nichtAusgleichsfaehig: 20_000_00, haftung: { offen: 0 } });
    expect(rows.map((r) => [r.einkuenfte, r.korrektur15a])).toEqual([
      [0, 0],
      [-90_000_00, 10_000_00],
      [-60_000_00, 20_000_00],
    ]);

    // 2027: Gewinn 50.000 nach 12.000 Vergütung an Kurt, die der Gesellschafter wieder zugerechnet bekommt
    await buche("2027-03-31", k.bank, k.erloes, 62_000_00);
    await jahr.verguetungBuchen(actor, { partnerNumber: 3, date: "2027-12-31", art: "taetigkeit", amount: 12_000_00, konto: null }, heute);
    await buche("2027-05-01", k.spende, k.bank, 300_00, 2);
    await jahr.verteilungBuchen(actor, 2027, heute);
    const folge = await jahr.gesellschafterSteuern(2027);
    expect(folge.rows.map((r) => r.einkuenfte)).toEqual([0, 30_000_00, 32_000_00]);
    expect(folge.rows[1]?.verlust?.aufstellung).toMatchObject({ verrechnet: 10_000_00, verrechenbar: { anfang: 10_000_00, ende: 0 } });
    expect(folge.rows[2]?.verlust?.aufstellung).toMatchObject({ verrechnet: 20_000_00, einkuenfte: 0 });
    expect(folge.rows.map((r) => r.spenden)).toEqual([0, 300_00, 0]);
    expect(folge.verguetungen).toEqual([{ partnerNumber: 3, subkind: "taetigkeit", amount: 12_000_00 }]);

    const datei = await jahr.feststellungUebergabe(2027, "csv", heute);
    const csv = datei.format === "csv" ? datei.csv : "";
    expect(csv).toContain("Karla Kommanditistin");
    expect(csv).toContain("Steuerlicher Gewinn der Gesellschaft");
    expect(csv).toContain("Verrechenbarer Verlust am Ende (Abs. 4)");
    const pdf = await jahr.feststellungUebergabe(2027, "pdf", heute);
    expect(pdf.format === "pdf" && new TextDecoder().decode(pdf.pdf.slice(0, 5))).toBe("%PDF-");
  });

  it("nimmt Ergänzungsbilanz und Bescheid aus den Angaben und lässt sie wieder entfernen", async () => {
    const k = await kg("SKR04");
    await buche("2026-06-30", k.bank, k.erloes, 10_000_00);
    await jahr.verteilungBuchen(actor, 2026, heute);
    await jahr.steuerangabenSpeichern(actor, { ...OHNE, year: 2026, partnerNumber: 2, ergaenzungsergebnis: -1_000_00, verrechenbar: 3_000_00 });
    const [, karla] = (await jahr.gesellschafterSteuern(2026)).rows;
    expect(karla).toMatchObject({ gewinnanteil: 6_000_00, ergaenzung: -1_000_00, einkuenfte: 5_000_00 });
    expect(karla?.verlust?.aufstellung).toMatchObject({ ergebnis: 5_000_00, verrechnet: 3_000_00, einkuenfte: 2_000_00 });
    await jahr.steuerangabenSpeichern(actor, { ...OHNE, year: 2026, partnerNumber: 2 });
    expect((await sql`select 1 from openbuch_partner_tax_inputs`).length).toBe(0);
  });

  it("GmbH & Co. KG: Größenklasse und Bilanz zur Hinterlegung mit Fehlbetrag der Kommanditisten", async () => {
    const k = await kg("SKR03");
    await sql`update company set rechtsform = 'gmbh_co_kg', sitz = 'Bremen', registergericht = 'Amtsgericht Bremen', registernummer = 'HRA 1234 HB'`;
    // Verlust 150.000 bei 100.000 Kapital: Karla −30.000, Kurt −20.000; Karla hat dazu 5.000 zu viel entnommen
    await buche("2026-06-30", k.aufwand, k.bank, 150_000_00);
    await buche("2026-08-31", "1800", k.bank, 5_000_00, 2);
    const offen = await jahr.hinterlegungStand(2026, heute);
    expect(offen?.maengel).toContain("Das Ergebnis ist noch nicht auf die Gesellschafter verteilt.");
    await jahr.verteilungBuchen(actor, 2026, heute);
    const offeneRestlaufzeiten = await jahr.restlaufzeitenAnsicht(2026);
    await jahr.saveRestlaufzeiten(actor, 2026, { jahr: offeneRestlaufzeiten!.jahr.zeilen.map((z) => ({ account: z.account, ueber1Jahr: 0 })) });
    expect((await jahr.hinterlegungStand(2026, heute))?.maengel).toEqual([]);
    const stand = await jahr.groessenklasseStand(2026);
    expect(stand).toMatchObject({ jahr: { bilanzsumme: 5_000_00, umsatz: 0 }, vorjahr: null, klasse: { mindestens: "kleinst", hoechstens: "kleinst" } });
    const { hinterlegungBilanzFuer } = await import("../hinterlegung.ts");
    const angaben = { haftungsverhaeltnisse: "", organkredite: "", festgestelltAm: "2027-05-02" };
    const blatt = await hinterlegungBilanzFuer(2026, angaben, heute);
    expect(blatt.aktiva.map((z) => [z.label, z.betrag])).toEqual([
      ["B. Umlaufvermögen", 5_000_00],
      ["davon Forderungen gegen Gesellschafter", 5_000_00],
      ["Nicht durch Vermögenseinlagen gedeckter Verlustanteil der Kommanditisten", 50_000_00],
    ]);
    expect(blatt.passiva[0]).toMatchObject({ label: "A. Eigenkapital", betrag: 0 });
    expect(blatt.summeAktiva.betrag).toBe(blatt.summePassiva.betrag);
    expect(blatt.hinweis).toContain("264a");
  });

  it("führt Sonderbetriebsvermögen für die Übergabe", async () => {
    await kg("SKR03");
    const eintrag = {
      id: null,
      partnerNumber: 3,
      kind: "wirtschaftsgut" as const,
      name: "Lagerhalle",
      since: "2026-03-01",
      until: null,
      amount: 250_000_00,
      note: "",
    };
    await jahr.sondervermoegenSpeichern(actor, eintrag);
    const [da] = (await jahr.gesellschafterSteuern(2026)).vermoegen;
    expect(da).toMatchObject({ partner: "Kurt Kommanditist", name: "Lagerhalle", amount: 250_000_00 });
    await expect(jahr.sondervermoegenSpeichern(actor, { ...eintrag, id: da!.id, until: "2026-02-01" })).rejects.toThrow("Das Ende liegt vor dem Beginn.");
    await jahr.sondervermoegenSpeichern(actor, { ...eintrag, id: da!.id, until: "2026-12-31" });
    expect((await jahr.gesellschafterSteuern(2027)).vermoegen).toEqual([]);
    await jahr.sondervermoegenLoeschen(actor, da!.id);
    await expect(jahr.sondervermoegenLoeschen(actor, da!.id)).rejects.toThrow("nicht mehr da");
  });
});

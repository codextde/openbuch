import { beforeAll, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, kombiAsset, lease, m, onePercent, privateUseTestbed, quarter, reset, vehicle } from "../fahrtenbuch/test-private-use.ts";
import type { FahrzeugWahl, WegeBuchung } from "./index.ts";

/*
 * Wege zur Betriebsstätte mit Postgres. Der Kombi hat einen Listenpreis von 45.000 €: 450 € Entnahme im Monat und 13,50 € Kosten je
 * Kilometer des Wegs. 20 km an 18 Tagen in jedem Monat sind 270 € Kosten und, mit 0,38 € je Kilometer ab 2026, 136,80 € Pauschale. Alle
 * Angaben sind erfunden.
 */

const konten = {
  SKR03: { abziehbar: "4678", nicht: "4679", kuerzung: "4680", entnahme: "8924", privat: "1800" },
  SKR04: { abziehbar: "6688", nicht: "6689", kuerzung: "6690", entnahme: "4639", privat: "2100" },
} as const;
const SILVESTER = "2026-12-31";
const jahrMit = (km: number, tage: number) => Array.from({ length: 12 }, (_, i) => ({ monat: i + 1, km, tage }));

describe.skipIf(!testDatabaseUrl)("Wege zur Betriebsstätte (Postgres)", { timeout: 60_000 }, () => {
  privateUseTestbed();
  let wege: typeof import("./index.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  beforeAll(async () => {
    wege = await import("./index.ts");
    auswertungen = await import("../auswertungen/index.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
  });

  const salden = async () =>
    Object.fromEntries(
      (
        await m.sql`select l.account, sum(l.debit - l.credit)::bigint as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
          where e.source_type = 'arbeitsweg' group by l.account having sum(l.debit - l.credit) <> 0`
      ).map((r) => [r.account as string, Number(r.saldo)]),
    );
  const euer = async () => {
    const { einnahmen, ausgaben, gewinn } = await auswertungen.euerForYear(2026);
    const betrag = (key: string) => [...einnahmen, ...ausgaben].find((z) => z.key === key)?.amount ?? 0;
    return { gewinn, kuerzung: betrag("fahrtenArbeitsweg"), pauschale: betrag("pauschale:entfernung"), entnahme: betrag("privateKfz") };
  };
  const ohneAbweichung = async () => {
    expect(auswertungen.abweichungen((await auswertungen.euerAbgleich(2026)).zeilen)).toEqual([]);
    expect(await m.sql`select tabelle, befund from haben_integrity_problems()`).toEqual([]);
  };

  /** Kombi mit 1-%-Regel, AfA und Privatnutzung 2026 gebucht */
  async function firmenwagen(): Promise<FahrzeugWahl> {
    const { id } = await m.books.createAsset(actor, { ...kombiAsset, privateUse: onePercent });
    await m.books.bookDepreciation(actor, 2026, SILVESTER);
    return { art: "anlage", id };
  }
  const zeile = async ({ id }: FahrzeugWahl) => (await wege.wegeUebersicht(2026)).find((f) => f.id === id)!;
  const speichern = (fahrzeug: FahrzeugWahl, monate = jahrMit(20, 18)) => wege.wegeSpeichern(actor, { fahrzeug, jahr: 2026, monate });
  const buchen = (fahrzeug: FahrzeugWahl, gezeigt: WegeBuchung["gezeigt"], mehr: Partial<WegeBuchung> = {}, heute = SILVESTER) =>
    wege.wegeBuchen(actor, { fahrzeug, jahr: 2026, gesamtkosten: null, km: null, gezeigt, ...mehr }, heute);
  const GEZEIGT = { kosten: 3_240_00, abziehbar: 1_641_60, entnahmeMinderung: 0 };

  describe.each(["SKR03", "SKR04"] as const)("%s", (kontenrahmen) => {
    const k = konten[kontenrahmen];

    it("1-%-Regel: trägt ein, bucht zum 31.12., zählt in der EÜR und lässt sich stornieren", async () => {
      await reset("ist", kontenrahmen);
      const wagen = await firmenwagen();
      const vorher = await euer();
      const dezember = await figures.computeVatFigures({ year: 2026, month: 12 });
      await speichern(wagen);
      expect(await wege.offeneWege(2026)).toEqual(["Kombi"]);
      expect(await zeile(wagen)).toMatchObject({ entnahme: { jeMonat: 450_00, imJahr: 5_400_00 }, offen: false, wege: jahrMit(20, 18), buchung: null });

      await expect(buchen(wagen, GEZEIGT, {}, "2026-12-30")).rejects.toThrow("ab dem 31.12.2026");
      await expect(buchen(wagen, { ...GEZEIGT, kosten: 1 })).rejects.toThrow("inzwischen geändert");
      const { id } = await buchen(wagen, GEZEIGT);
      expect(await salden()).toEqual({ [k.abziehbar]: 1_641_60, [k.nicht]: 1_598_40, [k.kuerzung]: -3_240_00 });
      expect(await euer()).toEqual({ ...vorher, gewinn: vorher.gewinn + 1_598_40, kuerzung: -3_240_00, pauschale: 1_641_60 });
      expect(await figures.computeVatFigures({ year: 2026, month: 12 })).toEqual(dezember);
      await ohneAbweichung();
      expect(await wege.offeneWege(2026)).toEqual([]);

      await expect(buchen(wagen, GEZEIGT)).rejects.toThrow("schon gebucht");
      await expect(speichern(wagen, [])).rejects.toThrow("schon gebucht");
      await wege.wegeStornieren(actor, id);
      await expect(wege.wegeStornieren(actor, id)).rejects.toThrow("schon storniert");
      expect(await salden()).toEqual({});
      expect(await euer()).toEqual(vorher);
      await ohneAbweichung();
      expect(await zeile(wagen)).toMatchObject({ buchung: null, wege: jahrMit(20, 18) });
      await buchen(wagen, GEZEIGT);
    });

    it("Kostendeckelung: Wege und Entnahme zusammen höchstens die Kosten", async () => {
      await reset("soll", kontenrahmen);
      const wagen = await firmenwagen();
      const vorher = await euer();
      await speichern(wagen);
      // 5.400 € Entnahme und 3.240 € Wege gegen 7.000 € Kosten: Die Entnahme sinkt um 1.640 €
      const gezeigt = { ...GEZEIGT, entnahmeMinderung: 1_640_00 };
      await expect(buchen(wagen, GEZEIGT, { gesamtkosten: 7_000_00 })).rejects.toThrow("inzwischen geändert");
      await buchen(wagen, gezeigt, { gesamtkosten: 7_000_00 });
      expect(await salden()).toEqual({
        ...{ [k.abziehbar]: 1_641_60, [k.nicht]: 1_598_40, [k.kuerzung]: -3_240_00 },
        ...{ [k.entnahme]: 1_640_00, [k.privat]: -1_640_00 },
      });
      const nachher = await euer();
      expect(nachher).toMatchObject({ kuerzung: -3_240_00, entnahme: vorher.entnahme - 1_640_00 });
      expect(nachher.gewinn).toBe(vorher.gewinn + 1_598_40 - 1_640_00);
      await ohneAbweichung();
    });

    it("Fahrtenbuch: Kosten aus dem gebuchten Privatanteil, Anteil der Kilometer", async () => {
      await reset("ist", kontenrahmen);
      const { id: assetId } = await m.books.createAsset(actor, kombiAsset);
      const { id: vehicleId } = await vehicle("Kombi", { assetId });
      const fahrt = { vehicleId, startDate: "2026-07-01", endDate: "2026-07-01", kind: "betriebsstaette" as const, destination: "" };
      await m.log.createTrip(actor, { ...fahrt, startKm: 14_000, endKm: 14_040 }, SILVESTER);
      await m.log.createTrip(actor, { ...fahrt, startKm: 14_040, endKm: 14_080 }, SILVESTER);
      const wagen = { art: "anlage", id: assetId } as const;
      expect((await zeile(wagen)).fahrtenbuch).toMatchObject({ kmWege: 80, kmGesamt: 14_080, gesamtkosten: null });
      // 4.000 € und 1.000 € laufende Kosten, dazu 6.000 € AfA des Jahres
      await m.log.bookPrivateUse(actor, quarter(vehicleId, { month: 45 }), SILVESTER);
      await speichern(wagen, [{ monat: 7, km: 40, tage: 1 }]);
      const f = await zeile(wagen);
      expect(f).toMatchObject({ entnahme: null, offen: true, fahrtenbuch: { gesamtkosten: 11_000_00 } });
      expect(f.fahrtenbuch!.tage).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]);
      const km = { wege: 80, gesamt: 14_080 };
      // 11.000 € × 80 ÷ 14.080 = 62,50 €; Pauschale 40 × 0,38 €
      const gezeigt = { kosten: 62_50, abziehbar: 15_20, entnahmeMinderung: 0 };
      await expect(buchen(wagen, gezeigt, { gesamtkosten: 11_000_00, km })).rejects.toThrow("Buche zuerst AfA");
      await m.books.bookDepreciation(actor, 2026, SILVESTER);
      await expect(buchen(wagen, gezeigt)).rejects.toThrow("Trag die Kosten");
      await buchen(wagen, gezeigt, { gesamtkosten: 11_000_00, km });
      expect(await salden()).toEqual({ [k.abziehbar]: 15_20, [k.nicht]: 47_30, [k.kuerzung]: -62_50 });
      await ohneAbweichung();
    });
  });

  it("geleastes Elektroauto: abziehbar höchstens die Kosten der Wege, nur Monate im Betrieb", async () => {
    await reset();
    const { id } = await m.books.createLeasedVehicle(actor, { ...lease, listPrice: 40_000_00, drive: "elektro", rate: 25 });
    await m.books.bookDepreciation(actor, 2026, SILVESTER);
    const wagen = { art: "leasing", id } as const;
    expect((await zeile(wagen)).monate).toEqual([7, 8, 9, 10, 11, 12]);
    await expect(speichern(wagen)).rejects.toThrow("nicht in jedem dieser Monate");
    await speichern(wagen, jahrMit(10, 18).slice(6));
    // Je Monat 10 × 3 € gegen 10 × 18 × 0,38 €
    await buchen(wagen, { kosten: 180_00, abziehbar: 180_00, entnahmeMinderung: 0 });
    expect(await salden()).toEqual({ "6688": 180_00, "6690": -180_00 });
    expect((await zeile(wagen)).buchung).toMatchObject({ pauschale: 410_40, abziehbar: 180_00, nichtAbziehbar: 0 });
    await ohneAbweichung();
  });

  it("betriebliches Fahrzeug nur im Fahrtenbuch: Kosten und Kilometer von Hand; ein privates steht nicht da", async () => {
    await reset();
    const { id, values } = await vehicle("Transporter");
    await m.log.createVehicle(actor, { ...values, name: "Privatauto", assignment: "privat" });
    expect((await wege.wegeUebersicht(2026)).map((f) => f.name)).toEqual(["Transporter"]);
    const wagen = { art: "fahrtenbuch", id } as const;
    await speichern(wagen);
    // 2 × 20 km × 216 Tage von 18.000 km; 9.000 € × 8.640 ÷ 18.000
    const gezeigt = { kosten: 4_320_00, abziehbar: 1_641_60, entnahmeMinderung: 0 };
    await expect(buchen(wagen, gezeigt, { gesamtkosten: 9_000_00, km: { wege: 8_640, gesamt: 8_000 } })).rejects.toThrow("nicht länger");
    await buchen(wagen, gezeigt, { gesamtkosten: 9_000_00, km: { wege: 8_640, gesamt: 18_000 } });
    expect(await salden()).toEqual({ "6688": 1_641_60, "6689": 2_678_40, "6690": -4_320_00 });
    await ohneAbweichung();
  });

  it("schreibt nur, was sich ändert, und prüft die Eingaben", async () => {
    await reset();
    const wagen = await firmenwagen();
    await speichern(wagen);
    const stand = () => m.sql`select monat::text, km, tage, updated_at from openbuch_arbeitswege order by monat`;
    const vorher = await stand();
    await speichern(wagen);
    expect(await stand()).toEqual(vorher);
    await speichern(wagen, [{ monat: 1, km: 20, tage: 18 }, { monat: 2, km: 20, tage: 0 }, ...jahrMit(20, 18).slice(3)]);
    const nachher = await stand();
    expect(nachher.map((r) => r.monat)).not.toContain("2026-03-01");
    expect(nachher.filter((r, i) => r.updated_at > vorher[i < 2 ? i : i + 1]!.updated_at).map((r) => [r.monat, r.tage])).toEqual([["2026-02-01", 0]]);
    await expect(speichern(wagen, [{ monat: 2, km: 20, tage: 29 }])).rejects.toThrow("Der Monat hat nur 28 Tage");
    await expect(speichern(wagen, [{ monat: 2, km: 0, tage: 9 }])).rejects.toThrow("fehlt die Strecke");
    await expect(speichern({ art: "anlage", id: crypto.randomUUID() })).rejects.toThrow("nicht zum Betrieb");
  });

  it.each(["gbr", "partg", "ohg"] as const)("%s: bucht ohne Gesellschafter wie die Privatnutzung der Anlage", async (rechtsform) => {
    await reset("soll", "SKR04", rechtsform);
    const wagen = await firmenwagen();
    await speichern(wagen);
    await buchen(wagen, GEZEIGT);
    expect(await m.sql`select gbr_partner_number from journal_entries where source_type = 'arbeitsweg'`).toEqual([{ gbr_partner_number: null }]);
  });

  it.each(["gmbh", "eg"] as const)("%s: Arbeitslohn", async (rechtsform) => {
    await reset("soll", "SKR04", rechtsform);
    await expect(buchen({ art: "anlage", id: crypto.randomUUID() }, GEZEIGT)).rejects.toThrow("Arbeitslohn");
  });

  it("gleichzeitig zweimal gebucht entsteht nur eine Buchung", async () => {
    await reset();
    const wagen = await firmenwagen();
    await speichern(wagen);
    const ergebnisse = await Promise.allSettled([buchen(wagen, GEZEIGT), buchen(wagen, GEZEIGT)]);
    expect(ergebnisse.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await m.sql`select count(*)::int as n from openbuch_arbeitsweg_jahre`)[0]!.n).toBe(1);
  });
});

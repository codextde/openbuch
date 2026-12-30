import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, HEUTE, JENS, LENA, type Lohnumgebung, lohnumgebung } from "./test-lohn.ts";

/*
 * Was OpenBuch über gezahlten Lohn weiß und was nicht, mit Postgres: Geld, das zurückkommt, Teilbeträge, Vorschüsse, Zahlungen
 * ohne Empfänger und Korrekturen, deren Unterschied schon bezahlt ist oder keinen nächsten Lohn mehr findet
 */

describe.skipIf(!testDatabaseUrl)("Zahlstand der Löhne (Postgres)", () => {
  let u: Lohnumgebung;
  beforeAll(async () => {
    u = await lohnumgebung();
  }, 120_000);
  afterAll(() => u?.sql.end());
  beforeEach(async () => {
    await u.zuruecksetzen();
    await u.lohn.saveEmployee(ACTOR, null, LENA);
  });

  const erzeugte = () => u.zahlungen.erzeugteUeberweisungen({});

  it("zählt „schon bezahlt“ bei der zweiten Korrektur eines Monats nicht doppelt", async () => {
    const juni = await u.festerMonat(6);
    await u.korrigieren(6, 100_00, "getrennt", true);
    await u.korrigieren(6, 50_00, "getrennt", true);
    expect(await u.offen(6)).toEqual([50_00]);
    const vermerke = await u.sql`select betrag::int as betrag from openbuch_zahlung_erledigt order by created_at`;
    expect(vermerke.map((v) => v.betrag)).toEqual([juni.auszahlung, 100_00]);
    expect((await u.datei(6)).betrag).toBe(50_00);
  });

  it("verrechnet einen Unterschied nicht mit dem nächsten Lohn, von dem schon etwas bezahlt ist", async () => {
    const juni = await u.festerMonat(6);
    await u.bar(6);
    const { id } = await u.korrigieren(6, 100_00, "getrennt");
    const umstellen = (verrechnung: "naechster_lohn" | "getrennt") => u.lohn.wegAendern(ACTOR, { id, verrechnung });
    expect(await u.korrektur(id)).toMatchObject({ umstellbarAuf: "naechster_lohn", zuZahlen: 100_00 });
    await umstellen("naechster_lohn");
    expect(await u.offen(6)).toEqual([0]);
    await umstellen("getrennt");
    await u.vermerken(6, 40_00);
    expect(await u.korrektur(id)).toMatchObject({ umstellbarAuf: null, zuZahlen: 60_00 });
    await expect(umstellen("naechster_lohn")).rejects.toThrow("schon ganz oder zum Teil ausgeglichen");
    expect((await u.lohndatei(6)).betrag).toBe(60_00);
    await expect(umstellen("naechster_lohn")).rejects.toThrow("schon ganz oder zum Teil ausgeglichen");
    expect((await u.festerMonat(7)).auszahlung).toBe(juni.auszahlung);
  });

  it("zahlt einen Lohn noch einmal, dessen Überweisung zurückkam: gegen die Rückgabe verrechnet", async () => {
    const juni = await u.festerMonat(6);
    const { ref, betrag } = await u.datei(6);
    const [ab, zurueck] = [await u.umsatz(betrag, { zweck: `Lohn ${ref}` }), await u.umsatz(-betrag, { zweck: "Rückgabe Empfängerkonto erloschen" })];
    expect((await erzeugte())[0]).toMatchObject({ stand: "gefunden" });
    expect(await u.offen(6)).toEqual([0]);
    await u.verrechnen(ab, zurueck);
    expect((await erzeugte())[0]).toMatchObject({ stand: "zurueck" });
    await expect(u.zahlungen.ausfuehrungVermerken(ACTOR, { endToEndId: ref, vermerk: "offen" })).rejects.toThrow("zurückgekommen");
    expect(await u.offen(6)).toEqual([juni.auszahlung]);
    expect((await u.datei(6)).betrag).toBe(juni.auszahlung);
    expect(await u.offen(6)).toEqual([0]);
  });

  it("nimmt eine Rückgabe als Lohn an, die eine Lohnüberweisung nennt, und höchstens deren Betrag", async () => {
    const juni = await u.festerMonat(6);
    const { ref, betrag } = await u.datei(6);
    await u.zuordnen(await u.umsatz(betrag, { zweck: `Lohn ${ref}` }));
    await expect(u.zuordnen(await u.umsatz(-betrag, { zweck: "Rückgabe" }))).rejects.toThrow("verrechne die beiden Umsätze");
    await expect(u.zuordnen(await u.umsatz(-betrag - 1, { zweck: `Rückgabe ${ref}` }))).rejects.toThrow("nichts überzahlt");
    await u.zuordnen(await u.umsatz(-betrag, { zweck: `Rückgabe ${ref}`, iban: null }));
    await expect(u.zuordnen(await u.umsatz(-betrag, { zweck: `Rückgabe ${ref}` }))).rejects.toThrow("nichts überzahlt");
    expect((await erzeugte())[0]).toMatchObject({ stand: "zurueck" });
    expect([await u.offen(6), await u.saldo()]).toEqual([[juni.auszahlung], juni.auszahlung]);
    expect(await u.bar(6)).toBe(juni.auszahlung);
    expect([await u.offen(6), await u.saldo()]).toEqual([[0], 0]);
  });

  it("gibt einen Vorschuss dem Monat, der ihn abzieht, auch weit vor dem Zahltag", async () => {
    const mai = await u.festerMonat(5);
    // Mai ist noch offen und genau so hoch wie der Vorschuss auf Juni
    await u.abgebucht(mai.auszahlung - 500_00, "2026-05-28");
    const e = (await u.sql`select id from employees`)[0]!;
    await u.lohn.saveLohnangabe(ACTOR, { employeeId: e.id, lohnart: "abschlag", betrag: 500_00, von: "2026-06", intervall: "einmal" });
    const juni = await u.festerMonat(6);
    await u.abgebucht(500_00, "2026-06-03");
    expect(await u.offen(5, 6)).toEqual([500_00, juni.auszahlung]);
    expect(await u.saldo()).toBe(500_00 + juni.auszahlung);
  });

  describe("eine Zahlung im Bankabgleich, die niemand sicher zuordnet", () => {
    const seite = async (month: number, name: string) => (await u.bank.lohnZahlungen(2026, month)).abrechnungen.find((a) => a.name.startsWith(name))!;

    it("geht an den, den ihre Referenz nennt, auch ohne Konto", async () => {
      await u.lohn.saveEmployee(ACTOR, null, JENS);
      await u.festerMonat(6);
      const { ref, betrag } = await u.datei(6);
      await u.zuordnen(await u.umsatz(betrag, { zweck: `Lohn ${ref}`, iban: null }));
      expect(await seite(6, "Jens")).toMatchObject({ frage: null, erledigt: null });
      expect(await seite(6, "Lena")).toMatchObject({ erledigt: expect.stringContaining("schon bezahlt") });
    });

    it("hält jeden gleich hohen Lohn auf, bis jemand bestätigt", async () => {
      await u.lohn.saveEmployee(ACTOR, null, JENS);
      const juni = await u.festerMonat(6);
      await u.abgebucht(juni.auszahlung, "2026-06-28", null);
      for (const vorname of ["Lena", "Jens"]) {
        expect(await seite(6, vorname)).toMatchObject({ frage: expect.stringContaining("niemandem sicher zuzuordnen"), amount: juni.auszahlung });
        for (const weg of [u.datei, u.lohndatei, u.bar]) await expect(weg(6, { vorname })).rejects.toThrow("niemandem sicher zuzuordnen");
      }
      expect((await u.lohndatei(6, { vorname: "Jens", trotzdem: true })).betrag).toBe(juni.auszahlung);
      expect(await u.saldo()).toBe(juni.auszahlung);
      // Kommt auch die zweite, sind beide bezahlt
      await u.abgebucht(juni.auszahlung, "2026-06-29", null);
      expect(await u.offen(6)).toEqual([0]);
    });

    it("zählt auf dem Konto einer Person, die wieder eingestellt ist", async () => {
      const [e] = await u.sql`select id from employees`;
      await u.festerMonat(4);
      await u.lohn.beendeBeschaeftigung(ACTOR, { id: e!.id, austritt: "2026-04-30" });
      await u.lohn.wiedereinstellen(ACTOR, { id: e!.id, eintritt: "2026-05-01" });
      const mai = await u.festerMonat(5);
      const april = await u.abrechnung(4);
      await u.abgebucht(april.auszahlung, "2026-04-28");
      // Mehr, als irgendwo offen ist: Welche Beschäftigung zu viel hat, sagt das Konto nicht, und den nächsten Lohn hält es nicht auf
      await u.lohn.saveEmployee(ACTOR, null, JENS);
      const juni = await u.festerMonat(6);
      await u.abgebucht(mai.auszahlung, "2026-05-28");
      await u.abgebucht(30_00, "2026-05-29");
      const jens = await u.abrechnung(6, "Jens");
      expect(await u.saldo()).toBe(juni.auszahlung + jens.auszahlung - 30_00);
      expect([await u.bar(6), await u.bar(6, { vorname: "Jens" })]).toEqual([juni.auszahlung, jens.auszahlung]);
    });
  });

  it("lässt sich von einer doppelt erzeugten Datei und einer Rückzahlung ohne Konto nichts vormachen", async () => {
    const mai = await u.festerMonat(5);
    await u.lohndatei(5);
    await u.lohndatei(5, { trotzdem: true });
    const { mehrAlsOffen } = await import("../bank/lohn-barzahlung.ts");
    const { db } = await import("../../db/index.ts");
    const zuViel = async (betrag: number) => mehrAlsOffen(db, betrag, "SKR03", await u.lohn.ladeLohnZahlstaende());
    // Nur eine Datei ging hinaus, die andere ist keine Überzahlung
    await u.abgebucht(mai.auszahlung);
    expect(await zuViel(1)).toContain("nur noch 0,00");

    await u.korrigieren(5, -200_00, "getrennt");
    await u.lohn.saveEmployee(ACTOR, null, JENS);
    const juni = await u.festerMonat(6);
    const beide = 2 * juni.auszahlung;
    expect([await zuViel(beide), await zuViel(beide + 1)]).toEqual([null, expect.stringContaining("nur noch")]);
    // Ein Teil kommt ohne Konto zurück: Er steht wieder im Saldo und zählt nicht noch einmal
    await u.abgebucht(-50_00, "2026-06-30", null);
    expect([await zuViel(beide), await zuViel(beide + 1)]).toEqual([null, expect.stringContaining("nur noch")]);
  });

  it("vermerkt auch einen Teil als überwiesen und lässt den Rest in der Liste", async () => {
    const juni = await u.festerMonat(6);
    await u.vermerken(6, 500_00);
    expect(await u.offen(6)).toEqual([juni.auszahlung - 500_00]);
    await u.vermerken(6, 300_00);
    expect(await u.offen(6)).toEqual([juni.auszahlung - 800_00]);
    const zuViel = { key: `lohn:${juni.id}`, betrag: 100, teil: 101 };
    expect(u.zahlungen.erledigtSchema.safeParse(zuViel).success).toBe(false);
    expect(u.zahlungen.erledigtSchema.safeParse({ key: "frei:1", betrag: 100, teil: 50 }).success).toBe(false);
    await u.zahlungen.erledigtZuruecknehmen(ACTOR, `lohn:${juni.id}`);
    expect(await u.offen(6)).toEqual([juni.auszahlung]);
  });

  it("zeigt nach dem Austritt, was kein Lohn mehr verrechnet, und gleicht auch den Rest getrennt aus", async () => {
    const [e] = await u.sql`select id from employees`;
    const mai = await u.festerMonat(5);
    await u.abgebucht(mai.auszahlung, "2026-05-28");
    // Mehr, als ein Lohn abziehen kann
    const { id } = await u.korrigieren(5, -(mai.auszahlung - 1_00), "naechster_lohn");
    const { id: zweite } = await u.korrigieren(5, 200_00, "naechster_lohn");
    await u.lohn.saveLohnangabe(ACTOR, { employeeId: e!.id, lohnart: "nettoabzug", betrag: 1000_00, von: "2026-06", intervall: "einmal" });
    const juni = await u.festerMonat(6);
    expect(juni.auszahlung).toBe(0);
    expect(await u.korrektur(id)).toMatchObject({ ohneLohn: false, umstellbarAuf: null, verrechnetIn: ["2026-06"] });
    await u.lohn.beendeBeschaeftigung(ACTOR, { id: e!.id, austritt: HEUTE });
    const offen = (await u.korrektur(id)).offen;
    expect(offen).toBeLessThan(0);
    expect(await u.korrektur(id)).toMatchObject({ ohneLohn: true, umstellbarAuf: "getrennt" });
    expect(await u.korrektur(zweite)).toMatchObject({ offen: 0, ohneLohn: false });
    expect(await u.lohn.mitarbeiterSeite(e!.id)).toMatchObject({ korrekturen: offen, ohneLohn: true });

    const vorher = await u.saldo();
    await u.lohn.wegAendern(ACTOR, { id, verrechnung: "getrennt" });
    expect(await u.korrektur(zweite)).toMatchObject({ zuZahlen: offen });
    expect(vorher).toBe(offen);
    await expect(u.lohn.wegAendern(ACTOR, { id, verrechnung: "naechster_lohn" })).rejects.toThrow("Nach dem Austritt");
    await u.abgebucht(offen, "2026-06-30");
    expect([await u.saldo(), (await u.korrektur(zweite)).zuZahlen]).toEqual([0, 0]);
  });
});

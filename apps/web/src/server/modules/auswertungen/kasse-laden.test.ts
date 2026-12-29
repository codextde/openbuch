import { beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, rechnung, umgebung } from "./test-korrektur-ausbuchung.ts";
import { umsatzMit } from "./test-umsatz.ts";

/** Kassenbuch für Läden: Anfangsbestand, Ausgabe ohne Beleg, Ändern, Erstattung, Tageseinnahme. Alle Daten sind erfunden. */
const HEUTE = "2026-12-01";
const user = { id: actor, name: "Test" };
const faelle = [
  { kontenrahmen: "SKR03", versteuerung: "ist", kasse: "1000", vortrag: "9000", transit: "1360", durchlaufend: "1590", gebuehren: "4970", ust19: "1776" },
  { kontenrahmen: "SKR04", versteuerung: "soll", kasse: "1600", vortrag: "9000", transit: "1460", durchlaufend: "1370", gebuehren: "6855", ust19: "3806" },
] as const;

describe.skipIf(!testDatabaseUrl)("Kassenbuch für Läden (Postgres)", { timeout: 240_000 }, () => {
  const u = umgebung();
  beforeEach(() => leeren(u.sql)`truncate openbuch_tageseinnahmen cascade`, 60_000);
  const saldo = async (konto: string) =>
    (await u.sql<{ saldo: number }[]>`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account = ${konto}`)[0]!.saldo;
  const buch = async () => (await u.bank.cashBook(2026)).entries.map((e) => [e.number, e.kind, e.amount, e.balance]);
  /** Beide Rechenwege der EÜR, die Voranmeldung und die Nebenbücher passen zum Journal */
  async function stimmt() {
    const { abweichungen, euerAbgleich } = await import("./abgleich.ts");
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
  }

  describe.each(faelle)("$kontenrahmen, $versteuerung", (k) => {
    it("eröffnet die Kasse gegen Saldenvorträge, einmal und nur am Anfang", async () => {
      await firma(u, k);
      await u.bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 25_000 }, HEUTE);
      expect(await saldo(k.vortrag)).toBe(-25_000);
      expect(await u.bank.kasseEroeffenbar()).toBe(false);
      await expect(u.bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 1 }, HEUTE)).rejects.toThrow("steht schon");
      // Falsch gezählt: Storno und neue Zeile in einem Schritt, der Bestand muss erst danach stimmen
      const [zeile] = (await u.bank.cashBook(2026)).entries;
      await u.bank.createCashEntry(actor, { kind: "entnahme", date: "2026-10-02", amount: 20_000 }, HEUTE);
      await u.bank.aendereKassenzeile(
        actor,
        { storno: { id: zeile!.id, grund: "verzählt", am: "ursprung" }, neu: { art: "eroeffnung", date: "2026-10-01", amount: 24_000 } },
        HEUTE,
      );
      expect(await buch()).toEqual([
        [1, "eroeffnung", 25_000, 25_000],
        [3, "eroeffnung", -25_000, 0],
        [4, "eroeffnung", 24_000, 24_000],
        [2, "entnahme", -20_000, 4_000],
      ]);
      const { entries } = await u.bank.cashBook(2026);
      expect(entries[1]!.text).toContain("(verzählt)");
      await expect(
        u.bank.aendereKassenzeile(
          actor,
          { storno: { id: entries[2]!.id, grund: "nochmal" }, neu: { art: "eroeffnung", date: "2026-10-01", amount: 10_000 } },
          HEUTE,
        ),
      ).rejects.toThrow("negativ");
      await stimmt();
    });

    it("bucht eine Ausgabe ohne Beleg auf mehrere Kategorien mit einer Nummer und ohne Vorsteuer", async () => {
      await firma(u, k);
      await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 10_000 }, HEUTE);
      const belege = await import("../belege/index.ts");
      const ausgabe = { date: "2026-10-05", empfaenger: "Parkautomat Nord", grund: "Automat druckt keinen Beleg" };
      await belege.bucheKassenausgabe(
        user,
        {
          ...ausgabe,
          zeilen: [
            { kategorie: "sonstiges", wofuer: "Schlüssel", betrag: 1_250 },
            { kategorie: "buero", wofuer: "Münzrollen", betrag: 333 },
          ],
        },
        HEUTE,
      );
      expect(await buch()).toEqual([
        [1, "einlage", 10_000, 10_000],
        [2, "beleg", -1_583, 8_417],
      ]);
      const { ausgaben } = await u.reports.euerForYear(2026);
      expect(ausgaben.reduce((s, z) => s + z.amount, 0)).toBe(1_583);
      await stimmt();
      // Reicht das Bargeld nicht, bleibt kein halber Beleg liegen
      await expect(
        belege.bucheKassenausgabe(user, { ...ausgabe, zeilen: [{ kategorie: "sonstiges", wofuer: "Zu viel", betrag: 9_000 }] }, HEUTE),
      ).rejects.toThrow("negativ");
      expect(await u.sql`select 1 from documents where status = 'neu'`).toHaveLength(0);
    });

    it("bucht eine Tageseinnahme mit Karten und Trinkgeld; die Auszahlung gleicht die Karten mit Gebühr aus", async () => {
      await firma(u, k);
      const tag = {
        datum: "2026-10-28",
        zNummer: 12,
        umsaetze: [
          { steuer: { behandlung: "regulaer" as const, steuersatz: 1900 }, betrag: 119_000 },
          { steuer: { behandlung: "regulaer" as const, steuersatz: 700 }, betrag: 21_400 },
        ],
        karten: [{ anbieter: "SumUp", betrag: 51_000 }],
        trinkgeld: 1_000,
        privatentnahme: 5_000,
        gezaehlt: 84_000,
      };
      const gebucht = await u.bank.bucheTageseinnahme(actor, tag, HEUTE);
      // 1.404,00 € Umsatz ohne 500,00 € auf Karte, 10,00 € Trinkgeld und 50,00 € Entnahme
      expect(gebucht).toMatchObject({ nummern: [1, 2, 3, 4, 5, 6], differenz: 84_000 - 84_400 });
      expect(await u.bank.letzteTagesdifferenz()).toMatchObject({ date: "2026-10-28", differenz: -400, letzteZeile: 6 });
      expect(await u.bank.cashBalance()).toBe(84_400);
      expect(await saldo(k.ust19)).toBe(-19_000);
      expect(await saldo(k.durchlaufend)).toBe(0);
      expect(await saldo(k.transit)).toBe(51_000);
      // Zwei Wochen lang fehlt die Auszahlung nicht, danach meldet sie die Übersicht
      expect([await u.bank.kartenUnterwegs("2026-11-05"), await u.bank.kartenUnterwegs(HEUTE)]).toEqual([51_000, 0]);
      await expect(u.bank.bucheTageseinnahme(actor, { ...tag, datum: "2026-10-29" }, HEUTE)).rejects.toThrow("Z 12 ist schon eingetragen");
      const { computeVatFigures } = await import("../umsatzsteuer/index.ts");
      expect(await computeVatFigures({ year: 2026, month: 10 })).toMatchObject({ kz81: 100_000, kz86: 20_000 });
      await stimmt();

      const transactionId = await umsatzMit(u, { betrag: 50_150, datum: "2026-10-30", name: "SumUp Payments Ltd" });
      const [offen] = await u.bank.offeneKartenzahlungen();
      const auszahlung = await u.bank.kartenauszahlungZu({
        amount: 50_150,
        open: 50_150,
        bookingDate: "2026-10-30",
        counterpartyName: "SumUp Payments Ltd",
        purpose: "",
      });
      expect(auszahlung?.vorschlag).toEqual([offen!.id]);
      await u.bank.ordneKartenauszahlungZu(actor, { transactionId, zeilen: [offen!.id] });
      expect(await saldo(k.transit)).toBe(0);
      expect(await saldo(k.gebuehren)).toBe(850);
      expect(await u.bank.offeneKartenzahlungen()).toEqual([]);
      await expect(u.bank.storniereTageseinnahme(actor, { id: gebucht.id }, HEUTE)).rejects.toThrow("Auszahlung");
      await stimmt();

      // Aufgehoben sind die Karten wieder offen; ein zweites Mal zuordnen geht
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where kind = 'geldtransit'`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-30");
      expect(await u.bank.offeneKartenzahlungen()).toHaveLength(1);
      await u.bank.ordneKartenauszahlungZu(actor, { transactionId, zeilen: [offen!.id] });
      expect(await u.bank.offeneKartenzahlungen()).toEqual([]);
    });

    it("storniert eine Tageseinnahme nur im Ganzen; ihre Z-Nummer ist danach frei, Lücken fallen auf", async () => {
      await firma(u, k);
      const umsaetze = [{ steuer: { behandlung: "regulaer" as const, steuersatz: 1900 }, betrag: 11_900 }];
      const buche = (datum: string, zNummer: number) => u.bank.bucheTageseinnahme(actor, { datum, zNummer, umsaetze, zurBank: 1_900 }, HEUTE);
      await buche("2026-10-01", 1);
      const dritter = await buche("2026-10-03", 3);
      expect((await u.bank.tagesUebersicht()).kassen).toEqual([{ kasse: "", letzte: 3, fehlend: [2] }]);
      const zeile = (await u.bank.cashBook(2026)).entries.find((e) => e.tageseinnahmeId === dritter.id)!;
      await expect(u.bank.storniereKassenzeile(actor, { id: zeile.id }, HEUTE)).rejects.toThrow("ganze Tageseinnahme");
      await u.bank.storniereTageseinnahme(actor, { id: dritter.id, grund: "falscher Tag" }, HEUTE);
      expect(await u.bank.cashBalance()).toBe(10_000);
      await expect(u.bank.storniereTageseinnahme(actor, { id: dritter.id }, HEUTE)).rejects.toThrow("schon storniert");
      await buche("2026-10-02", 2);
      expect((await u.bank.tagesUebersicht()).kassen).toEqual([{ kasse: "", letzte: 2, fehlend: [] }]);
      await stimmt();
    });

    it("bietet „Kasse eröffnen“ nur an, solange nichts im Kassenbuch steht", async () => {
      await firma(u, k);
      expect(await u.bank.kasseEroeffenbar()).toBe(true);
      await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 10_000 }, HEUTE);
      expect(await u.bank.kasseEroeffenbar()).toBe(false);
    });

    it("vergleicht einen nachgetragenen Tag mit dem Bestand jenes Tages und storniert ihn auch an seinem Tag", async () => {
      await firma(u, k);
      await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 10_000 }, HEUTE);
      await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-20", amount: 5_000 }, HEUTE);
      const umsaetze = [{ steuer: { behandlung: "regulaer" as const, steuersatz: 1900 }, betrag: 11_900 }];
      const { id, differenz } = await u.bank.bucheTageseinnahme(actor, { datum: "2026-10-05", umsaetze, gezaehlt: 21_900 }, HEUTE);
      expect(differenz).toBe(0);
      expect(await u.bank.letzteTagesdifferenz()).toBeNull();
      await u.bank.storniereTageseinnahme(actor, { id, am: "ursprung" }, HEUTE);
      expect(await u.sql`select date::text as date from cash_entries where reverses_id is not null`).toEqual([{ date: "2026-10-05" }]);
      const { computeVatFigures } = await import("../umsatzsteuer/index.ts");
      expect((await computeVatFigures({ year: 2026, month: 10 })).kz81).toBe(0);
      const zweiter = await u.bank.bucheTageseinnahme(actor, { datum: "2025-12-30", umsaetze }, HEUTE);
      await u.sql`insert into year_closings (year) values (2025)`;
      await expect(u.bank.storniereTageseinnahme(actor, { id: zweiter.id, am: "ursprung" }, HEUTE)).rejects.toThrow("schon gemeldet");
    });

    it("zahlt Trinkgeld, das in der Kasse blieb, später aus, höchstens was offen ist", async () => {
      await firma(u, k);
      const tag = {
        datum: "2026-10-05",
        umsaetze: [{ steuer: { behandlung: "regulaer" as const, steuersatz: 1900 }, betrag: 11_900 }],
        karten: [{ anbieter: "SumUp", betrag: 6_000 }],
        trinkgeld: 1_000,
        trinkgeldAusgezahlt: false,
      };
      const { id } = await u.bank.bucheTageseinnahme(actor, tag, HEUTE);
      expect([await u.bank.offenesTrinkgeld(undefined, "2026-10-04"), await u.bank.offenesTrinkgeld(undefined, HEUTE)]).toEqual([0, 1_000]);
      await expect(u.bank.zahleTrinkgeldAus(actor, { date: "2026-10-04", amount: 1 }, HEUTE)).rejects.toThrow(/nur 0,00\s€ Trinkgeld offen/);
      const auszahlung = await u.bank.zahleTrinkgeldAus(actor, { date: "2026-10-09", amount: 1_000 }, HEUTE);
      expect(await saldo(k.durchlaufend)).toBe(0);
      await expect(u.bank.zahleTrinkgeldAus(actor, { date: "2026-10-10", amount: 1 }, HEUTE)).rejects.toThrow("Trinkgeld offen");
      await expect(u.bank.storniereTageseinnahme(actor, { id }, HEUTE)).rejects.toThrow("Storniere zuerst die Auszahlung");
      await u.bank.storniereKassenzeile(actor, { id: auszahlung.id }, HEUTE);
      await u.bank.storniereTageseinnahme(actor, { id }, HEUTE);
      expect(await saldo(k.durchlaufend)).toBe(0);
      await stimmt();
    });

    it("nimmt einen Z-Bon ohne Umsatz mit seiner Nummer an und hebt ihn wieder auf", async () => {
      await firma(u, k);
      await u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 10_000 }, HEUTE);
      const { id, nummern, differenz } = await u.bank.bucheTageseinnahme(actor, { datum: "2026-10-02", zNummer: 7, umsaetze: [], gezaehlt: 9_900 }, HEUTE);
      expect([nummern, differenz]).toEqual([[], -100]);
      expect(await u.bank.letzteTagesdifferenz()).toMatchObject({ differenz: -100, letzteZeile: 1 });
      expect(await u.bank.tagesUebersicht()).toMatchObject({ kassen: [{ letzte: 7 }], ohneUmsatz: [{ id, zNummer: 7 }] });
      await u.bank.storniereTageseinnahme(actor, { id }, HEUTE);
      expect(await u.bank.tagesUebersicht()).toMatchObject({ kassen: [], ohneUmsatz: [] });
    });

    it("erstattet einem Kunden eine Stornorechnung bar", async () => {
      await firma(u, k);
      const { id, number } = await rechnung(u, [{ netto: 10_000, satz: 1900 }]);
      await u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date: "2026-10-01", amount: 11_900 }, HEUTE);
      expect(await u.bank.offeneErstattungen()).toEqual([]);
      const { cancelInvoice } = await import("../rechnungen/index.ts");
      await cancelInvoice(actor, id, "2026-11-10");
      const [posten] = await u.bank.offeneErstattungen();
      expect(posten).toMatchObject({ offen: 11_900 });
      await expect(u.bank.erstatteBar(actor, { invoiceId: posten!.id, date: HEUTE, amount: 12_000 }, HEUTE)).rejects.toThrow(/offen/);
      await u.bank.erstatteBar(actor, { invoiceId: posten!.id, date: HEUTE, amount: 11_900, offen: 11_900 }, HEUTE);
      expect(number).toBeTruthy();
      expect(await u.bank.cashBalance()).toBe(0);
      expect(await u.bank.offeneErstattungen()).toEqual([]);
      expect(await saldo(k.ust19)).toBe(0);
      await stimmt();
      // Die Erstattung lässt sich wie jede Zeile stornieren
      const zeile = (await u.bank.cashBook(2026)).entries.at(-1)!;
      await expect(u.bank.storniereKassenzeile(actor, { id: zeile.id }, HEUTE)).resolves.toMatchObject({ amount: 11_900 });
      expect(await u.bank.offeneErstattungen()).toHaveLength(1);
    });
  });
});

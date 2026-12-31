import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { berlin, euer, HEUTE, hotelbeleg, reiseumgebung, salden } from "./test-reise.ts";

/* Ausgelegte Belege: vor der Reise bezahlt, teils schon bezahlt, § 13b, Tag der Zahlung des Inhabers. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("Auslagen einer Reise (Postgres)", { timeout: 180_000 }, () => {
  const u = reiseumgebung(umgebung());
  const mitarbeiter = () => ({ reisender: "mitarbeiter" as const, employeeId: u.employeeId, name: "" });
  /** Reise nur mit ausgelegten Belegen und ohne Verpflegung */
  const reise = (belege: { documentId: string; bezahltAm?: string }[], angaben: Parameters<typeof berlin>[0] = {}) =>
    berlin({ fahrten: [], ausgaben: [], belege: belege.map((b) => ({ ...b, ausgelegt: true })), ...angaben });
  /** Fahrkarte über 119,00 €, im August für die Reise im Oktober gekauft */
  const fahrkarte = (angaben = {}) =>
    hotelbeleg(u, {
      ...{ supplierName: "Bahn Beispiel AG", documentDate: "2026-08-10", serviceFrom: "2026-10-05", serviceTo: "2026-10-07" },
      ...{ amounts: [{ taxRate: 1900, net: 100_00, tax: 19_00 }], positions: [{ category: "fahrtkosten", taxRate: 1900, net: 100_00 }] },
      ...angaben,
    } as Parameters<typeof hotelbeleg>[1]);
  const amTag = async (konto: string) =>
    (
      await u.sql`select e.date::text as tag, sum(l.debit - l.credit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.account = ${konto} group by e.date having sum(l.debit - l.credit) <> 0 order by e.date`
    ).map((x) => [x.tag, x.saldo]);

  it("erstattet eine vor der Reise gekaufte Fahrkarte; die Vorsteuer des Inhabers zählt am Tag seiner Zahlung", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const documentId = await fahrkarte();
    expect(await amTag("1576")).toEqual([["2026-10-07", 19_00]]);
    await u.r.reiseBuchen(actor, reise([{ documentId, bezahltAm: "2026-08-12" }]), HEUTE);
    expect(await u.bank.openAmount(documentId)).toBe(0);
    // § 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG: Rechnung und Zahlung liegen vor der Leistung
    expect(await amTag("1576")).toEqual([["2026-08-12", 19_00]]);
    expect(await euer()).toMatchObject({ "pauschale:verpflegung": 56_00 });
    expect((await salden(u))["1890"]).toBe(-(56_00 + 119_00));
  });

  it("erstattet einer beschäftigten Person auch Belege nach § 13b, mit der Steuer der Zahlung", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const documentId = await fahrkarte({ reverseCharge: "eu", supplierUstId: "ATU12345678", amounts: [{ taxRate: 1900, net: 100_00, tax: 0 }] });
    const r = reise([{ documentId }], mitarbeiter());
    await u.r.reiseBuchen(actor, r, HEUTE);
    expect((await u.r.reiseDetail(r.id!))!.offen).toBe(56_00 + 100_00);
    expect(await salden(u)).toMatchObject({ "1407": 19_00, "3837": -19_00, "3790": -156_00 });
    await u.r.reiseStornieren(actor, { id: r.id!, grund: "Falsche Person" }, HEUTE);
    expect(await u.bank.openAmount(documentId)).toBe(100_00);
    expect(await salden(u)).toMatchObject({ "1407": 19_00, "3837": -19_00, "3300": -100_00 });
  });

  it("zeigt und erstattet nur, was an einem teils bezahlten Beleg noch offen ist", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const documentId = await hotelbeleg(u);
    await u.bank.allocate(actor, { kind: "document", transactionId: await umsatz(u, -100_00, "2026-10-08"), documentId, amount: -100_00 });
    const r = reise([{ documentId }], mitarbeiter());
    const frage = { ...{ id: r.id!, reisender: "mitarbeiter" as const, employeeId: u.employeeId }, gbrPartnerNumber: null, name: "", ziel: "Berlin" };
    const { belege } = await u.r.reiseUmfeld({ ...frage, beginn: r.beginn, ende: r.ende });
    expect(belege).toMatchObject([{ documentId, betrag: 214_00, offen: 114_00, unterkunft: true }]);
    await u.r.entwurfSpeichern(actor, r);
    expect(await u.r.reisenListe()).toMatchObject([{ stand: "entwurf", betrag: 56_00 + 114_00 }]);
    await u.r.reiseBuchen(actor, r, HEUTE);
    expect(await u.r.reisenListe()).toMatchObject([{ stand: "gebucht", betrag: 170_00, offen: 170_00 }]);
  });

  it("zählt die Auslage des Inhabers im Jahr seiner Zahlung, ohne Angabe am Tag der Rechnung", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const imJahr = async (bezahltAm?: string) => {
      const documentId = await hotelbeleg(u, { documentDate: "2025-12-29", serviceFrom: "2025-12-29", serviceTo: null });
      const tage = ["2025-12-30", "2025-12-31"].map((datum) => ({ datum, nacht: null, privat: true }));
      const kopf = { beginn: "2025-12-30", ende: "2025-12-31", uebernachtung: false, tage };
      const { id } = await u.r.reiseBuchen(actor, reise([{ documentId, bezahltAm }], kopf), HEUTE);
      const summen = [await euer(2025), await euer(2026)].map((z) => Object.values(z).reduce((s, x) => s + x, 0));
      await u.r.reiseStornieren(actor, { id, grund: "Nächster Fall" }, HEUTE);
      return summen;
    };
    // § 11 Abs. 2 Satz 1 EStG
    expect(await imJahr("2026-01-02")).toEqual([0, 214_00]);
    expect(await imJahr()).toEqual([214_00, 0]);
  });
});

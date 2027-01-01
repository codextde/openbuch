import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "../belege/beleg-schema.ts";
import { euer, hotelbeleg, salden } from "../reisen/test-reise.ts";
import { actor, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Belege, deren Steuer an der Zahlung hängt, später bar oder privat bezahlt: vor der Leistung in Rechnung gestellt, etwa Bahnkarte und
 * Hotel vor der Reise, und § 13b. Die Zahlung muss dasselbe bewirken wie eine über die Bank. Alle Daten sind erfunden.
 */
const HEUTE = "2026-12-01";
const konten = {
  SKR03: { vorsteuer: "1576", vorsteuer13b: "1577", ust13b: "1787", verb: "1600", privat: "1890", bank: "1200", kosten: "4964" },
  SKR04: { vorsteuer: "1406", vorsteuer13b: "1407", ust13b: "3837", verb: "3300", privat: "2180", bank: "1800", kosten: "6837" },
} as const;

describe.skipIf(!testDatabaseUrl)("Beleg mit wartender Steuer bar oder privat bezahlen (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  /** 1.000,00 € netto vom 05.10.2026 */
  const beleg = (angaben: Partial<DocumentInput> = {}) =>
    hotelbeleg(u, {
      ...{ supplierName: "Software Beispiel GmbH", documentDate: "2026-10-05", serviceFrom: "2026-11-20", serviceTo: null },
      ...{ amounts: [{ taxRate: 1900, net: 1000_00, tax: 190_00 }], positions: [{ category: "software", taxRate: 1900, net: 1000_00 }] },
      ...angaben,
    } as Parameters<typeof hotelbeleg>[1]);
  const ausland = (angaben = {}) =>
    beleg({
      ...{ reverseCharge: "eu", supplierUstId: "ATU12345678", amounts: [{ taxRate: 1900, net: 1000_00, tax: 0 }] },
      ...angaben,
    } as Partial<DocumentInput>);
  const zahle = (documentId: string, amount: number, date: string) => u.bank.erfasseBelegzahlung(actor, { documentId, weg: "privat", amount, date }, HEUTE);
  const bankzahlung = async (documentId: string, amount: number, date: string) =>
    u.bank.allocate(actor, { kind: "document", transactionId: await umsatz(u, -amount, date), documentId, amount: -amount });
  /** Saldo des Kontos bis zu diesem Tag */
  const bis = async (tag: string, konto: string) => {
    const [zeile] = await u.sql`select coalesce(sum(l.debit - l.credit), 0)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.account = ${konto} and e.date <= ${tag}`;
    return zeile!.saldo as number;
  };

  describe.each(["SKR03", "SKR04"] as const)("%s", (kontenrahmen) => {
    const k = konten[kontenrahmen];

    it("zieht die Vorsteuer mit der Zahlung vor der Leistung und wartet nach dem Storno wieder auf sie", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const id = await beleg();
      const vorsteuer = async () => [await bis("2026-10-09", k.vorsteuer), await bis("2026-10-10", k.vorsteuer), await bis(HEUTE, k.vorsteuer)];
      expect(await vorsteuer()).toEqual([0, 0, 190_00]);
      const { id: zahlung } = await zahle(id, 1190_00, "2026-10-10");
      expect(await vorsteuer()).toEqual([0, 190_00, 190_00]);
      expect(await salden(u)).toEqual({ [k.kosten]: 1000_00, [k.vorsteuer]: 190_00, [k.privat]: -1190_00 });
      const texte = await u.sql`select description from journal_entries where source_type = 'freigabe' and date = '2026-10-10'`;
      expect(texte.map((x) => x.description.split(":")[0])).toEqual(["Vorsteuer aus Leistungszeitraum nach der Zahlung"]);
      expect(Object.values(await euer()).reduce((s, x) => s + x, 0)).toBe(1190_00);
      await u.bank.storniereBelegzahlung(actor, zahlung, "2026-10-12");
      expect(await bis("2026-10-12", k.vorsteuer)).toBe(0);
      expect(await salden(u)).toEqual({ [k.kosten]: 1000_00, [k.vorsteuer]: 190_00, [k.verb]: -1190_00 });
      expect(await euer()).toEqual({});
    });

    it("teilt die Vorsteuer bei Teilzahlungen wie die Bank", async () => {
      const verlauf = async (weg: typeof zahle | typeof bankzahlung) => {
        await firma(u, { kontenrahmen, versteuerung: "ist" });
        const id = await beleg();
        await weg(id, 333_33, "2026-10-10");
        const nachDerErsten = await bis("2026-10-10", k.vorsteuer);
        await weg(id, 856_67, "2026-11-25");
        return [nachDerErsten, await bis("2026-11-19", k.vorsteuer), await bis(HEUTE, k.vorsteuer), await euer()];
      };
      const privat = await verlauf(zahle);
      expect(privat.slice(0, 3)).toEqual([53_22, 53_22, 190_00]);
      const { grundstand } = await import("./test-korrektur-ausbuchung.ts");
      await grundstand(u);
      expect(await verlauf(bankzahlung)).toEqual(privat);
    });

    it("bucht Skonto auf einen Beleg vor der Leistung wie die Bank", async () => {
      const verlauf = async (zahlen: (id: string) => Promise<unknown>) => {
        await firma(u, { kontenrahmen, versteuerung: "soll" });
        const id = await beleg();
        await zahlen(id);
        expect(await u.bank.openAmount(id)).toBe(0);
        const { [k.privat]: _, [k.bank]: __, ...stand } = await salden(u);
        return [stand, await euer(), await bis("2026-10-10", k.vorsteuer)];
      };
      const angaben = { weg: "privat" as const, amount: 1166_20, date: "2026-10-10", skonto: true };
      const privat = await verlauf((documentId) => u.bank.erfasseBelegzahlung(actor, { ...angaben, documentId }, HEUTE));
      const { grundstand } = await import("./test-korrektur-ausbuchung.ts");
      await grundstand(u);
      const bank = await verlauf(async (id) => {
        await bankzahlung(id, 1166_20, "2026-10-10");
        await u.bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-10-10", amount: -23_80 });
      });
      expect(privat).toEqual(bank);
      // Mit § 13b gibt es Skonto auch über die Bank nicht; gebucht wird dann nichts
      const documentId = await ausland();
      await expect(u.bank.erfasseBelegzahlung(actor, { ...angaben, documentId, amount: 980_00 }, HEUTE)).rejects.toThrow(/Skonto auf Belege mit § 13b/);
      expect(await u.bank.openAmount(documentId)).toBe(1000_00);
    });

    it("§ 13b: bezahlt den Beleg und lässt die Steuer bei einer Zahlung vor der Leistung mit ihr entstehen", async () => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const erbracht = await ausland({ serviceFrom: "2026-10-02" });
      await zahle(erbracht, 1000_00, "2026-10-10");
      expect(await u.bank.openAmount(erbracht)).toBe(0);
      expect(await salden(u)).toEqual({ [k.kosten]: 1000_00, [k.vorsteuer13b]: 190_00, [k.ust13b]: -190_00, [k.privat]: -1000_00 });

      const spaeter = await ausland();
      const steuer = async (tag: string) => [await bis(tag, k.vorsteuer13b), await bis(tag, k.ust13b)];
      expect(await steuer("2026-10-31")).toEqual([190_00, -190_00]);
      const { id: zahlung } = await zahle(spaeter, 1000_00, "2026-10-20");
      // § 13b Abs. 4 Satz 2 UStG: mit der Vereinnahmung vor der Leistung
      expect(await steuer("2026-10-19")).toEqual([190_00, -190_00]);
      expect(await steuer("2026-10-20")).toEqual([380_00, -380_00]);
      expect(await salden(u)).toEqual({ [k.kosten]: 2000_00, [k.vorsteuer13b]: 380_00, [k.ust13b]: -380_00, [k.privat]: -2000_00 });
      expect(Object.values(await euer()).reduce((s, x) => s + x, 0)).toBe(2000_00);
      await u.bank.storniereBelegzahlung(actor, zahlung, "2026-10-21");
      expect(await steuer("2026-10-21")).toEqual([190_00, -190_00]);
      expect(await bis(HEUTE, k.verb)).toBe(-1000_00);
    });
  });

  it("verweist auf den Bankabgleich, wenn das Jahr der Leistung abgeschlossen ist", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    // Erst abschließen: In einem offenen Jahr bucht der Beleg die Freigabe schon mit, und die Frage stellt sich nicht
    await u.sql`insert into year_closings (year) values (2027)`;
    const id = await beleg({ serviceFrom: "2027-01-20" });
    await expect(zahle(id, 1190_00, "2026-10-10")).rejects.toThrow(/Jahr der Leistung ist abgeschlossen/);
    expect(await u.sql`select 1 from openbuch_belegzahlungen`).toHaveLength(0);
  });
});

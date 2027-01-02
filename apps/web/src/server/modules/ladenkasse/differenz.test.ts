import { ACCOUNTS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";

/* Gezählt und errechnet, Kassenbuch und Jahresabschluss: Am Ende steht in den Büchern, was in der Kasse liegt */

describe.skipIf(!testDatabaseUrl)("Kassendifferenz und Jahresende (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const abschluss = (gezaehlt: number | null) => l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt }, l.jetzt);
  const bewege = (art: "einlage" | "aus_kassenbuch" | "zur_bank", betrag: number, trotzdem?: boolean) =>
    l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art, betrag, ...(trotzdem === undefined ? {} : { trotzdem }) }, l.jetzt);
  const bestand = async () => (await l.sql<{ n: number }[]>`select coalesce(sum(amount), 0)::int as n from cash_entries`)[0]!.n;
  const saldo = async (konto: string) =>
    (await l.sql<{ n: number }[]>`select coalesce(sum(debit - credit), 0)::int as n from journal_lines where account = ${konto}`)[0]!.n;
  const hinweise = async () => (await l.kasse.kassenHinweise(l.jetzt)).filter((h) => h.art === "differenz").map((h) => h.text);

  it("bucht einen Fehlbetrag mit seiner Ursache; danach stimmen Kasse, Kassenbuch und Konto überein", async () => {
    await eroeffne(l);
    await bewege("einlage", 50_00);
    await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await abschluss(53_00)).toMatchObject({ differenz: -1_20, buchungsfehler: null });
    expect(await bestand()).toBe(54_20);
    expect(await hinweise()).toEqual([expect.stringMatching(/am 04\.01\.2027 fehlten 1,20.€\. Buche die Differenz/)]);
    const [offen] = await l.kasse.offeneDifferenzen();
    expect(offen).toMatchObject({ kasse: "Tresen", nummer: 3, datum: "2027-01-04", differenz: -1_20 });
    const buche = () => l.kasse.bucheDifferenz(lea, { vorgangId: offen!.vorgangId, ursache: "Falsch herausgegeben" }, l.jetzt);
    await buche();
    expect(await bestand()).toBe(53_00);
    expect(await saldo(ACCOUNTS.SKR03.kasse)).toBe(53_00);
    expect(await hinweise()).toEqual([]);
    await expect(buche()).rejects.toThrow("steht schon im Kassenbuch");
    expect(await bestand()).toBe(53_00);
  });

  it("bucht einen Überschuss mit der gewählten Steuer, obwohl das Kassenbuch sonst kein Bargeld von Kunden nimmt", async () => {
    await eroeffne(l);
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss(7_00);
    const [offen] = await l.kasse.offeneDifferenzen();
    expect(offen!.differenz).toBe(2_80);
    const input = { vorgangId: offen!.vorgangId, ursache: "Wohl ein Verkauf ohne Beleg" };
    await expect(l.kasse.bucheDifferenz(lea, input, l.jetzt)).rejects.toThrow("mit welcher Umsatzsteuer");
    await l.kasse.bucheDifferenz(lea, { ...input, steuer: { behandlung: "regulaer", steuersatz: 1900 } }, l.jetzt);
    expect(await bestand()).toBe(7_00);
    expect(await saldo(ACCOUNTS.SKR03.ust[1900])).toBe(-45);
    // Storniert jemand die Buchung, ist die Differenz wieder offen
    const [zeile] = await l.sql<{ id: string }[]>`select id from cash_entries where amount = 280`;
    await l.bank.reverseCashEntry(lea.id, zeile!.id, "2027-01-04");
    expect(await l.kasse.offeneDifferenzen()).toHaveLength(1);
  });

  it("bucht den Fehlbetrag einer neuen Kasse, die den Namen und die Belegnummer einer alten trägt", async () => {
    await eroeffne(l);
    await bewege("einlage", 50_00);
    await abschluss(49_00);
    const buche = async () => {
      const [offen] = await l.kasse.offeneDifferenzen();
      await l.kasse.bucheDifferenz(lea, { vorgangId: offen!.vorgangId, ursache: "Falsch herausgegeben" }, l.jetzt);
    };
    await buche();
    const angaben = { fusszeile: "", kartenanbieter: "Karte", art: "tablet" as const, geraet: "", angeschafftAm: null };
    await l.kasse.aendereKasse(lea.id, { id: l.kasseId, name: "Tresen alt", ...angaben });
    await l.kasse.nimmAusserBetrieb(lea.id, { id: l.kasseId, grund: "Neues Gerät" }, l.jetzt);
    l.kasseId = (await l.kasse.legeKasseAn(lea.id, { tseId: l.tseId, name: "Tresen", art: "tablet" }, l.jetzt)).id;
    await bewege("einlage", 50_00);
    await abschluss(45_00);
    expect(await l.kasse.offeneDifferenzen()).toMatchObject([{ kasse: "Tresen", nummer: 2, differenz: -5_00 }]);
    await buche();
    expect(await bestand()).toBe(94_00);
    expect(await hinweise()).toEqual([]);
  });

  it("warnt, wenn das Wechselgeld nicht im Kassenbuch steht, und nimmt es erst nach „Trotzdem“", async () => {
    await eroeffne(l);
    await expect(bewege("aus_kassenbuch", 50_00)).rejects.toMatchObject({ felder: ["trotzdem"] });
    await l.bank.createCashEntry(lea.id, { kind: "einlage", date: "2027-01-04", amount: 30_00 }, "2027-01-04");
    await bewege("aus_kassenbuch", 30_00);
    // Dasselbe Geld holt niemand zweimal
    await expect(bewege("aus_kassenbuch", 1_00)).rejects.toThrow("steht nicht im Kassenbuch");
    await bewege("aus_kassenbuch", 1_00, true);
  });

  it("schließt ein Jahr erst ab, wenn die Ladenkasse alles gebucht hat", async () => {
    await eroeffne(l, { rechtsform: "gmbh", versteuerung: "soll" });
    const { closeYear } = await import("../jahresabschluss/index.ts");
    stelle(l, "2027-12-31");
    await bewege("aus_kassenbuch", 50_00, true);
    await verkaufe(l, [{ artikelId: l.kerze }]);
    const schliesse = () => closeYear(lea.id, 2027, "2028-03-01");
    await expect(schliesse()).rejects.toThrow("„Tresen“ offener Kassentag 1 vom 31.12.2027");
    await bewege("zur_bank", 50_00);
    expect((await abschluss(10_00)).buchungsfehler).toContain("negativ");
    await expect(schliesse()).rejects.toThrow("„Tresen“ Abschluss 1 vom 31.12.2027, „Tresen“ Differenz, Beleg 4 vom 31.12.2027");
    await l.bank.createCashEntry(lea.id, { kind: "abhebung", date: "2027-12-31", amount: 50_00 }, "2028-03-01");
    expect(await l.kasse.bucheOffene(lea.id, l.jetzt)).toEqual([]);
    await expect(schliesse()).rejects.toThrow("Differenz, Beleg 4");
    const [offen] = await l.kasse.offeneDifferenzen();
    await l.kasse.bucheDifferenz(lea, { vorgangId: offen!.vorgangId, ursache: "Trinkgeld", steuer: { behandlung: "regulaer", steuersatz: 1900 } }, l.jetzt);
    // Was sonst zum Jahr fehlt, ist nicht die Ladenkasse
    const danach = await schliesse().then(() => "", String);
    expect(danach).not.toContain("Ladenkasse");
  });
});

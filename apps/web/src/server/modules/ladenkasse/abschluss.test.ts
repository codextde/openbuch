import { ACCOUNTS, type Kontenrahmen } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { echterBeleg, erfasse, eroeffne, laden, lea, stelle, verkaufe } from "./test/laden.ts";

describe.skipIf(!testDatabaseUrl)("Kassentag abschließen und buchen (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const saldo = async (konto: string) =>
    (await l.sql<{ saldo: number }[]>`select coalesce(sum(debit - credit), 0)::int as saldo from journal_lines where account = ${konto}`)[0]!.saldo;
  const kassenbuch = () =>
    l.sql<{ kind: string; amount: number; tax_treatment: string | null; tax_rate: number | null }[]>`
      select kind, amount::int as amount, tax_treatment, tax_rate from cash_entries order by number`;
  const abschluss = (gezaehlt: number | null = null) => l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt }, l.jetzt);
  const bewege = (art: "einlage" | "entnahme" | "aus_kassenbuch" | "ins_kassenbuch" | "von_bank" | "zur_bank", betrag: number, trotzdem = false) =>
    l.kasse.bewege(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, art, betrag, trotzdem }, l.jetzt);

  describe.each([
    { kontenrahmen: "SKR03", versteuerung: "ist" },
    { kontenrahmen: "SKR04", versteuerung: "soll" },
  ] as const)("$kontenrahmen, $versteuerung", ({ kontenrahmen, versteuerung }) => {
    const k = ACCOUNTS[kontenrahmen satisfies Kontenrahmen];

    it("bucht den Umsatz je Satz, Karten in den Geldtransit und die Entnahme", async () => {
      await eroeffne(l, { kontenrahmen, versteuerung });
      await bewege("einlage", 100_00);
      await verkaufe(l, [{ artikelId: l.brot }, { artikelId: l.kerze }]);
      await verkaufe(l, [{ artikelId: l.kerze }], "karte");
      await bewege("entnahme", 20_00);
      const ergebnis = await abschluss(94_10);
      expect(ergebnis).toMatchObject({ zNummer: 1, buchungsfehler: null });
      expect(await kassenbuch()).toEqual([
        { kind: "einnahme", amount: 4_20, tax_treatment: "regulaer", tax_rate: 700 },
        { kind: "einnahme", amount: 19_80, tax_treatment: "regulaer", tax_rate: 1900 },
        { kind: "karte", amount: -9_90, tax_treatment: null, tax_rate: null },
        { kind: "einlage", amount: 100_00, tax_treatment: null, tax_rate: null },
        { kind: "entnahme", amount: -20_00, tax_treatment: null, tax_rate: null },
      ]);
      expect(await saldo(k.kasse)).toBe(94_10);
      expect(await saldo(k.geldtransit)).toBe(9_90);
      expect(await saldo(k.erloese[1900])).toBe(-16_64);
      expect(await saldo(k.ust[1900])).toBe(-3_16);
      expect(await saldo(k.erloese[700])).toBe(-3_93);
      // Noch einmal buchen ändert nichts
      expect(await l.kasse.bucheOffene(lea.id, l.jetzt)).toEqual([]);
      expect(await kassenbuch()).toHaveLength(5);
    });

    it("nimmt eine Rechnung bar an, bucht sie sofort und nach dem Storno wieder zurück", async () => {
      await eroeffne(l, { kontenrahmen, versteuerung });
      const invoiceId = await rechnung();
      const { vorgangId } = await l.kasse.kassiereRechnung(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, invoiceId, betrag: 119_00 }, l.jetzt);
      const bon = await echterBeleg(l, vorgangId);
      expect(bon).toMatchObject({ art: "rechnung", summe: 119_00 });
      // Bei Ist entsteht die Steuer mit der Zahlung, bei Soll ist sie längst entstanden (DSFinV-K, Anlage 2)
      expect(bon.tse!.vorgangsdaten).toBe(
        versteuerung === "ist" ? "Beleg^119.00_0.00_0.00_0.00_0.00^119.00:Bar" : "Beleg^0.00_0.00_0.00_0.00_119.00^119.00:Bar",
      );
      expect(await saldo(k.kasse)).toBe(119_00);
      const offen = async () => (await l.bank.cashInvoiceCandidates()).map((c) => c.open);
      expect(await offen()).toEqual([]);
      await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId, grund: "Doch Überweisung" }, l.jetzt);
      expect(await saldo(k.kasse)).toBe(0);
      expect(await offen()).toEqual([119_00]);
      // Der Abschluss bucht die Rechnung nicht noch einmal
      await abschluss(0);
      expect(await saldo(k.kasse)).toBe(0);
    });
  });

  /** Eine festgeschriebene Rechnung über 119 € brutto zu 19 % */
  async function rechnung(): Promise<string> {
    const stammdaten = await import("../stammdaten/index.ts");
    const rechnungen = await import("../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../auswertungen/test-umsatz-stand.ts");
    const kontakt = await stammdaten.createContact(lea.id, {
      kundennummer: "10001",
      name: "Gasthof Muster",
      strasse: "Am Markt 2",
      plz: "12345",
      ort: "Musterstadt",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const entwurf = await rechnungen.createDraft(lea.id, {
      contactId: kontakt.id,
      issueDate: "2027-01-02",
      serviceFrom: "2027-01-02",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Brote für das Fest", quantity: 1000, unit: "Psch.", unitPrice: 100_00, taxRate: 1900 }],
    });
    await rechnungen.finalizeInvoice(lea.id, entwurf.id, kleinunternehmerStand);
    return entwurf.id;
  }

  it("nimmt Bargeld von Kunden nicht mehr an der Kasse vorbei an", async () => {
    await eroeffne(l);
    const invoiceId = await rechnung();
    const steuer = { behandlung: "regulaer", steuersatz: 1900 } as const;
    await expect(l.bank.createCashIncome(lea.id, { date: "2027-01-04", amount: 1_00, text: "Flohmarkt", steuer }, "2027-01-04")).rejects.toThrow(
      "über die Ladenkasse „Tresen“",
    );
    await expect(l.bank.createCashInvoiceEntry(lea.id, { invoiceId, date: "2027-01-04", amount: 119_00 }, "2027-01-04")).rejects.toThrow("Rechnung kassieren");
    // Auch ein Weg am Programm vorbei scheitert am Ende der Transaktion
    await expect(
      l.sql`insert into cash_entries (number, date, amount, kind, text, tax_treatment, tax_rate) values (1, '2027-01-04', 100, 'einnahme', 'x', 'regulaer', 1900)`,
    ).rejects.toThrow("Bargeld von Kunden geht über die Ladenkasse");
    // Was vor der Inbetriebnahme war, kommt nur mit einem Grund nach
    const davor = { date: "2027-01-03", amount: 1_00, text: "Flohmarkt", steuer };
    await expect(l.bank.createCashIncome(lea.id, davor, "2027-01-04")).rejects.toThrow("warum du es erst jetzt einträgst");
    await l.bank.createCashIncome(lea.id, { ...davor, nachtrag: "Zettel erst heute gefunden" }, "2027-01-04");
    // Der Z-Bon einer anderen Kasse geht weiter, einer mit dem Namen der eigenen nicht
    const tag = { datum: "2027-01-04", zNummer: 9, umsaetze: [{ steuer, betrag: 10_00 }] };
    await l.bank.bucheTageseinnahme(lea.id, { ...tag, kasse: "Marktstand" }, "2027-01-04");
    await expect(l.bank.bucheTageseinnahme(lea.id, { ...tag, kasse: "tresen" }, "2027-01-04")).rejects.toThrow("Ihre Tage bucht sie mit dem Abschluss selbst");
  });

  it("belegt einen Fehlbetrag beim Zählen und beginnt den nächsten Tag mit dem gezählten Geld", async () => {
    await eroeffne(l);
    await bewege("aus_kassenbuch", 50_00, true);
    await verkaufe(l, [{ artikelId: l.brot }]);
    await abschluss(53_00);
    const [differenz] = await l.sql<{ id: string }[]>`select id from openbuch_ladenkasse_vorgaenge where art = 'differenz'`;
    expect((await echterBeleg(l, differenz!.id)).tse!.vorgangsdaten).toBe("Beleg^0.00_0.00_0.00_0.00_-1.20^-1.20:Bar");
    stelle(l, "2027-01-05");
    await verkaufe(l, [{ artikelId: l.brot }]);
    const tage = await l.sql`select z_nummer, tag, anfangsbestand::int as anfang from openbuch_ladenkasse_tage order by z_nummer`;
    expect(tage).toMatchObject([
      { z_nummer: 1, tag: "2027-01-04", anfang: 0 },
      { z_nummer: 2, tag: "2027-01-05", anfang: 53_00 },
    ]);
    // Das Wechselgeld aus dem Kassenbuch bucht niemand, die Differenz erst jemand mit ihrer Ursache
    expect(await kassenbuch()).toEqual([{ kind: "einnahme", amount: 4_20, tax_treatment: "regulaer", tax_rate: 700 }]);
  });

  it("schließt einen vergessenen Tag vor dem ersten Verkauf des nächsten und bricht den liegengebliebenen Verkauf ab", async () => {
    await eroeffne(l);
    await verkaufe(l, [{ artikelId: l.brot }]);
    const liegen = await erfasse(l, [{ artikelId: l.kerze }]);
    await expect(abschluss()).rejects.toThrow("läuft noch ein Verkauf");
    stelle(l, "2027-01-05", "08:00");
    const neu = await verkaufe(l, [{ artikelId: l.brot }]);
    expect(await echterBeleg(l, liegen)).toMatchObject({ abgebrochen: true, zNummer: 1 });
    expect(await echterBeleg(l, neu)).toMatchObject({ nummer: 3, zNummer: 2 });
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
    // Der Zeitplan schließt denselben Weg, hier ohne etwas zu tun
    expect(await l.kasse.schliesseVergessene(l.jetzt)).toEqual([]);
    stelle(l, "2027-01-06", "00:10");
    expect(await l.kasse.schliesseVergessene(l.jetzt)).toEqual([]);
    expect(await l.sql`select 1 from openbuch_ladenkasse_abschluesse`).toHaveLength(2);
  });

  it("bucht einen Tag mit mehr Rückgaben als Verkäufen mit umgekehrtem Vorzeichen", async () => {
    await eroeffne(l);
    const id = await verkaufe(l, [{ artikelId: l.kerze }]);
    await abschluss(9_90);
    stelle(l, "2027-01-05");
    await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId: id, grund: "Ware zurück" }, l.jetzt);
    expect((await abschluss(0)).buchungsfehler).toBeNull();
    expect((await kassenbuch()).map((z) => z.amount)).toEqual([9_90, -9_90]);
    expect(await saldo(ACCOUNTS.SKR03.erloese[1900])).toBe(0);
  });

  it("zahlt nicht mehr aus, als in der Kasse ist, und nimmt von einer GmbH kein privates Geld", async () => {
    await eroeffne(l, { rechtsform: "gmbh", versteuerung: "soll" });
    await expect(bewege("zur_bank", 1_00)).rejects.toThrow("In der Kasse sind nur 0,00");
    await expect(bewege("einlage", 1_00)).rejects.toThrow("gehört bei einer Gesellschaft");
    await bewege("von_bank", 50_00);
    await bewege("zur_bank", 20_00);
    await abschluss(30_00);
    expect(await kassenbuch()).toMatchObject([
      { kind: "abhebung", amount: 50_00 },
      { kind: "einzahlung", amount: -20_00 },
    ]);
  });

  it("nimmt eine Entnahme, die erst am nächsten Tag storniert wird, als Einlage zurück", async () => {
    await eroeffne(l);
    await bewege("einlage", 50_00);
    const { vorgangId } = await bewege("entnahme", 20_00);
    await abschluss(30_00);
    stelle(l, "2027-01-05");
    await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId, grund: "Geld zurückgelegt" }, l.jetzt);
    expect((await abschluss(50_00)).buchungsfehler).toBeNull();
    expect((await kassenbuch()).map((z) => [z.kind, z.amount])).toEqual([
      ["einlage", 50_00],
      ["entnahme", -20_00],
      ["einlage", 20_00],
    ]);
  });

  it("verkauft als Kleinunternehmer ohne Umsatzsteuer", async () => {
    await eroeffne(l, { kleinunternehmer: true });
    const bon = await echterBeleg(l, await verkaufe(l, [{ artikelId: l.kerze }]));
    expect(bon.steuern).toEqual([{ steuer: "kleinunternehmer", brutto: 9_90, netto: 9_90, ust: 0 }]);
    expect(bon.tse!.vorgangsdaten).toBe("Beleg^0.00_0.00_0.00_0.00_9.90^9.90:Bar");
    await abschluss(9_90);
    expect(await kassenbuch()).toEqual([{ kind: "einnahme", amount: 9_90, tax_treatment: "kleinunternehmer", tax_rate: 0 }]);
  });

  it("lässt den Abschluss gelten, wenn das Kassenbuch ihn nicht nimmt, und bucht ihn später nach", async () => {
    await eroeffne(l);
    await bewege("aus_kassenbuch", 50_00, true);
    await bewege("zur_bank", 30_00);
    // Das Wechselgeld steht nicht im Kassenbuch, die Einzahlung brächte es also ins Minus
    const ergebnis = await abschluss(20_00);
    expect(ergebnis.buchungsfehler).toContain("negativ");
    expect(await l.kasse.offeneBuchungen()).toMatchObject([{ art: "abschluss", kasse: "Tresen" }]);
    await l.bank.createCashEntry(lea.id, { kind: "einlage", date: "2027-01-04", amount: 50_00 }, "2027-01-04");
    expect(await l.kasse.bucheOffene(lea.id, l.jetzt)).toEqual([]);
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
  });
});

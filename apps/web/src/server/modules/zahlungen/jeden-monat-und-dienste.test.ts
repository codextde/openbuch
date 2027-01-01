import { formatEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { actor, LIEFERANT_IBAN, vorabUmgebung } from "./test-vorab.ts";
import { zahlungUndBeleg } from "./test-zahlung-und-beleg.ts";

/** Runde 4: dieselbe Nummer jeden Monat, Zahlungsdienste und ein ganz normaler Tag. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("jeden Monat dieselbe Nummer, und Zahlungsdienste (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg, ueberweisen, vorab, zeile } = u;
  const { saldo, inDerListe, buchen, alsKategorie, antworte, einmalGezahlt } = zahlungUndBeleg(u);
  const automatik = async () => (await u.m.bank.automatischZuordnen()).gebucht;
  const hinweis = async (id: string) => (await inDerListe(id)).hint;

  const regel = (gegenpartei: string, kategorie: string | null, art = "kategorie") =>
    u.m.bank.speichereRegel(
      actor,
      u.m.bank.regelSchema.parse({
        ...{ name: gegenpartei, richtung: "ausgang", gegenpartei, art, kategorie, steuersatz: kategorie === null ? null : 0, automatisch: true },
      }),
    );
  /** Ein Beleg ohne Umsatzsteuer, am 1. September ausgestellt */
  const beleg = (supplierName: string, invoiceNumber: string, betrag: number, teil: object = {}) =>
    offenerBeleg(betrag, {
      ...{ supplierName, invoiceNumber, documentDate: "2026-09-01", dueDate: null, amounts: [{ taxRate: 0, net: betrag, tax: 0 }] },
      ...teil,
    });
  const ab = (name: string, zweck: string, betrag: number, tag = "2026-12-01", iban: string | null = null) =>
    abbuchung(null, { name, zweck, betrag, tag, iban });

  const MIETE = ["Immobilien Weber", "Miete MV-12", 89_000] as const;
  /** Ein gebuchter Beleg über die Miete, im September bezahlt */
  const miete = async (teil: object = {}) => {
    const id = await beleg(MIETE[0], "MV-12", MIETE[2], { category: "miete", ...teil });
    await u.m.documents.bookDocument(actor, id);
    const september = await ab(...MIETE, "2026-09-02");
    await u.m.bank.allocate(actor, { kind: "document", transactionId: september, documentId: id, amount: -MIETE[2] });
    return id;
  };

  it("die Regel bucht die Miete jeden Monat; gefragt wird nur, wenn sie in einem Monat zweimal abgeht", async () => {
    await regel("Immobilien Weber", "miete");
    const id = await miete();
    for (const tag of ["2026-10-02", "2026-11-02", "2026-12-01"]) {
      const umsatz = await ab(...MIETE, tag);
      expect(await hinweis(umsatz), tag).toBe("vorschlag");
      expect(await automatik(), tag).toBe(1);
    }
    expect(await saldo("4210")).toBe(4 * MIETE[2]);
    const zweite = await ab(...MIETE, "2026-12-04");
    expect(await automatik()).toBe(0);
    expect((await u.m.bank.transactionDetail(zweite))?.zahlungFuer).toMatchObject({ stand: "doppelt", bezahltAm: "2026-12-01", belege: [{ documentId: id }] });
    await u.m.bank.alsRueckforderung(actor, { transactionId: zweite });
    expect([await saldo("4210"), await saldo("1500")]).toEqual([4 * MIETE[2], MIETE[2]]);
    // Die Forderung ist keine Rate: Der Januar läuft wieder ohne Frage
    await ab(...MIETE, "2027-01-04");
    expect(await automatik()).toBe(1);
  });

  it("nach „Anders zuordnen“ fragt OpenBuch zu dieser Nummer nicht noch einmal", async () => {
    await regel("Immobilien Weber", "miete");
    const id = await miete();
    const zweite = await ab(...MIETE, "2026-09-09");
    expect(await hinweis(zweite)).toBe("doppelt");
    await antworte(zweite, [id], false);
    await u.m.bank.allocate(actor, { kind: "kategorie", transactionId: zweite, amount: -MIETE[2], kategorie: { kategorie: "miete", steuersatz: 0 } });
    await ab(...MIETE, "2026-09-16");
    expect(await automatik()).toBe(1);
  });

  it("in der Frist der Rechnung wird gefragt, außer ein Dauerbeleg steht dafür", async () => {
    await miete({ dueDate: "2026-09-30" });
    const oktober = await ab(...MIETE, "2026-10-02");
    expect(await hinweis(oktober)).toBe("doppelt");
    const vorlage = (name: string, nummer: string, netto: number) => u.sql`insert into recurring_documents
      (name, supplier_name, reference, amounts, recurrence, anchor_day, next_date, status) values ('Miete', ${name}, ${nummer},
        ${JSON.stringify([{ taxRate: 0, net: netto, tax: 0, category: "miete" }])}::text::jsonb, 'P1M', 1, '2027-02-01', 'beendet') returning id`;
    const aktiv = async ([v]: { id?: string }[]) => {
      await u.sql`update recurring_documents set status = 'aktiv', sha256 = 'x', filename = 'x.pdf', mime_type = 'application/pdf', size = 1 where id = ${v!.id!}`;
      const stand = await hinweis(oktober);
      await u.sql`update recurring_documents set status = 'beendet' where id = ${v!.id!}`;
      return stand;
    };
    expect(await aktiv(await vorlage("Immobilien Weber", "", MIETE[2]))).toBe("belegFehlt");
    expect(await aktiv(await vorlage("IMMOBILIEN WEBER", "mv 12", 1_000))).toBe("belegFehlt");
    expect(await aktiv(await vorlage("Immobilien Weber", "MV-13", 1_000))).toBe("doppelt");
    expect(await aktiv(await vorlage("Jemand anderes", "MV-12", MIETE[2]))).toBe("doppelt");
  });

  it("ebenso, wenn der Beleg selbst für mehrere Monate gilt; kurz nacheinander bleibt es eine Frage", async () => {
    await miete({ dueDate: "2026-09-30", serviceFrom: "2026-09-01", serviceTo: "2026-12-31" });
    expect(await hinweis(await ab(...MIETE, "2026-10-02"))).toBe("belegFehlt");
    expect(await hinweis(await ab(...MIETE, "2026-10-05"))).toBe("doppelt");
  });

  describe("PayPal bezahlt Canva", () => {
    const canva = () => beleg("Canva Pty Ltd", "CV-88", 1_190, { amounts: [{ taxRate: 1900, net: 1_000, tax: 190 }], documentDate: "2026-11-28" });
    const paypal = (zweck = "Ihr Einkauf bei Canva") => ab("PayPal Europe", zweck, 1_190, "2026-12-01", "DE75512108001245126199");

    it("keine Regel bucht es, der Beleg und die Überweisung fragen, und am Ende stehen 10,00", async () => {
      await regel("PayPal", "software");
      const id = await canva();
      const umsatz = await paypal();
      expect(await automatik()).toBe(0);
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "fragt", zahlungFuer: [{ documentId: id }] });
      await vorab(id, { empfaenger: "Canva", betrag: 1_190, zweck: "CV-88", iban: LIEFERANT_IBAN });
      expect((await zeile(id))!.rueckfragen).toEqual([`Am 01.12.2026 sind schon ${formatEuro(1_190)} an PayPal Europe mit einer anderen IBAN abgegangen`]);
      await expect(ueberweisen(id)).rejects.toThrow("an PayPal Europe");
      await antworte(umsatz, [id], true);
      await buchen(id);
      expect(await u.m.bank.openAmount(id)).toBe(0);
      const [kosten] = await u.sql`select coalesce(sum(debit - credit), 0)::int as summe from journal_lines where account like '4%'`;
      expect(kosten!.summe).toBe(1_000);
    });

    it("liegt das eigene PayPal-Konto in OpenBuch, bezahlt den Beleg die Buchung dort", async () => {
      const id = await canva();
      const aufladung = await paypal("Ihr Einkauf bei Canva CV-88");
      expect(await hinweis(aufladung)).toBe("fragt");
      const konto = await u.m.bank.createProviderAccount(actor, { name: "PayPal", provider: "paypal" });
      expect(await hinweis(aufladung)).not.toBe("fragt");
      const [dort] = await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash)
        select ${konto.id}, import_id, '2026-12-01', -1190, 'Canva', 'Zahlung', 'pp' from bank_transactions where id = ${aufladung} returning id`;
      expect(await inDerListe(dort!.id)).toMatchObject({ hint: "fragt", zahlungFuer: [{ documentId: id }] });
    });
  });

  it("ein ganz normaler Tag: 30 Abbuchungen, 11 Regeln, 10 ungebuchte Belege, und gefragt wird nur zu den vier, die einen davon bezahlen", async () => {
    const regeln = [
      ...[
        ["Immobilien Weber", "miete"],
        ["Stadtwerke Nord", "stromGasWasser"],
        ["Allgemeine Versicherung", "versicherung"],
        ["PayPal", "software"],
      ],
      ...[
        ["Tankstelle", "kfzBetrieb"],
        ["Mobilfunk Süd", "telefon"],
        ["Glasfaser West", "internet"],
        ["Postfiliale", "porto"],
      ],
      ...[
        ["Autoleasing Kern", "kfzLeasing"],
        ["Buchversand Ost", "buero"],
      ],
    ] as const;
    for (const [name, kategorie] of regeln) await regel(name!, kategorie!);
    await regel("Hausbank", null, "gebuehren");

    // Ein Beleg für viele Monate: Miete, Stromabschlag und Versicherung, seit September bezahlt
    const laufende = [MIETE, ["Stadtwerke Nord", "Abschlag Vertrag 5500123", 8_400], ["Allgemeine Versicherung", "Beitrag Police VS-99887", 4_150]] as const;
    for (const [i, [name, zweck, betrag]] of laufende.entries()) {
      const id = await beleg(name, ["MV-12", "5500123", "VS-99887"][i]!, betrag, { category: ["miete", "stromGasWasser", "versicherung"][i] });
      await u.m.documents.bookDocument(actor, id);
      const erste = await ab(name, zweck, betrag, "2026-09-02");
      await u.m.bank.allocate(actor, { kind: "document", transactionId: erste, documentId: id, amount: -betrag });
    }
    for (const tag of ["2026-10-02", "2026-11-02"]) {
      for (const [name, zweck, betrag] of laufende) await ab(name, zweck, betrag, tag);
      expect(await automatik(), tag).toBe(3);
    }

    const november = { documentDate: "2026-11-25", dueDate: "2026-12-09" };
    const buero = await beleg("Büro GmbH", "R-77", 11_900, november);
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: buero, abbuchung: false, iban: LIEFERANT_IBAN });
    const druck = await beleg("Druckerei Lohse", "D-2026-5", 23_800, november);
    const canva = await beleg("Canva Pty Ltd", "CV-88", 1_190, november);
    const hosting = await beleg("Hosting Nordlicht AG", "HN-31007", 2_975, november);
    for (const [name, nummer, betrag] of [
      ...([
        ["Stadtwerke Nord", "JA-2026-118", 31_200],
        ["Tankstelle Ring", "T-5521", 6_120],
        ["Kanzlei Brandt", "KB-77", 35_700],
      ] as const),
      ...([
        ["Hotel Seeblick", "1184", 12_900],
        ["Messe Regensburg", "M-4410", 59_500],
        ["Mobilfunk Süd", "MS-90021", 4_999],
      ] as const),
    ])
      await beleg(name, nummer, betrag, november);

    const mitBeleg = {
      [await ab("Büro GmbH", "R-77", 11_900, "2026-12-01", LIEFERANT_IBAN)]: ["wartet", buero],
      [await ab("Druckerei Lohse", "Rechnung D-2026-5", 23_800, "2026-12-01", "DE75512108001245126199")]: ["fragt", druck],
      [await ab("PayPal Europe", "1034567890 Ihr Einkauf bei Canva", 1_190)]: ["fragt", canva],
      [await ab("HOSTING NORDLICHT", "Ihr Paket", 2_975)]: ["fragt", hosting],
    };
    const nachRegel = [
      ...laufende.map(([name, zweck, betrag]) => [name, zweck, betrag] as const),
      ...([
        ["Tankstelle Ring", "Karte 1", 7_110],
        ["Tankstelle Ring", "Karte 2", 5_480],
        ["Tankstelle Ost", "Karte 1", 8_002],
      ] as const),
      ...([
        ["PayPal Europe", "1034567891 Ihr Einkauf bei Kaffee Kontor", 2_340],
        ["Hausbank", "Kontoführung 11/2026", 990],
      ] as const),
      ...([
        ["Mobilfunk Süd", "Kundennummer 90021", 3_995],
        ["Glasfaser West", "Vertrag 77120", 4_495],
        ["Postfiliale 12", "Briefmarken", 1_700],
      ] as const),
      ...([
        ["Autoleasing Kern", "Rate LV-3345", 28_900],
        ["Buchversand Ost", "302-1234567-7654321", 4_200],
      ] as const),
    ];
    const vonHand = [
      ...([
        ["Anna Muster", "Gehalt November", 210_000],
        ["Ben Beispiel", "Gehalt November", 185_000],
        ["Cem Probe", "Aushilfe November", 52_000],
      ] as const),
      ...([
        ["Finanzamt Regensburg", "USt 10/2026 198/113/10010", 142_000],
        ["Finanzamt Regensburg", "Lohnsteuer 11/2026", 61_000],
      ] as const),
      ...([
        ["Krankenkasse Eins", "Beitrag 11/2026", 84_000],
        ["Krankenkasse Zwei", "Beitrag 11/2026", 77_000],
      ] as const),
      ...([
        ["Förderbank", "Darlehen 4711 Rate 12", 50_000],
        ["Max Müller", "Privat", 100_000],
        ["Reifen Krause", "Winterreifen", 11_900],
      ] as const),
      ...([
        ["Kanzlei Brandt", "Vorschuss", 20_000],
        ["Bäckerei Holm", "Frühstück Team", 2_880],
        ["Parkhaus Mitte", "Dauerparker 12", 9_000],
      ] as const),
    ];
    const ohneBeleg: string[] = [];
    for (const [name, zweck, betrag] of [...nachRegel, ...vonHand]) ohneBeleg.push(await ab(name, zweck, betrag));
    expect(Object.keys(mitBeleg).length + ohneBeleg.length).toBe(30);

    const liste = await u.m.bank.umsatzauswahl(await u.m.bank.listAccounts(), "offen", "", { feld: "datum", richtung: "ab" });
    expect(liste).toHaveLength(30);
    const gefragt = liste.flatMap((z) => ("zahlungFuer" in z ? [[z.id, [z.hint, z.zahlungFuer[0]!.documentId]]] : []));
    expect(Object.fromEntries(gefragt)).toEqual(mitBeleg);
    expect(await automatik()).toBe(nachRegel.length);
    expect([await saldo("4210"), await saldo("1500")]).toEqual([4 * MIETE[2], 0]);
  });

  it("eine Rechnung, die zweimal abgeht, bleibt eine Frage, auch wenn eine Regel sie träfe", async () => {
    await regel("Büro GmbH", "buero");
    const id = await offenerBeleg(11_900, { documentDate: "2026-11-25", dueDate: "2026-12-09" });
    await buchen(id);
    const erste = await ab("Büro GmbH", "R-77", 11_900, "2026-11-27");
    await u.m.bank.allocate(actor, { kind: "document", transactionId: erste, documentId: id, amount: -11_900 });
    const zweite = await ab("Büro GmbH", "Lastschrift R-77", 11_900, "2026-12-23");
    expect(await hinweis(zweite)).toBe("doppelt");
    expect(await automatik()).toBe(0);
    await expect(alsKategorie(zweite)).rejects.toThrow("ist schon am 27.11.2026 bezahlt");
    await einmalGezahlt(id);
  });
});

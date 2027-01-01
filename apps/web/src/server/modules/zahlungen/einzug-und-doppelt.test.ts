import { datumText, formatEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { actor, ANDERE_IBAN, vorabUmgebung } from "./test-vorab.ts";
import { zahlungUndBeleg } from "./test-zahlung-und-beleg.ts";

/** Runde 3: Der Lieferant zieht von einer anderen IBAN ein, und dieselbe Rechnung geht zweimal ab. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Einzug ohne gleiche IBAN und doppelt bezahlt (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg, ueberweisen, vorab, zeile } = u;
  const { regel, saldo, inDerListe, beleg, buchen, alsKategorie, antworte, gebuchteZahlungen, dateien, heute, einmalGezahlt } = zahlungUndBeleg(u);
  const KENNUNG = "DE98ZZZ09999999999";
  const automatik = async () => (await u.m.bank.automatischZuordnen()).gebucht;

  it("andere IBAN, gleiche Nummer: keine Regel bucht, die Überweisung fragt, und am Ende stehen 100,00", async () => {
    await regel();
    const id = await beleg();
    const umsatz = await abbuchung(null, { iban: ANDERE_IBAN, zweck: "Rechnung R-77" });
    expect(await automatik()).toBe(0);
    expect(await inDerListe(umsatz)).toMatchObject({ hint: "fragt", bestaetigung: null, zahlungFuer: [{ documentId: id }] });
    await expect(alsKategorie(umsatz)).rejects.toThrow("Gehört diese Abbuchung zu Beleg R-77 von Büro GmbH?");
    await vorab(id);
    expect((await zeile(id))!.rueckfragen).toEqual([`Am ${heute} sind schon ${formatEuro(11_900)} an Büro GmbH mit einer anderen IBAN abgegangen`]);
    await expect(ueberweisen(id)).rejects.toThrow("mit einer anderen IBAN abgegangen");
    expect(await dateien()).toBe(0);
    await antworte(umsatz, [id], true);
    await buchen(id);
    await einmalGezahlt(id);
  });

  it("am Beleg steht keine IBAN, Name und Betrag passen: gefragt wird, und schon als Kategorie gebucht zieht sie um", async () => {
    const umsatz = await abbuchung(null, { zweck: "Danke" });
    await alsKategorie(umsatz);
    // Name und Betrag allein reichen nur um die Fälligkeit herum
    const alt = await offenerBeleg();
    expect(await gebuchteZahlungen(alt)).toEqual([]);
    await u.m.documents.deleteDocument(actor, alt);
    const id = await offenerBeleg(11_900, { documentDate: today(), dueDate: null });
    expect(await gebuchteZahlungen(id)).toMatchObject([{ transactionId: umsatz, art: "wahrscheinlich" }]);
    await u.m.bank.haengeZahlungUm(actor, { documentId: id, transactionId: umsatz });
    await buchen(id);
    await einmalGezahlt(id);
  });

  it("ein gebuchter Beleg fragt vor dem Überweisen auch nach dem Einzug von einer anderen IBAN", async () => {
    const id = await beleg();
    await u.m.documents.bookDocument(actor, id);
    await abbuchung(null, { iban: ANDERE_IBAN, zweck: "Rechnung R-77" });
    await expect(ueberweisen(id)).rejects.toThrow("mit einer anderen IBAN abgegangen");
    expect(await dateien()).toBe(0);
  });

  it("zog der Lieferant schon einmal ein, erkennt OpenBuch ihn an der Gläubiger-ID, und nichts ist zu fragen", async () => {
    await regel();
    const august = await beleg({ invoiceNumber: "R-70", documentDate: "2026-08-10" });
    await buchen(august);
    const erster = await abbuchung(null, { zweck: "R-70", glaeubiger: KENNUNG });
    await u.m.bank.allocate(actor, { kind: "document", transactionId: erster, documentId: august, amount: -11_900 });
    const id = await beleg();
    const umsatz = await abbuchung(null, { iban: ANDERE_IBAN, zweck: "Danke", glaeubiger: KENNUNG });
    expect(await inDerListe(umsatz)).toMatchObject({ hint: "wartet", zahlungFuer: [{ documentId: id }] });
    await buchen(id);
    expect(await automatik()).toBe(0);
    expect(await u.m.bank.openAmount(id)).toBe(0);
    expect(await saldo("4930")).toBe(20_000);
  });

  it("zieht ein Zahlungsdienst für mehrere Lieferanten ein, sagt seine Gläubiger-ID nichts", async () => {
    for (const [name, nummer] of [
      ["Büro GmbH", "R-70"],
      ["Druckerei Lohse", "D-1"],
    ] as const) {
      const id = await beleg({ supplierName: name, invoiceNumber: nummer, documentDate: "2026-08-10" });
      await buchen(id);
      const tx = await abbuchung(null, { zweck: nummer, name: "Zahldienst", glaeubiger: KENNUNG });
      await u.m.bank.allocate(actor, { kind: "document", transactionId: tx, documentId: id, amount: -11_900 });
    }
    await beleg();
    expect((await inDerListe(await abbuchung(null, { iban: ANDERE_IBAN, name: "Zahldienst", zweck: "Danke", glaeubiger: KENNUNG }))).hint).toBe("belegFehlt");
  });

  it("beim Import merkt sich OpenBuch die Gläubiger-ID aus dem Feld der Bank oder dem Zweck", async () => {
    const tag = datumText(today()).replace(/\.20(\d\d)$/, ".$1");
    const zeile = (name: string, zweck: string, betrag: string, kennung = "") =>
      [tag, tag, "Gebucht", "Mustermann IT", name, zweck, "Lastschrift", "", betrag, kennung, "", ""].map((c) => `"${c}"`).join(";");
    const spalten =
      "Buchungsdatum;Wertstellung;Status;Zahlungspflichtige*r;Zahlungsempfänger*in;Verwendungszweck;Umsatztyp;IBAN;Betrag (€);Gläubiger-ID;Mandatsreferenz;Kundenreferenz";
    const csv = [
      '"Girokonto";"DE89 3704 0044 0532 0130 00"',
      '""',
      spalten.replace(/[^;]+/g, '"$&"'),
      zeile("Büro GmbH", "Rechnung R-77", "-119,00", "DE98XYZ08888888888"),
      zeile("Netz AG", "CRED+DE98ABC09999999999 Strom", "-50,00"),
      zeile("Kundin", "CRED+DE98ABC09999999999 Eingang", "10,00"),
    ].join("\n");
    await u.m.bank.importStatement(actor, { bytes: new TextEncoder().encode(`\uFEFF${csv}\n`), filename: "auszug.csv" }, null);
    expect(
      await u.sql`select t.counterparty_name as name, g.glaeubiger_id as id from openbuch_umsatz_glaeubiger g join bank_transactions t on t.id = g.transaction_id order by 1`,
    ).toEqual([
      { name: "Büro GmbH", id: "DE98ZZZ08888888888" },
      { name: "Netz AG", id: KENNUNG },
    ]);
  });

  describe("dieselbe Rechnung geht zweimal ab", () => {
    const zweimal = async () => {
      await regel();
      const id = await beleg();
      const erste = await abbuchung(null);
      const zweite = await abbuchung(null, { tag: today() });
      const hinweise = [(await inDerListe(erste)).hint, (await inDerListe(zweite)).hint];
      expect(hinweise.toSorted()).toEqual(["doppelt", "wartet"]);
      await buchen(id);
      expect(await automatik()).toBe(0);
      const uebrig = (await inDerListe(erste)).open === 0 ? zweite : erste;
      return { id, uebrig };
    };

    it("keine Regel bucht die zweite; als Forderung an den Lieferanten bleibt sie offen, der Gewinn stimmt", async () => {
      const { id, uebrig } = await zweimal();
      await einmalGezahlt(id);
      expect(await inDerListe(uebrig)).toMatchObject({ hint: "doppelt", bestaetigung: null, zahlungFuer: [{ documentId: id }] });
      expect((await u.m.bank.transactionDetail(uebrig))?.zahlungFuer).toMatchObject({ stand: "doppelt", bezahltAm: today() });
      await expect(alsKategorie(uebrig)).rejects.toThrow(`Beleg R-77 von Büro GmbH ist schon am ${heute} bezahlt`);
      const klicks = await Promise.all([1, 2, 3].map(() => u.m.bank.alsRueckforderung(actor, { transactionId: uebrig })));
      expect(new Set(klicks.map((k) => k.postenId)).size).toBe(1);
      expect(await saldo("1500")).toBe(11_900);
      expect(await u.sql`select art, bezeichnung, partner, betrag::int as betrag from openbuch_posten`).toEqual([
        { art: "rueckforderung", bezeichnung: "Doppelt bezahlt: Beleg R-77", partner: "Büro GmbH", betrag: 11_900 },
      ]);
      expect((await inDerListe(uebrig)).open).toBe(0);
      await einmalGezahlt(id);
      // Das Geld kommt zurück
      const zurueck = await abbuchung(null, { betrag: -11_900, zweck: "Erstattung R-77" });
      await u.m.bank.allocate(actor, { kind: "posten", transactionId: zurueck, amount: 11_900, posten: { postenId: klicks[0]!.postenId, teil: "kapital" } });
      expect(await saldo("1500")).toBe(0);
    });

    it("„Anders zuordnen“ gibt sie frei, und die Regel lässt sie danach dem Menschen", async () => {
      const { id, uebrig } = await zweimal();
      await antworte(uebrig, [id], false);
      expect((await inDerListe(uebrig)).hint).toBe("vorschlag");
      expect(await automatik()).toBe(0);
      await alsKategorie(uebrig);
      expect(await saldo("4930")).toBe(21_900);
    });

    it("mit OpenBuch überwiesen, und der Lieferant zieht danach noch ein", async () => {
      await regel();
      const id = await beleg();
      await vorab(id);
      await ueberweisen(id);
      await abbuchung(id);
      await buchen(id);
      const einzug = await abbuchung(null, { iban: ANDERE_IBAN, zweck: "Einzug Rechnung R-77" });
      expect(await automatik()).toBe(0);
      expect((await inDerListe(einzug)).hint).toBe("doppelt");
      await einmalGezahlt(id);
    });

    it("bar bezahlt zählt ebenso, die nächste Rechnung mit derselben Vertragsnummer nicht", async () => {
      const privat = await offenerBeleg(11_900, { payment: "privat", paidAt: "2026-09-12" });
      await u.m.documents.bookDocument(actor, privat);
      const umsatz = await abbuchung(null, { tag: "2026-09-25" });
      expect((await u.m.bank.transactionDetail(umsatz))?.zahlungFuer).toMatchObject({ stand: "doppelt", bezahltAm: "2026-09-12" });
      const oktober = await beleg({ documentDate: "2026-10-10", dueDate: "2026-10-24" });
      expect((await u.m.bank.transactionDetail(umsatz))?.zahlungFuer).toMatchObject({ stand: "wartet", belege: [{ documentId: oktober }] });
    });
  });

  it("sieben Klicks auf einmal: einer hängt um, die anderen bekommen eine verständliche Meldung", async () => {
    const umsatz = await abbuchung(null);
    await alsKategorie(umsatz);
    const id = await beleg();
    await u.m.documents.bookDocument(actor, id);
    const paar = { documentId: id, transactionId: umsatz };
    const ergebnis = await Promise.allSettled([
      ...Array.from({ length: 7 }, () => u.m.bank.haengeZahlungUm(actor, paar)),
      ...Array.from({ length: 3 }, () => u.m.bank.zahlungGehoertNichtDazu("andere", paar)),
    ]);
    for (const e of ergebnis) if (e.status === "rejected") expect(e.reason.message).toMatch(/Lade die Seite neu/);
    const [stand] = await u.sql`select count(*) filter (where document_id is not null)::int as beleg, coalesce(sum(amount), 0)::int as summe from allocations`;
    // Kam „Gehört nicht dazu“ zuerst, bleibt die Kategorie, sonst ist sie umgehängt, nie beides
    expect(stand).toMatchObject({ summe: -11_900 });
    expect([0, 1]).toContain(stand!.beleg);
    expect(await saldo("1200")).toBe(-11_900);
  });
});

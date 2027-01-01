import { formatEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { today } from "../../today.ts";
import { actor, ANDERE_IBAN, LIEFERANT_IBAN, now, vorabUmgebung } from "./test-vorab.ts";

/** Dieselbe Rechnung zweimal hochgeladen: vor der zweiten Überweisung steht immer eine Rückfrage. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Dieselbe Rechnung als zwei Belege (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { foto, offenerBeleg, ueberweisen, vorab, zeile } = u;

  const ueberweisungen = () => u.sql`select amount from sepa_transfer_items order by amount`;
  const fragen = async (id: string) => (await zeile(id))!.rueckfragen;
  /** „Das sind zwei verschiedene Rechnungen“ */
  const verschieden = (id: string, mit: string) => u.m.zahlungen.alsVerschiedenMerken(actor, { key: `beleg:${id}`, mit: [`beleg:${mit}`] }, now);
  /** Gebucht, mit der IBAN am Beleg: steht von selbst in der Liste */
  const gebucht = async (teil: object = {}, iban = LIEFERANT_IBAN) => {
    const id = await offenerBeleg(11_900, teil);
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: false, iban });
    await u.m.documents.bookDocument(actor, id);
    return id;
  };
  const erste = (nummer: string) =>
    `Sieht aus wie der Beleg ${nummer}, zu dem schon eine Überweisung hinausging: ${formatEuro(11_900)} am ${today().split("-").reverse().join(".")} an Büro GmbH`;

  it("zwei Fotos ohne Auslesung: Nach der ersten Datei fragt die zweite nach und nennt die erste Zahlung", async () => {
    const eins = await foto();
    const zwei = await foto();
    await vorab(eins, { zweck: "Bürobedarf" });
    await vorab(zwei, { zweck: "Bürobedarf" });
    expect(await fragen(eins)).toEqual(["Sieht aus wie der Beleg ohne Nummer von Büro GmbH, der auch in dieser Liste steht"]);
    await ueberweisen(eins, { trotzdem: true });
    // Runde 3, 1: Bestätigt ist nur, dass diese hinausgeht. Die andere kann derselbe Beleg sein und nennt jetzt die Zahlung
    expect(await fragen(zwei)).toEqual([erste("ohne Nummer von Büro GmbH")]);
    await expect(ueberweisen(zwei)).rejects.toThrow("eine Überweisung hinausging");
    expect(await ueberweisungen()).toHaveLength(1);
    await verschieden(zwei, eins);
    await verschieden(zwei, eins);
    expect(await fragen(zwei)).toEqual([]);
    await ueberweisen(zwei);
    expect(await ueberweisungen()).toHaveLength(2);
    const drei = await foto();
    await vorab(drei, { zweck: "Bürobedarf" });
    expect(await fragen(drei)).toEqual([erste("ohne Nummer von Büro GmbH")]);
    await expect(ueberweisen(drei)).rejects.toThrow("eine Überweisung hinausging");
    expect(await ueberweisungen()).toHaveLength(2);
  });

  it("dieselbe Nummer in anderer Schreibweise, 72,00 am selben Tag: eine Rückfrage, dann eine Zahlung", async () => {
    const gleich = { documentDate: "2026-09-10", supplierName: "Kaffeerösterei Lohse" };
    const eins = await offenerBeleg(7_200, { ...gleich, invoiceNumber: "RE-2026-0077" });
    const zwei = await offenerBeleg(7_200, { ...gleich, invoiceNumber: "2026-0077" });
    await vorab(eins, { betrag: 7_200, zweck: "RE-2026-0077" });
    await vorab(zwei, { betrag: 7_200, zweck: "2026-0077" });
    await expect(ueberweisen([eins, zwei])).rejects.toThrow("Sieht aus wie der Beleg 2026-0077, der auch in dieser Liste steht");
    await ueberweisen(eins, { trotzdem: true });
    expect(await ueberweisungen()).toEqual([{ amount: 7_200 }]);
  });

  it("ein Foto „Rechnung 2026-0078“ neben der gebuchten und bezahlten RE-2026-0078", async () => {
    const id = await gebucht({ invoiceNumber: "RE-2026-0078" });
    const umsatz = await u.abbuchung(null, { zweck: "RE-2026-0078" });
    await u.m.bank.allocate(actor, { kind: "document", transactionId: umsatz, documentId: id, amount: -11_900 });
    const nochmal = await offenerBeleg(11_900, { invoiceNumber: "Rechnung 2026-0078" });
    await vorab(nochmal, { zweck: "Rechnung 2026-0078" });
    expect(await fragen(nochmal)).toEqual([expect.stringContaining("Sieht aus wie der Beleg RE-2026-0078, zu dem schon eine Zahlung da ist: 119,00")]);
    await expect(ueberweisen(nochmal)).rejects.toThrow("schon eine Zahlung da ist");
  });

  it("zwei echte Rechnungen eines Tages, A-1 und A-2, fragen nicht", async () => {
    const eins = await offenerBeleg(7_200, { invoiceNumber: "A-1" });
    const zwei = await offenerBeleg(7_200, { invoiceNumber: "A-2" });
    await vorab(eins, { betrag: 7_200, zweck: "A-1" });
    await vorab(zwei, { betrag: 7_200, zweck: "A-2" });
    await ueberweisen([eins, zwei]);
    expect(await ueberweisungen()).toEqual([{ amount: 7_200 }, { amount: 7_200 }]);
  });

  it("eine Vertragsnummer ist keine Rechnungsnummer: nicht aus der Vorlage und nicht nach mehreren Monaten", async () => {
    const angaben = (monat: string, invoiceNumber = "V-4711") => ({ invoiceNumber, documentDate: `2026-${monat}-01`, supplierName: "Haus Verwaltung" });
    const miete = (monat: string) => gebucht(angaben(monat));
    const juni = await miete("06");
    await ueberweisen(juni);
    // Der zweite Monat kann noch dieselbe Rechnung sein
    const juli = await miete("07");
    expect(await fragen(juli)).toEqual([expect.stringContaining("Sieht aus wie der Beleg V-4711")]);
    await ueberweisen(juli, { trotzdem: true });
    expect(await fragen(await miete("08"))).toEqual([]);
    const [vorlage] =
      await u.sql`insert into recurring_documents (name, status, supplier_name, reference, amounts, recurrence, anchor_day, start_date, next_date)
      values ('Miete', 'beendet', 'Haus Verwaltung', 'W-9', '[]', 'P1M', 1, '2026-07-01', '2026-09-01') returning id`;
    const ausVorlage = async (monat: string) => {
      const id = await offenerBeleg(8_330, angaben(monat, "W-9"));
      await u.sql`update documents set recurring_document_id = ${vorlage!.id}, recurring_period = document_date where id = ${id}`;
      await vorab(id, { betrag: 8_330, zweck: "Miete", empfaenger: "Haus Verwaltung" });
      return id;
    };
    await ueberweisen(await ausVorlage("07"));
    expect(await fragen(await ausVorlage("08"))).toEqual([]);
  });

  it("zweimal R-77 vorbereitet geht auch nicht in einer Sammeldatei ohne Rückfrage hinaus", async () => {
    const eins = await offenerBeleg();
    const zwei = await offenerBeleg();
    await vorab(eins);
    await vorab(zwei);
    await expect(ueberweisen([eins, zwei])).rejects.toThrow("Sieht aus wie der Beleg R-77, der auch in dieser Liste steht");
    expect(await ueberweisungen()).toEqual([]);
    await ueberweisen([eins, zwei], { trotzdem: true });
    expect(await ueberweisungen()).toHaveLength(2);
  });

  it("gilt ebenso für gebuchte Belege und für einen gebuchten neben einem ungebuchten", async () => {
    const eins = await gebucht();
    const zwei = await gebucht();
    await expect(ueberweisen([eins, zwei])).rejects.toThrow("der auch in dieser Liste steht");
    await ueberweisen(eins, { trotzdem: true });
    const drei = await offenerBeleg();
    await vorab(drei);
    const daneben = "Sieht aus wie der Beleg R-77, der auch in dieser Liste steht";
    expect((await fragen(zwei)).toSorted()).toEqual([daneben, erste("R-77")].toSorted());
    await expect(verschieden(zwei, await foto())).rejects.toThrow("Lade die Seite neu");
    await verschieden(zwei, eins);
    expect(await fragen(zwei)).toEqual([daneben]);
    expect((await fragen(drei)).toSorted()).toEqual([daneben, erste("R-77")].toSorted());
    await expect(ueberweisen(drei)).rejects.toThrow("Sieht aus wie der Beleg R-77");
  });

  it("im selben Klick bestätigt gelten zwei als verschieden, bis die Bank eine nicht ausführt", async () => {
    const eins = await gebucht();
    const zwei = await offenerBeleg();
    await vorab(zwei);
    await ueberweisen([eins, zwei], { trotzdem: true });
    expect(await u.sql`select count(*)::int as n from openbuch_zahlung_verschieden`).toEqual([{ n: 1 }]);
    const [posten] = await u.sql<{ id: string }[]>`select end_to_end_id as id from sepa_transfer_items where document_id = ${zwei}`;
    await u.m.zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.id, vermerk: "nicht_ausgefuehrt" });
    await vorab(zwei);
    expect(await fragen(zwei)).toEqual([erste("R-77")]);
    await expect(ueberweisen(zwei)).rejects.toThrow("eine Überweisung hinausging");
  });

  it("erkennt die gelesene Rechnung neben einem Foto ohne Nummer an IBAN und Betrag", async () => {
    const gelesen = await offenerBeleg();
    await vorab(gelesen);
    await ueberweisen(gelesen);
    const nurFoto = await foto();
    await vorab(nurFoto, { empfaenger: "Buero", zweck: "Rechnung 77" });
    expect(await fragen(nurFoto)).toEqual([erste("R-77")]);
  });

  it("fragt nicht bei anderer Nummer, anderer IBAN oder anderem Betrag", async () => {
    const eins = await offenerBeleg();
    await vorab(eins);
    await ueberweisen(eins);
    const naechste = await offenerBeleg(11_900, { invoiceNumber: "R-78", documentDate: "2026-09-12" });
    await vorab(naechste, { zweck: "R-78" });
    expect(await fragen(naechste)).toEqual([]);
    const andereIban = await foto();
    await vorab(andereIban, { empfaenger: "Druckerei Lohse", iban: ANDERE_IBAN, zweck: "Flyer" });
    expect(await fragen(andereIban)).toEqual([]);
    const andererBetrag = await foto();
    await vorab(andererBetrag, { betrag: 11_800, zweck: "Kleinteile" });
    expect(await fragen(andererBetrag)).toEqual([]);
  });

  it("dieselbe Datei noch einmal hochgeladen bleibt ein Beleg, dessen Zahlung schon unterwegs ist", async () => {
    const datei = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 77]), filename: "r77.jpg" };
    const { id } = await u.m.documents.uploadDocument(actor, datei);
    await vorab(id);
    await ueberweisen(id);
    expect(await u.m.documents.uploadDocument(actor, { ...datei, filename: "noch-einmal.jpg" })).toEqual({ id, duplicate: true });
    expect(await u.m.zahlungen.vorabStand("inhaber", id)).toBeNull();
    // Trotzdem noch einmal vorbereitet, etwa aus einem alten Fenster
    await vorab(id);
    await expect(ueberweisen(id)).rejects.toThrow("schon unterwegs");
    expect(await ueberweisungen()).toEqual([{ amount: 11_900 }]);
  });

  it("ein Foto ohne Nummer fragt auch nach einer Überweisung ohne Beleg und nach einem, den der Lieferant abbucht", async () => {
    const felder = { id: null, empfaenger: "Büro GmbH", iban: LIEFERANT_IBAN, betrag: 11_900, zweck: "Büromöbel", faellig: null };
    await u.m.zahlungen.freieUeberweisungSpeichern(actor, u.m.zahlungen.freieUeberweisungSchema.parse(felder));
    const [frei] = await u.m.zahlungen.vorbereiteteZahlungen(now);
    const items = [{ key: frei!.key, iban: frei!.iban!, betrag: frei!.betrag }];
    const auswahl = u.m.zahlungen.auswahlSchema.parse({ bankAccountId: u.kontoId, executionDate: today(), items });
    await u.m.zahlungen.ueberweisungsdateiErzeugen(actor, auswahl);
    const id = await foto();
    await vorab(id, { zweck: "Stuhl" });
    const [frage] = (await u.m.zahlungen.vorbereiteteZahlungen()).find((z) => z.key === `beleg:${id}`)!.rueckfragen;
    expect(frage).toContain("gab es schon eine Überweisung über denselben Betrag an diese IBAN");

    const abgebucht = await offenerBeleg(8_330, { invoiceNumber: "A-1" });
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: abgebucht, abbuchung: true });
    const doppelt = await offenerBeleg(8_330, { invoiceNumber: "A-1" });
    await vorab(doppelt, { betrag: 8_330, zweck: "A-1" });
    expect(await fragen(doppelt)).toEqual(["Sieht aus wie der Beleg A-1, den der Lieferant abbucht"]);
  });
});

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
    expect(await fragen(zwei)).toEqual([erste("ohne Nummer von Büro GmbH")]);
    await expect(ueberweisen(zwei)).rejects.toThrow("eine Überweisung hinausging");
    expect(await ueberweisungen()).toEqual([{ amount: 11_900 }]);
    await ueberweisen(zwei, { trotzdem: true });
    expect(await ueberweisungen()).toHaveLength(2);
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
    expect(await fragen(zwei)).toEqual([erste("R-77")]);
    expect(await fragen(drei)).toEqual([erste("R-77")]);
    await expect(ueberweisen(drei)).rejects.toThrow("eine Überweisung hinausging");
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

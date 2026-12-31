import { formatEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { actor, ANDERE_IBAN, LIEFERANT_IBAN, vorabUmgebung } from "./test-vorab.ts";

/** Zwischen Vorbereiten und Überweisen ändert sich etwas: Es steht da und wird gefragt. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Vorbereitete Überweisung und geänderter Beleg (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { foto, offenerBeleg, ueberweisen, vorab, werte, zeile } = u;

  const lieferant = async (name: string, iban: string) => {
    const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null };
    return (await u.m.contacts.createContact(actor, { ...leer, name, iban, isCustomer: false, isSupplier: true })).id;
  };
  const posten = () => u.sql`select empfaenger, iban, betrag::int as betrag from openbuch_ueberweisung_posten`;

  it("ein anderer Lieferant am Beleg lenkt die Zahlung nicht ohne Rückfrage um", async () => {
    const buero = await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const andere = await lieferant("Andere GmbH", ANDERE_IBAN);
    const id = await offenerBeleg(11_900, { supplierContactId: buero });
    await vorab(id);
    expect((await zeile(id))!.rueckfragen).toEqual([]);
    await u.m.documents.updateDocument(actor, id, werte(11_900, { supplierContactId: andere, supplierName: "Andere GmbH" }));
    const frage = "Vorbereitet für Büro GmbH, DE02 1203 0000 0000 2020 51, jetzt ginge das Geld an Andere GmbH, DE75 5121 0800 1245 1261 99";
    expect(await zeile(id)).toMatchObject({ empfaenger: "Andere GmbH", iban: ANDERE_IBAN, rueckfragen: [frage] });
    await expect(ueberweisen(id)).rejects.toThrow(frage);
    expect(await posten()).toEqual([]);
    // Neu vorbereitet gilt, was die Person jetzt sieht
    expect(await u.m.zahlungen.vorabFormular(id)).toMatchObject({ empfaenger: "Andere GmbH", iban: ANDERE_IBAN });
    await vorab(id, { empfaenger: "Andere GmbH", iban: ANDERE_IBAN });
    expect((await zeile(id))!.rueckfragen).toEqual([]);
  });

  it("ein anderer Name am Beleg bei gleicher IBAN wird gefragt", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await u.m.documents.updateDocument(actor, id, werte(11_900, { supplierName: "Andere GmbH" }));
    expect((await zeile(id))!.rueckfragen).toEqual(["Beim Vorbereiten stand am Beleg Büro GmbH, jetzt Andere GmbH"]);
  });

  it("überweist an den eingegebenen Empfänger, auch nach dem Buchen", async () => {
    const id = await offenerBeleg();
    await vorab(id, { empfaenger: "Factoring Bank AG", iban: ANDERE_IBAN });
    expect(await zeile(id)).toMatchObject({ empfaenger: "Factoring Bank AG", iban: ANDERE_IBAN, titel: "Büro GmbH", rueckfragen: [] });
    await u.m.documents.bookDocument(actor, id);
    expect(await zeile(id)).toMatchObject({ empfaenger: "Factoring Bank AG", rueckfragen: [] });
    await ueberweisen(id);
    expect(await posten()).toEqual([{ empfaenger: "Factoring Bank AG", iban: ANDERE_IBAN, betrag: 11_900 }]);
  });

  it("steht erst danach ein Betrag am Beleg, schrumpft die Zahlung nicht still", async () => {
    const id = await foto();
    await vorab(id, { betrag: 5_000 });
    expect(await zeile(id)).toMatchObject({ betrag: 5_000, rueckfragen: [] });
    await u.m.documents.updateDocument(actor, id, werte(4_000));
    const frage = `Beim Vorbereiten sind ${formatEuro(5_000)} eingetragen worden, der Beleg lautet jetzt auf ${formatEuro(4_000)}`;
    expect(await zeile(id)).toMatchObject({ betrag: 4_000, rueckfragen: [frage] });
    await expect(ueberweisen(id)).rejects.toThrow(frage);
    await u.m.documents.updateDocument(actor, id, werte(5_000));
    expect((await zeile(id))!.rueckfragen).toEqual([]);
  });

  it("warnt in der Liste, wenn ein Kontakt gleichen Namens eine andere IBAN hat, und nennt, woher die IBAN stammt", async () => {
    await lieferant("Büro GmbH", LIEFERANT_IBAN);
    const warnung = "Im Kontakt Büro GmbH steht eine andere IBAN: vor dem Überweisen über einen bekannten Weg nachfragen";
    const id = await offenerBeleg();
    await vorab(id, { iban: ANDERE_IBAN });
    const z = (await zeile(id))!;
    expect(z.rueckfragen).toEqual([warnung]);
    expect(z.hinweise.map((h) => h.text)).toEqual([warnung, "Am Beleg entschieden: von Hand eingetragene IBAN, nur für diesen Beleg"]);
    expect(z.beleg!.ibanSource).toBe("eingegeben");
    await expect(ueberweisen(id)).rejects.toThrow(warnung);
    // Auch mit einem anderen Empfänger: Es bleibt die Rechnung der Büro GmbH
    await vorab(id, { empfaenger: "Factoring Bank AG", iban: ANDERE_IBAN });
    expect((await zeile(id))!.rueckfragen).toEqual([warnung]);
    await ueberweisen(id, { trotzdem: true });
    // Die zweite Person sieht die Warnung am Auftrag
    expect(await u.sql`select hinweise from openbuch_ueberweisung_posten`).toMatchObject([{ hinweise: expect.arrayContaining([warnung]) }]);
  });

  it("unterscheidet GiroCode, Auslesung und Eingabe", async () => {
    const girocode = { name: "Büro GmbH", iban: LIEFERANT_IBAN, amount: 11_900, text: "R-77" };
    const quelle = async (extractedBy: string | null, extraction: object) => {
      const id = await offenerBeleg();
      await u.sql`update documents set extracted_by = ${extractedBy}, extraction = ${JSON.stringify(extraction)}::text::jsonb where id = ${id}`;
      await vorab(id);
      const z = (await zeile(id))!;
      return [z.beleg!.ibanSource, z.hinweise.find((h) => h.text.startsWith("Am Beleg"))?.text];
    };
    expect(await quelle(null, { girocode })).toEqual(["girocode", "Am Beleg entschieden: IBAN aus dem GiroCode, nur für diesen Beleg"]);
    expect(await quelle("ki", { lieferantIban: "DE02 1203 0000 0000 2020 51" })).toEqual([
      "ki",
      "Am Beleg entschieden: vom Beleg gelesene IBAN, nur für diesen Beleg",
    ]);
    expect(await quelle("ki", { lieferantIban: ANDERE_IBAN })).toEqual(["eingegeben", expect.stringContaining("von Hand eingetragene IBAN")]);
  });
});

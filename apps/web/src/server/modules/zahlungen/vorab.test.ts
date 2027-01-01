import { formatEuro } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { actor, ANDERE_IBAN, LIEFERANT_IBAN, now, vorabUmgebung } from "./test-vorab.ts";

describe.skipIf(!testDatabaseUrl)("Belege vor dem Buchen überweisen (Postgres)", () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg, stand, ueberweisen, vorab, werte, zeile } = u;

  it("steht ungebucht nicht von selbst in der Liste, erst mit einer vorbereiteten Überweisung", async () => {
    const id = await offenerBeleg();
    expect(await zeile(id)).toBeUndefined();
    expect(await u.m.zahlungen.vorabStand("inhaber", id)).toEqual({ vorbereitet: null });
    await vorab(id);
    expect(await zeile(id)).toMatchObject({
      betrag: 11_900,
      empfaenger: "Büro GmbH",
      iban: LIEFERANT_IBAN,
      problem: null,
      beleg: { gebucht: false, offen: 11_900 },
    });
    expect(await u.m.zahlungen.vorabStand("inhaber", id)).toEqual({ vorbereitet: 11_900 });
    expect(await u.m.zahlungen.vorabStand("steuerberatung", id)).toBeNull();
  });

  it("nach dem Buchen gilt die Überweisung als unterwegs, und die Zahlung ordnet sich von selbst zu", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ueberweisen(id);
    expect(await zeile(id)).toBeUndefined();
    await abbuchung(id);
    await u.m.documents.bookDocument(actor, id);
    expect(await zeile(id)).toMatchObject({ beleg: { unterwegs: 11_900 }, rueckfragen: ["Der offene Betrag ist schon unterwegs"] });
    await expect(ueberweisen(id)).rejects.toThrow("schon unterwegs");
    await u.m.bank.vorabZahlungZuordnen(id);
    expect(await u.m.bank.openAmount(id)).toBe(0);
    expect(await zeile(id)).toBeUndefined();
    // Ein zweiter Lauf findet nichts mehr
    await u.m.bank.vorabZahlungZuordnen(id);
    expect(await u.sql`select id from allocations`).toHaveLength(1);
  });

  it("eine Zahlung über einen anderen Betrag bleibt ein Vorschlag, der Unterschied steht am Beleg", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ueberweisen(id);
    await u.m.documents.updateDocument(actor, id, werte(9_900));
    await u.m.documents.bookDocument(actor, id);
    expect(await stand(id)).toMatchObject({ gesamt: 9_900, unterwegs: 9_900, rest: 0, zuViel: 2_000 });
    await abbuchung(id);
    await u.m.bank.vorabZahlungZuordnen(id);
    expect(await u.sql`select id from allocations`).toHaveLength(0);

    const mehr = await offenerBeleg(11_900, { invoiceNumber: "R-78" });
    await vorab(mehr, { zweck: "R-78" });
    await ueberweisen(mehr);
    await u.m.documents.updateDocument(actor, mehr, werte(13_000, { invoiceNumber: "R-78" }));
    await u.m.documents.bookDocument(actor, mehr);
    expect(await stand(mehr)).toMatchObject({ unterwegs: 11_900, rest: 1_100, zuViel: 0 });
  });

  it("ändert sich der Beleg nach dem Vorbereiten, fragt die Liste nach", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await u.m.documents.updateDocument(actor, id, werte(13_000));
    const text = `Beim Vorbereiten lautete der Beleg auf ${formatEuro(11_900)}, jetzt auf ${formatEuro(13_000)}`;
    expect(await zeile(id)).toMatchObject({ betrag: 11_900, rueckfragen: [text] });
    await expect(ueberweisen(id)).rejects.toThrow(text);
    await ueberweisen(id, { trotzdem: true });
    expect(await u.sql`select amount from sepa_transfer_items`).toEqual([{ amount: 11_900 }]);
  });

  it("zwei gleichzeitige Klicks erzeugen eine Überweisung", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    const beide = await Promise.allSettled([ueberweisen(id), ueberweisen(id)]);
    expect(beide.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await u.sql`select id from sepa_transfer_items`).toHaveLength(1);
  });

  it("kennt der Kontakt eine andere IBAN, geht nichts hinaus, bis jemand entscheidet", async () => {
    const kontakt = await u.m.contacts.createContact(actor, {
      ...{ kundennummer: "", name: "Büro GmbH", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", iban: ANDERE_IBAN, leitwegId: "" },
      ...{ defaultFormat: null, isCustomer: false, isSupplier: true },
    });
    const id = await offenerBeleg(11_900, { supplierContactId: kontakt.id });
    expect(await u.m.zahlungen.vorabFormular(id)).toMatchObject({
      iban: ANDERE_IBAN,
      ibanHerkunft: "kontakt",
      betrag: 11_900,
      faellig: "2026-09-24",
      zweck: "R-77",
    });
    await vorab(id);
    expect((await zeile(id))?.problem).toContain("andere IBAN als der Kontakt");
    await vorab(id, { iban: ANDERE_IBAN });
    expect(await zeile(id)).toMatchObject({ iban: ANDERE_IBAN, problem: null });
  });

  it("zieht Skonto nur in der Frist ab und merkt es sich an der Überweisung", async () => {
    const id = await offenerBeleg();
    await vorab(id, { skonto: { percent: 200, days: 10 } });
    const z = (await zeile(id))!;
    await u.m.zahlungen.ueberweisungsdateiErzeugen(
      actor,
      u.m.zahlungen.auswahlSchema.parse({
        bankAccountId: u.kontoId,
        executionDate: "2026-09-16",
        items: [{ key: z.key, skonto: true, iban: z.iban, betrag: 11_662 }],
      }),
      now,
    );
    expect(await u.sql`select amount, skonto from sepa_transfer_items`).toEqual([{ amount: 11_662, skonto: 238 }]);
    await u.m.documents.bookDocument(actor, id);
    expect(await stand(id)).toMatchObject({ unterwegs: 11_662, skonto: 238, rest: 0 });
  });

  it("lehnt mehr als den Belegbetrag und einen schon gebuchten Beleg ab", async () => {
    const id = await offenerBeleg();
    await expect(vorab(id, { betrag: 12_000 })).rejects.toThrow(`Der Beleg lautet auf ${formatEuro(11_900)}`);
    await u.m.documents.bookDocument(actor, id);
    await expect(vorab(id)).rejects.toThrow("inzwischen gebucht");
  });

  it("dieselbe Rechnung ein zweites Mal hochgeladen fällt auf", async () => {
    const erste = await offenerBeleg();
    await vorab(erste);
    await ueberweisen(erste);
    const zweite = await offenerBeleg();
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: zweite, abbuchung: false, iban: LIEFERANT_IBAN });
    await u.m.documents.bookDocument(actor, zweite);
    expect((await zeile(zweite))?.rueckfragen.join()).toContain("Sieht aus wie der Beleg R-77");
  });

  it("löscht mit dem Beleg nur eine vorbereitete Überweisung, einen überwiesenen Beleg nicht", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await u.m.documents.deleteDocument(actor, id);
    expect(await u.sql`select id from openbuch_ueberweisungen`).toHaveLength(0);
    const bezahlt = await offenerBeleg();
    await vorab(bezahlt);
    await ueberweisen(bezahlt);
    await expect(u.m.documents.deleteDocument(actor, bezahlt)).rejects.toThrow("gibt es schon eine Überweisung");
  });

  it("„Wird abgebucht“ bleibt stehen, wenn jemand das Formular noch offen hatte", async () => {
    const id = await offenerBeleg();
    await u.m.zahlungen.vorabFormular(id);
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: true, abbuchungAm: "2026-09-24", mandat: "M-1" });
    await expect(vorab(id)).rejects.toThrow("bucht der Lieferant ab");
    await expect(u.m.zahlungen.vorabFormular(id)).rejects.toThrow("bucht der Lieferant ab");
    expect(await u.sql`select abbuchung, abbuchung_am::text as am, mandat, iban from openbuch_beleg_zahlungsangaben`).toEqual([
      { abbuchung: true, am: "2026-09-24", mandat: "M-1", iban: "" },
    ]);
    expect(await u.sql`select id from openbuch_ueberweisungen`).toHaveLength(0);
  });

  it("ein überwiesener Beleg lässt sich nicht ablegen und nicht auf „privat“ stellen, bis die Bank nicht ausgeführt hat", async () => {
    const id = await offenerBeleg();
    await vorab(id);
    await ueberweisen(id);
    await expect(u.m.documents.ablegenDocument(actor, id)).rejects.toThrow("gibt es schon eine Überweisung");
    for (const payment of ["privat", "kasse"] as const)
      await expect(u.m.documents.updateDocument(actor, id, werte(11_900, { payment }))).rejects.toThrow("gibt es schon eine Überweisung");
    await u.m.documents.updateDocument(actor, id, werte(11_900, { note: "geprüft" }));
    const [posten] = await u.sql<{ referenz: string }[]>`select end_to_end_id as referenz from sepa_transfer_items`;
    await u.m.zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.referenz, vermerk: "nicht_ausgefuehrt" });
    await u.m.documents.updateDocument(actor, id, werte(11_900, { payment: "privat" }));
    await u.m.documents.ablegenDocument(actor, id);
  });
});

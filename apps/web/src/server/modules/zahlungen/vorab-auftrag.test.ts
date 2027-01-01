import { addDays, formatEuro, targetTagAb } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { ACTOR, ANNA, type Auftragsumgebung, auftragsumgebung, BERTA, GIRO } from "./test-auftraege.ts";

/** Ein Auftrag an die Bank über einen Beleg, der noch nicht gebucht ist: was die zweite Person sieht. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Auftrag zu einem ungebuchten Beleg (Postgres)", { timeout: 180_000 }, () => {
  let u: Auftragsumgebung; // let: erst in beforeAll verbunden
  let documents: typeof import("../belege/index.ts"); // let: wie u
  let bytes = 60; // let: jede Datei braucht andere Bytes

  beforeAll(async () => {
    u = await auftragsumgebung();
    documents = await import("../belege/index.ts");
  }, 400_000);
  beforeEach(() => u.zuruecksetzen());
  afterAll(() => u?.schliessen());

  /** Foto ohne Betrag, 119,00 € von Hand eingetragen und als Auftrag angelegt */
  async function auftragAusFoto(name: string, iban = ANNA) {
    const { id } = await documents.uploadDocument(ACTOR, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++bytes]), filename: `${bytes}.jpg` });
    const felder = { documentId: id, empfaenger: name, iban, betrag: 11_900, faellig: null, zweck: `Rechnung ${bytes}`, skonto: null };
    await u.z.vorabSpeichern(ACTOR, u.z.vorabSchema.parse(felder));
    const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([`beleg:${id}`]));
    return { id, auftrag: auftrag! };
  }
  /** Zwei Fotos ohne Nummer über denselben Betrag an denselben Empfänger, je an ihrem Tag fällig */
  async function zweiFotos(betrag: number): Promise<[string, string]> {
    const ids: string[] = [];
    for (const faellig of [null, addDays(targetTagAb(today()), 14)]) {
      const { id } = await documents.uploadDocument(ACTOR, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ++bytes]), filename: `${bytes}.jpg` });
      const felder = { documentId: id, empfaenger: "Café Lohse", iban: ANNA, betrag, faellig, zweck: "Bewirtung", skonto: null };
      await u.z.vorabSpeichern(ACTOR, u.z.vorabSchema.parse(felder));
      ids.push(`beleg:${id}`);
    }
    return ids as [string, string];
  }
  const geht = async (auftrag: string) => {
    const ergebnis = await u.z.auftragSenden(ACTOR, auftrag);
    expect("meldung" in ergebnis ? ergebnis.meldung : "").not.toContain("Sieht aus wie");
    expect(ergebnis).not.toMatchObject({ stand: "vorbereitet" });
  };

  it("zwei Fotos über 51,00 in einem Klick bestätigt: Beide Aufträge gehen hinaus", async () => {
    const beide = await zweiFotos(5_100);
    await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe(beide, { terminJeZahlung: true }))).rejects.toThrow("der auch in dieser Liste steht");
    const auftraege = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(beide, { terminJeZahlung: true, trotzdem: true }));
    expect(auftraege).toHaveLength(2);
    for (const auftrag of auftraege) await geht(auftrag);
    expect(await u.sql`select amount from sepa_transfer_items where amount = 5100`).toEqual([{ amount: 5_100 }, { amount: 5_100 }]);
  });

  it("nacheinander angelegt: Der zweite fragt für sich, und bestätigt gehen beide hinaus", async () => {
    const [eins, zwei] = await zweiFotos(6_200);
    const [erster] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([eins], { trotzdem: true }));
    await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe([zwei]))).rejects.toThrow("eine Überweisung hinausging");
    const [zweiter] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([zwei], { trotzdem: true }));
    await geht(erster!);
    await geht(zweiter!);
  });

  it("Runde 3, 1: Die zweite Person verwirft einen als doppelt, danach fragt er wieder; der andere geht hinaus", async () => {
    const beide = await zweiFotos(6_300);
    const [erster, zweiter] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(beide, { terminJeZahlung: true, trotzdem: true }));
    await u.z.auftragAbbrechen(ACTOR, { id: zweiter! });
    const offen = (await u.z.vorbereiteteZahlungen()).filter((x) => beide.includes(x.key));
    expect(offen).toMatchObject([{ rueckfragen: [expect.stringContaining("eine Überweisung hinausging")] }]);
    await expect(u.z.auftraegeAnlegen(ACTOR, await u.eingabe([offen[0]!.key]))).rejects.toThrow("eine Überweisung hinausging");
    await geht(erster!);
  });

  it("Runde 3, 1: Beide verworfen, und jeder fragt wieder nach dem anderen", async () => {
    const beide = await zweiFotos(6_400);
    for (const id of await u.z.auftraegeAnlegen(ACTOR, await u.eingabe(beide, { terminJeZahlung: true, trotzdem: true })))
      await u.z.auftragAbbrechen(ACTOR, { id });
    const offen = (await u.z.vorbereiteteZahlungen()).filter((x) => beide.includes(x.key));
    expect(offen.map((x) => x.rueckfragen)).toEqual(offen.map(() => [expect.stringContaining("der auch in dieser Liste steht")]));
    expect(offen).toHaveLength(2);
  });

  it("wird der andere bezahlt, bevor der bestätigte Auftrag hinausgeht, bleibt der stehen", async () => {
    const [eins, zwei] = await zweiFotos(6_500);
    const [auftrag] = await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([eins], { trotzdem: true }));
    const id = zwei.slice("beleg:".length);
    await documents.updateDocument(ACTOR, id, werte(6_500, "Café Lohse"));
    await documents.bookDocument(ACTOR, id);
    await u.sql`with b as (insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
        select id, 'a.csv', 'csv', 'zweites', 1, 0 from bank_accounts where iban = ${GIRO} returning id, bank_account_id)
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
        select bank_account_id, id, ${today()}, -6500, 'Café Lohse', ${ANNA}, 'Bewirtung', 'zweites' from b`;
    const [umsatz] = await u.sql<{ id: string }[]>`select id from bank_transactions where dedup_hash = 'zweites'`;
    const { allocate } = await import("../bank/index.ts");
    await allocate(ACTOR, { kind: "document", transactionId: umsatz!.id, documentId: id, amount: -6_500 });
    expect(await senden(auftrag!)).toContain("eine Zahlung da ist");
  });

  const werte = (betrag: number, supplierName: string) =>
    mitKontierung({
      ...{ supplierName, supplierUstId: "", supplierContactId: null, invoiceNumber: `F-${bytes}`, documentDate: "2026-09-10", dueDate: null },
      ...{ category: "buero", payment: "bank" as const, note: "", currency: "EUR", exchangeRate: null },
      amounts: [{ taxRate: 0, net: betrag, tax: 0 }],
    });
  const anders = async (auftrag: string) => (await u.stand(auftrag)).posten[0]!.anders;

  /** Die Meldung, mit der OpenBuch das Senden verweigert; der Auftrag bleibt vorbereitet */
  const senden = async (auftrag: string) => {
    const ergebnis = await u.z.auftragSenden(ACTOR, auftrag);
    expect(ergebnis).toMatchObject({ art: "fertig", stand: "vorbereitet" });
    return "meldung" in ergebnis ? ergebnis.meldung : "";
  };

  it("rät nicht zum Verwerfen, solange am Beleg kein Betrag steht", async () => {
    const { auftrag } = await auftragAusFoto("Anna Lohse", BERTA);
    expect(await anders(auftrag)).toBeUndefined();
    expect(await u.z.auftragSenden(ACTOR, auftrag)).not.toMatchObject({ stand: "vorbereitet" });
  });

  it("nennt, was sich am Beleg seither geändert hat, und sendet nicht", async () => {
    const { id, auftrag } = await auftragAusFoto("Druckerei Lohse");
    await documents.updateDocument(ACTOR, id, werte(4_000, "Druckerei Lohse"));
    expect(await anders(auftrag)).toBe(`Am Beleg sind nur noch ${formatEuro(4_000)} offen. Verwirf den Auftrag.`);
    await documents.updateDocument(ACTOR, id, werte(13_000, "Druckerei Lohse"));
    const mehr = `Beim Vorbereiten sind ${formatEuro(11_900)} eingetragen worden, der Beleg lautet jetzt auf ${formatEuro(13_000)}`;
    expect(await anders(auftrag)).toBe(`${mehr}. Verwirf den Auftrag und lege ihn neu an.`);
    expect(await senden(auftrag)).toContain(`${mehr}. Verwirf den Auftrag und lege ihn neu an. Gesendet ist nichts.`);
    await documents.updateDocument(ACTOR, id, werte(11_900, "Andere GmbH"));
    expect(await anders(auftrag)).toContain("am Beleg steht jetzt Andere GmbH");
    expect(await senden(auftrag)).toContain("am Beleg steht jetzt Andere GmbH");
    await documents.updateDocument(ACTOR, id, werte(11_900, "Druckerei Lohse"));
    expect(await anders(auftrag)).toBeUndefined();
    expect(u.ausgefuehrt()).toHaveLength(0);
    const { setzeZahlungsangaben } = await import("../bank/index.ts");
    await setzeZahlungsangaben(ACTOR, { documentId: id, abbuchung: false, iban: BERTA });
    expect(await anders(auftrag)).toContain("jetzt ginge das Geld an Druckerei Lohse, DE34");
    expect(await senden(auftrag)).toContain("Bankverbindung hat sich gerade geändert");
  });
});

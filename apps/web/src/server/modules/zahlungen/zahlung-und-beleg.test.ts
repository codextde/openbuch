import { datumText } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { actor, LIEFERANT_IBAN, vorabUmgebung } from "./test-vorab.ts";

/** Eine Rechnung, eine Zahlung, eine Ausgabe, gleich in welcher Reihenfolge Beleg und Abbuchung ankommen. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Zahlung und Beleg gehören zusammen (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg, stand, ueberweisen, vorab, zeile } = u;

  const regel = async () => {
    const { regelSchema, speichereRegel } = await import("../bank/eigene-regeln.ts");
    const angaben = { name: "Büro", richtung: "ausgang", gegenpartei: "Büro GmbH", art: "kategorie", kategorie: "buero", steuersatz: 0, automatisch: true };
    await speichereRegel(actor, regelSchema.parse(angaben));
  };
  const saldo = async (konto: string) => {
    const [z] = await u.sql<{ summe: number }[]>`select coalesce(sum(debit - credit), 0)::int as summe from journal_lines where account = ${konto}`;
    return z!.summe;
  };
  const inDerListe = async (id: string) => {
    const { umsatzauswahl } = await import("../bank/umsatzauswahl.ts");
    return (await umsatzauswahl(await u.m.bank.listAccounts(), "alle", "", { feld: "datum", richtung: "ab" })).find((z) => z.id === id)!;
  };
  /** Mit IBAN und Rechnungsnummer am Beleg, nicht über OpenBuch bezahlt */
  const beleg = async (teil: object = {}, betrag = 11_900) => {
    const id = await offenerBeleg(betrag, teil);
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: false, iban: LIEFERANT_IBAN });
    return id;
  };
  const buchen = async (id: string) => {
    await u.m.documents.bookDocument(actor, id);
    await u.m.bank.vorabZahlungZuordnen(id);
  };
  const alsKategorie = (transactionId: string, amount = -11_900) =>
    u.m.bank.allocate(actor, { kind: "kategorie", transactionId, amount, kategorie: { kategorie: "buero", steuersatz: 0 } });
  const antworte = (transactionId: string, documentIds: string[], gehoert: boolean) =>
    u.m.bank.beantworteZahlung(actor, { transactionId, documentIds, gehoert });
  const gebuchteZahlungen = async (id: string) => ((await u.m.bank.abbuchungenZuBelegen([id])).get(id) ?? []).filter((a) => a.gebuchtAls !== null);
  const dateien = async () => (await u.sql`select id from sepa_transfer_items`).length;
  const heute = datumText(today());

  /** Ein Beleg über 119,00 €, eine Zahlung: 100,00 € Ausgabe, nichts offen */
  const einmalGezahlt = async (id: string) => {
    expect(await saldo("4930")).toBe(10_000);
    expect(await saldo("1600")).toBe(0);
    expect(await u.m.bank.openAmount(id)).toBe(0);
  };

  describe("bezahlt mit dem GiroCode oder der App der Bank, bevor der Beleg gebucht ist", () => {
    it("die Regel bucht die Abbuchung nicht; mit dem Buchen gehört sie zum Beleg", async () => {
      await regel();
      const id = await beleg();
      await vorab(id);
      const umsatz = await abbuchung(null);
      expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "wartet", bestaetigung: null, open: -11_900 });
      // Die vorbereitete Überweisung geht nicht mehr ohne Rückfrage hinaus
      await expect(ueberweisen(id)).rejects.toThrow(`Am ${heute} sind schon 119,00 €`.replace("119,00 €", "119,00"));
      expect(await dateien()).toBe(0);
      await buchen(id);
      await einmalGezahlt(id);
    });

    it("ohne Nummer im Zweck fragt der Umsatz einmal; „Ja“ hält ihn für den Beleg fest", async () => {
      await regel();
      const id = await beleg();
      const umsatz = await abbuchung(null, { zweck: "Danke" });
      expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "fragt", bestaetigung: null, zahlungFuer: [{ documentId: id }] });
      expect((await u.m.bank.transactionDetail(umsatz))?.zahlungFuer).toMatchObject({ stand: "fragt" });
      await expect(alsKategorie(umsatz)).rejects.toThrow("Gehört diese Abbuchung zu Beleg R-77 von Büro GmbH?");
      await antworte(umsatz, [id], true);
      await antworte(umsatz, [id], true);
      expect((await inDerListe(umsatz)).hint).toBe("wartet");
      await buchen(id);
      await einmalGezahlt(id);
    });

    it("„Nein“ gibt ihn für dieses Paar frei und fragt weder hier noch vor dem Bezahlen noch einmal", async () => {
      const id = await beleg();
      const umsatz = await abbuchung(null, { zweck: "Danke" });
      await antworte(umsatz, [id], false);
      expect((await inDerListe(umsatz)).hint).toBe("belegFehlt");
      await alsKategorie(umsatz);
      await vorab(id);
      expect((await zeile(id))!.rueckfragen).toEqual([]);
      expect(await gebuchteZahlungen(id)).toEqual([]);
      await ueberweisen(id);
      expect(await dateien()).toBe(1);
    });

    it("die Bank nennt weder IBAN noch Referenz: gefragt wird trotzdem", async () => {
      await regel();
      const id = await offenerBeleg();
      await vorab(id);
      await ueberweisen(id);
      const umsatz = await abbuchung(id, { referenz: null, iban: null, zweck: "SEPA-UEBERWEISUNG" });
      expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "fragt", zahlungFuer: [{ documentId: id }] });
      await antworte(umsatz, [id], true);
      await buchen(id);
      await einmalGezahlt(id);
    });
  });

  describe("die Abbuchung ist schon als Kategorie gebucht, dann erst kommt der Beleg", () => {
    it("umhängen beim Buchen: aufheben, buchen und zuordnen zusammen", async () => {
      await regel();
      const umsatz = await abbuchung(null);
      expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(1);
      expect(await saldo("4930")).toBe(11_900);
      const id = await beleg();
      expect(await gebuchteZahlungen(id)).toMatchObject([{ transactionId: umsatz, tag: today(), gebuchtAls: "Bürobedarf (4930)" }]);
      const version = u.m.documents.belegVersion((await u.m.documents.getDocument(id))!.document);
      await u.m.documents.bookDocumentMitUmhaengen(actor, { id, transactionId: umsatz, version });
      await einmalGezahlt(id);
      expect(await gebuchteZahlungen(id)).toEqual([]);
    });

    it("vor dem Bezahlen steht es an der Überweisung, und umhängen geht auch am gebuchten Beleg", async () => {
      const umsatz = await abbuchung(null);
      await alsKategorie(umsatz);
      const id = await beleg();
      await vorab(id);
      const frage = `Am ${heute} schon bezahlt und als Bürobedarf (4930) gebucht`;
      expect(await zeile(id)).toMatchObject({ rueckfragen: [frage], beleg: { umhaengen: umsatz } });
      await expect(ueberweisen(id)).rejects.toThrow(frage);
      await buchen(id);
      expect(await saldo("4930")).toBe(21_900);
      await u.m.bank.haengeZahlungUm(actor, { documentId: id, transactionId: umsatz });
      await einmalGezahlt(id);
      expect(await zeile(id)).toBeUndefined();
      // Ein zweiter Klick aus einem alten Fenster ändert nichts
      await expect(u.m.bank.haengeZahlungUm(actor, { documentId: id, transactionId: umsatz })).rejects.toThrow("Lade die Seite neu");
      await einmalGezahlt(id);
    });

    it("am ungebuchten Beleg umgehängt, wartet sie auf ihn; als Aufteilung gebucht ebenso", async () => {
      const umsatz = await abbuchung(null);
      const teil = (amount: number) => ({ kind: "kategorie" as const, amount, kategorie: { kategorie: "buero" as const, steuersatz: 0 as const } });
      await u.m.bank.allocateSplit(actor, { transactionId: umsatz, parts: [teil(-10_000), teil(-1_900)] });
      const id = await beleg();
      await u.m.bank.haengeZahlungUm(actor, { documentId: id, transactionId: umsatz });
      expect(await saldo("4930")).toBe(0);
      expect((await inDerListe(umsatz)).hint).toBe("wartet");
      await buchen(id);
      await einmalGezahlt(id);
    });

    it("ein gemeldeter Zeitraum bleibt, wie er ist: Aufgehoben und zugeordnet wird heute", async () => {
      const tag = "2026-09-14";
      const umsatz = await abbuchung(null, { tag });
      await alsKategorie(umsatz);
      const vorher =
        await u.sql`select account, debit, credit from journal_lines l join journal_entries e on e.id = l.entry_id where e.date = ${tag} order by account`;
      const id = await beleg();
      await u.m.documents.bookDocument(actor, id);
      await u.sql`insert into vat_returns (year, month, status) values (2026, 9, 'sent')`;
      await u.m.bank.haengeZahlungUm(actor, { documentId: id, transactionId: umsatz });
      await einmalGezahlt(id);
      expect(
        await u.sql`select account, debit, credit from journal_lines l join journal_entries e on e.id = l.entry_id where e.date = ${tag} order by account`,
      ).toEqual(vorher);
      await u.sql`delete from vat_returns`;
    });
  });

  describe("nur die eigene Rechnung hält eine Abbuchung auf", () => {
    it("Miete: Die Abbuchung für September wartet, die für Oktober und November nicht", async () => {
      const miete = (monat: string) =>
        beleg({ supplierName: "Haus Verwaltung", invoiceNumber: "", documentDate: `2026-${monat}-01`, dueDate: `2026-${monat}-03` }, 100_000);
      const september = await miete("09");
      const zahlung = (monat: string) => abbuchung(null, { tag: `2026-${monat}-02`, betrag: 100_000, zweck: "Miete", name: "Haus Verwaltung" });
      const [s, o, n] = [await zahlung("09"), await zahlung("10"), await zahlung("11")];
      await u.m.documents.bookDocument(actor, await miete("10"));
      await u.m.documents.bookDocument(actor, await miete("11"));
      expect(await inDerListe(s)).toMatchObject({ hint: "fragt", zahlungFuer: [{ documentId: september }] });
      expect((await inDerListe(o)).hint).toBe("vorschlag");
      expect((await inDerListe(n)).hint).toBe("vorschlag");
    });

    it("zwei Rechnungen eines Tages: Die Referenz der einen wartet nicht auf die andere", async () => {
      const eins = await offenerBeleg(11_900, { invoiceNumber: "A-1" });
      const zwei = await offenerBeleg(11_900, { invoiceNumber: "A-2" });
      for (const [id, zweck] of [
        [eins, "A-1"],
        [zwei, "A-2"],
      ] as const)
        await vorab(id, { zweck });
      expect((await zeile(eins))!.rueckfragen).toEqual([]);
      await ueberweisen([eins, zwei]);
      await buchen(eins);
      const umsatz = await abbuchung(eins, { zweck: "A-1" });
      expect((await inDerListe(umsatz)).hint).toBe("vorschlag");
      await alsKategorie(umsatz, -100);
    });

    it("Raten: 50,00 und 69,00 gehören beide zur Rechnung über 119,00", async () => {
      const id = await offenerBeleg();
      await vorab(id, { betrag: 5_000 });
      await ueberweisen(id);
      await vorab(id, { betrag: 6_900 });
      expect((await zeile(id))!.rueckfragen).toEqual([]);
      await ueberweisen(id);
      const erste = await abbuchung(null, { betrag: 5_000 });
      const zweite = await abbuchung(null, { betrag: 6_900, zweck: "Danke" });
      expect((await inDerListe(erste)).hint).toBe("wartet");
      expect((await inDerListe(zweite)).hint).toBe("fragt");
    });
  });

  describe("eine Abbuchung für mehrere Überweisungen", () => {
    const sammler = async () => {
      const s1 = await offenerBeleg(11_900, { invoiceNumber: "S-1" });
      const s2 = await offenerBeleg(5_000, { invoiceNumber: "S-2" });
      await vorab(s1, { zweck: "S-1" });
      await vorab(s2, { zweck: "S-2", betrag: 5_000 });
      await ueberweisen([s1, s2]);
      return { s1, s2, umsatz: await abbuchung(null, { betrag: 16_900, iban: null, zweck: "SAMMELUEBERWEISUNG", name: "" }) };
    };
    const bezahlt = async (s1: string, s2: string) => {
      expect(await saldo("4930")).toBe(14_202);
      expect(await saldo("1600")).toBe(0);
      expect([await u.m.bank.openAmount(s1), await u.m.bank.openAmount(s2)]).toEqual([0, 0]);
    };

    it("fragt nach allen Belegen der Datei und ordnet nach dem letzten Buchen beide zu", async () => {
      const { s1, s2, umsatz } = await sammler();
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "fragt", zahlungFuer: [{ nummer: "S-1" }, { nummer: "S-2" }] });
      await expect(alsKategorie(umsatz, -16_900)).rejects.toThrow("Gehört diese Abbuchung zu Beleg S-1 von Büro GmbH und Beleg S-2 von Büro GmbH?");
      await antworte(umsatz, [s1, s2], true);
      await buchen(s1);
      expect((await inDerListe(umsatz)).hint).toBe("wartet");
      expect(await stand(s1)).toMatchObject({ unterwegs: 11_900 });
      await buchen(s2);
      await bezahlt(s1, s2);
    });

    it("sind beide schon gebucht, ordnet „Ja“ sie gleich zu", async () => {
      const { s1, s2, umsatz } = await sammler();
      await buchen(s1);
      await buchen(s2);
      expect((await inDerListe(umsatz)).hint).toBe("fragt");
      await antworte(umsatz, [s1, s2], true);
      await bezahlt(s1, s2);
    });
  });

  describe("ein bezahlter Beleg, der nicht gebucht werden soll", () => {
    const ablegen = async (id: string) => (await import("../belege/ablegen.ts")).ablegenDocument(actor, id, "Dieselbe Rechnung noch einmal");

    it("dieselbe Rechnung ist aus der E-Mail gebucht: Das bezahlte Foto lässt sich ablegen, seine Zahlung zählt für den anderen", async () => {
      await regel();
      const foto = await offenerBeleg();
      await vorab(foto);
      await ueberweisen(foto);
      await expect(ablegen(foto)).rejects.toThrow("Zu diesem Beleg gibt es schon eine Überweisung");
      const mail = await beleg({ invoiceNumber: "R 77" });
      await u.m.documents.bookDocument(actor, mail);
      await ablegen(foto);
      const umsatz = await abbuchung(foto);
      expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
      expect(await inDerListe(umsatz)).toMatchObject({ hint: "vorschlag", suggestion: { type: "document", number: "R 77" } });
      await u.m.bank.allocate(actor, { kind: "document", transactionId: umsatz, documentId: mail, amount: -11_900 });
      await einmalGezahlt(mail);
    });

    it("die Abbuchung des Fotos ist einem anderen Beleg zugeordnet: Es kann auf privat", async () => {
      const foto = await u.foto();
      await vorab(foto, { zweck: "Kartusche" });
      await ueberweisen(foto);
      const mail = await beleg({ invoiceNumber: "K-9" });
      await u.m.documents.bookDocument(actor, mail);
      const umsatz = await abbuchung(foto, { zweck: "Kartusche" });
      await antworte(umsatz, [foto], false);
      await u.m.bank.allocate(actor, { kind: "document", transactionId: umsatz, documentId: mail, amount: -11_900 });
      await u.m.documents.updateDocument(actor, foto, u.werte(11_900, { payment: "privat" }));
      await einmalGezahlt(mail);
    });

    it("das Geld kam zurück: Der Beleg ist wieder frei und lässt sich privat bezahlen", async () => {
      const id = await offenerBeleg();
      await vorab(id);
      await ueberweisen(id);
      const hin = await abbuchung(id);
      await expect(u.m.documents.updateDocument(actor, id, u.werte(11_900, { payment: "privat" }))).rejects.toThrow("gibt es schon eine Überweisung");
      const zurueck = await abbuchung(null, { betrag: -11_900, zweck: "Rückgabe" });
      await u.sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, note, created_by) values (${hin}, ${zurueck}, 'Rückgabe', ${actor})`;
      await u.m.documents.updateDocument(actor, id, u.werte(11_900, { payment: "privat" }));
      expect(await u.sql`select payment from documents where id = ${id}`).toEqual([{ payment: "privat" }]);
    });
  });
});

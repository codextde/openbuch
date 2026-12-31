import { addDays, targetTagAb } from "@haben/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, type Auftragsumgebung, auftragsumgebung, BERTA } from "./test-auftraege.ts";

/*
 * Wie doppelt-bezahlt.test.ts, für die Reisekosten einer beschäftigten Person: Sie werden auf jedem Weg ausgezahlt, dann passiert etwas,
 * dann zahlt jemand noch einmal. Die Tabelle nennt, was OpenBuch dann tut:
 *   weg        die Reise ist ausgezahlt, es gibt nichts mehr zu zahlen
 *   sperre     geht nicht hinaus, auch nicht mit Bestätigung und nicht aus der Kasse
 *   frage      geht nur hinaus, wenn die Person den Grund bestätigt
 *   hinweis    geht hinaus, der Grund steht dabei
 *   offen n    n Cent sind zu überweisen, und das genau einmal
 *   zu         schon das Ereignis lehnt OpenBuch ab
 *   -          gibt es nicht: wie dort; zurück kommt nur, was OpenBuch überwiesen hat
 * neu: storniert, korrigiert und wieder gebucht; zurueck: Abbuchung und Rückgabe sind miteinander verrechnet.
 */

const EREIGNISSE = ["nichts", "neu", "teil", "abgebucht", "zugeordnet", "unklar", "abgelehnt", "zurueck"] as const;
type Ereignis = (typeof EREIGNISSE)[number];
type Weg = "Datei" | "Auftrag" | "Termin" | "Dauerauftrag" | "GiroCode" | "Kasse" | "Vermerk";

const BETRAG = 23_000;
const TEIL = 4_000;
const TABELLE = `
                nichts       neu          teil    abgebucht  zugeordnet  unklar  abgelehnt    zurueck
  Datei         sperre       zu           sperre  sperre     weg         -       offen_23000  offen_23000
  Auftrag       sperre       zu           sperre  sperre     weg         sperre  offen_23000  offen_23000
  Termin        sperre       zu           sperre  sperre     weg         sperre  offen_23000  offen_23000
  Dauerauftrag  hinweis      hinweis      sperre  frage      weg         -       offen_23000  -
  GiroCode      offen_23000  offen_23000  sperre  frage      weg         -       -            -
  Kasse         weg          zu           zu      weg        zu          -       offen_23000  -
  Vermerk       sperre       sperre       sperre  sperre     weg         -       offen_23000  -
`;

interface Zelle {
  weg: Weg;
  ereignis: Ereignis;
  erwartet: string;
}
const zellen: Zelle[] = TABELLE.trim()
  .split("\n")
  .slice(1)
  .flatMap((zeile) => {
    const [weg, ...felder] = zeile.trim().split(/\s+/);
    return felder.map((erwartet, i) => ({ weg: weg as Weg, ereignis: EREIGNISSE[i]!, erwartet }));
  });

describe.skipIf(!testDatabaseUrl)(
  "Reisekosten gehen nicht zweimal hinaus: jeder Weg, jedes Ereignis (Postgres, nachgebaute Bank)",
  { timeout: 180_000 },
  () => {
    let u: Auftragsumgebung;
    let r: typeof import("../reisen/index.ts");
    let employeeId: string;
    beforeAll(async () => {
      u = await auftragsumgebung();
      r = await import("../reisen/index.ts");
    }, 120_000);
    afterAll(() => u?.schliessen());
    beforeEach(async () => {
      await leeren(u.sql)`truncate openbuch_zahlungsauftrag_schritte, openbuch_zahlungsauftraege, openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke,
      openbuch_reise_auslagen, openbuch_reise_ueberweisungen, openbuch_posten_bewegungen, openbuch_posten, openbuch_reise_stornos, openbuch_reise_belege,
      openbuch_reisen, openbuch_ueberweisungen, openbuch_zahlung_erledigt, openbuch_belegzahlungen, sepa_transfer_items, sepa_transfers, allocations,
      bank_neutralizations, bank_transactions, bank_pending_transactions, cash_entries, journal_lines, journal_entries, document_cancellations, document_amounts,
      documents, contact_versions, contacts, payslips, employees cascade`;
      await u.zuruecksetzen();
      await u.sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      select ${u.konto}, 'umsaetze.csv', 'matrix', 'csv', 0, 0 where not exists (select 1 from bank_imports)`;
      const [person] = await u.sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, iban)
      values (1, 'Alex', 'Beispiel', '1990-01-01', 'beschaeftigt', 300000, '2026-01-01', ${BERTA}) returning id`;
      employeeId = person!.id;
    });

    const reiseBuchen = async (angaben: object = {}): Promise<string> => {
      const { berlin } = await import("../reisen/test-reise.ts");
      return (await r.reiseBuchen(ACTOR, berlin({ reisender: "mitarbeiter", employeeId, name: "", ...angaben }), u.heute)).id;
    };
    const postenId = async (id: string) => (await r.reiseDetail(id))!.postenId!;
    const zeileDer = async (id: string) => {
      const eigene = (await u.sql`select ueberweisung_id from openbuch_reise_ueberweisungen where reise_id = ${id}`).map((x) => `frei:${x.ueberweisung_id}`);
      return (await u.z.vorbereiteteZahlungen()).find((z) => eigene.includes(z.key));
    };
    const datei = async (key: string, teil: object = {}) => u.z.ueberweisungsdateiErzeugen(ACTOR, u.z.auswahlSchema.parse(await u.eingabe([key], teil)));
    async function senden(id: string, ereignis: Ereignis) {
      if (ereignis === "abgelehnt") u.bank.zustand.zahlungen.naechsterAuftrag = { code: 9110, text: "Limit überschritten" };
      if (ereignis === "unklar") u.bank.zustand.zahlungen.naechsteAntwortVerlieren = "auftrag";
      let schritt = await u.z.auftragSenden(ACTOR, id); // let: Die Bank fragt nach dem Namen und nach der Freigabe
      if (schritt.art === "abgleich") schritt = await u.weiter(schritt, { bestaetigt: true });
      if (schritt.art === "tan") schritt = await u.weiter(schritt);
      expect(schritt).toMatchObject({ art: "fertig", stand: { abgelehnt: "abgelehnt", unklar: "unklar" }[ereignis as string] ?? "angenommen" });
    }
    const auftrag = async (key: string, ereignis: Ereignis = "nichts", teil: object = {}) =>
      senden((await u.z.auftraegeAnlegen(ACTOR, await u.eingabe([key], teil)))[0]!, ereignis);

    const zahlen: Record<Weg, (key: string, id: string, ereignis: Ereignis) => Promise<void>> = {
      Datei: async (key, _, ereignis) => {
        await datei(key);
        if (ereignis !== "abgelehnt") return;
        const [posten] = await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}));
        await u.z.ausfuehrungVermerken(ACTOR, { endToEndId: posten!.endToEndId, vermerk: "nicht_ausgefuehrt" });
      },
      Auftrag: (key, _, ereignis) => auftrag(key, ereignis),
      Termin: (key, _, ereignis) => auftrag(key, ereignis, { executionDate: targetTagAb(addDays(u.heute, 9)) }),
      Dauerauftrag: async (_, __, ereignis) => {
        const plan = { ab: addDays(u.heute, 5), bis: null, rhythmus: "monatlich", schluessel: crypto.randomUUID(), bankAccountId: u.konto };
        const neu = u.z.dauerauftragSchema.parse({ ...plan, empfaenger: "Alex Beispiel", iban: BERTA, bic: "", betrag: BETRAG, zweck: "" });
        await senden(await u.z.dauerauftragEinrichten(ACTOR, neu), ereignis);
      },
      // Das Handy bezahlt, was der Code nennt; OpenBuch erfährt es nicht
      GiroCode: async (key, _id) => {
        expect(await u.z.zahlungGirocode(key)).toMatchObject({ iban: BERTA, betrag: BETRAG, warnung: null });
      },
      Kasse: async (key, id, ereignis) => {
        await u.bankmodul.eroeffneKasse(ACTOR, { date: "2026-01-02", amount: 100_000 }, u.heute);
        // Erst muss die vorbereitete Überweisung weg, an der Reise und im Kassenbuch
        const imKassenbuch = async () => r.postenBarBuchen(ACTOR, { postenId: await postenId(id), date: u.heute, amount: -BETRAG }, u.heute);
        await expect(r.reiseBarAuszahlen(ACTOR, { id, date: u.heute }, u.heute)).rejects.toThrow(/schon eine Überweisung/);
        await expect(imKassenbuch()).rejects.toThrow(/schon eine Überweisung/);
        await u.z.vorbereiteteLoeschen(ACTOR, [key.slice("frei:".length)]);
        const { id: zeile } = await imKassenbuch();
        if (ereignis === "abgelehnt") await u.bankmodul.reverseCashEntry(ACTOR, zeile, u.heute);
      },
      Vermerk: async (key, _, ereignis) => {
        await u.z.alsUeberwiesenVermerken(ACTOR, { key, betrag: BETRAG });
        if (ereignis === "abgelehnt") await u.z.erledigtZuruecknehmen(ACTOR, key);
      },
    };

    const buchung = async (betrag: number, zweck = "ohne Referenz"): Promise<string> =>
      (
        await u.sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
      values (${u.konto}, (select id from bank_imports limit 1), ${u.heute}, ${betrag}, 'Alex Beispiel', ${BERTA}, ${zweck}, ${crypto.randomUUID()}) returning id`
      )[0]!.id;
    const zuordnen = async (id: string, betrag: number) => {
      const posten = { postenId: await postenId(id), teil: "kapital" as const };
      await u.bankmodul.allocate(ACTOR, { kind: "posten", transactionId: await buchung(-betrag), amount: -betrag, posten });
    };

    /** Gibt die Reise zurück, um die es danach geht */
    const passieren: Record<Ereignis, (id: string) => Promise<string>> = {
      nichts: async (id) => id,
      unklar: async (id) => id,
      abgelehnt: async (id) => id,
      neu: async (id) => {
        const { id: neu } = await r.reiseKorrigieren(ACTOR, { id, grund: "Falscher Ort" }, u.heute);
        return (await r.reiseBuchen(ACTOR, (await r.reiseAlsEingabe(neu))!.eingabe, u.heute)).id;
      },
      teil: (id) => zuordnen(id, TEIL).then(() => id),
      abgebucht: (id) => buchung(-BETRAG).then(() => id),
      zugeordnet: (id) => zuordnen(id, BETRAG).then(() => id),
      zurueck: async (id) => {
        const [posten] = await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({}));
        const paar = { transactionId: await buchung(-BETRAG, posten!.endToEndId), counterTransactionId: await buchung(BETRAG, "Rückgabe"), note: "Rückgabe" };
        await u.bankmodul.neutralizeTransactions(ACTOR, paar);
        expect((await u.z.erzeugteUeberweisungen(u.z.erzeugtFilterSchema.parse({})))[0]).toMatchObject({ stand: "zurueck", reiseId: id });
        return id;
      },
    };

    /** Was ein zweiter Versuch ergibt, über die Reise und aus der Liste */
    async function zweiterVersuch(id: string): Promise<string> {
      const { offen } = (await r.reiseDetail(id))!;
      const vorbereitet = await r.reiseUeberweisen(ACTOR, id).then(
        () => true,
        () => false,
      );
      const zeile = await zeileDer(id);
      if (!vorbereitet || !zeile || zeile.problem !== null) {
        if (zeile) await expect(datei(zeile.key, { trotzdem: true })).rejects.toThrow();
        await expect(r.reiseBarAuszahlen(ACTOR, { id, date: u.heute }, u.heute)).rejects.toThrow(offen === 0 ? /schon ausgezahlt/ : /überw|Überw/);
        return offen === 0 ? "weg" : "sperre";
      }
      if (zeile.rueckfragen.length > 0) {
        await expect(datei(zeile.key)).rejects.toThrow();
        return "frage";
      }
      return zeile.hinweise.some((h) => h.text.includes("Dauerauftrag")) ? "hinweis" : `offen_${zeile.betrag}`;
    }

    it.each(zellen.filter((z) => z.erwartet !== "-"))("$weg, $ereignis: $erwartet", async ({ weg, ereignis, erwartet }) => {
      const vorher = await reiseBuchen();
      await zahlen[weg](`frei:${(await r.reiseUeberweisen(ACTOR, vorher)).id}`, vorher, ereignis);
      if (erwartet === "zu")
        return expect(passieren[ereignis](vorher)).rejects.toThrow(/schon eine Überweisung|sind schon 230,00.*ausgezahlt|Es ist nichts mehr offen/);
      const id = await passieren[ereignis](vorher);
      expect(await zweiterVersuch(id)).toBe(erwartet);
      if (!erwartet.startsWith("offen") && erwartet !== "hinweis") return;
      // Was hinausdarf, geht genau einmal hinaus
      await auftrag((await zeileDer(id))!.key);
      expect(await zweiterVersuch(id)).toBe("sperre");
    });

    it("die Tabelle nennt jeden Weg und jedes Ereignis", () => {
      expect(zellen.filter((z) => !/^(weg|sperre|frage|hinweis|offen_\d+|zu|-)$/.test(z.erwartet))).toEqual([]);
      expect(zellen).toHaveLength(7 * EREIGNISSE.length);
    });

    it("Überweisung und Kasse zugleich: nur eine zahlt", async () => {
      await u.bankmodul.eroeffneKasse(ACTOR, { date: "2026-01-02", amount: 100_000 }, u.heute);
      const id = await reiseBuchen();
      const ausgang = await Promise.allSettled([
        r.reiseUeberweisen(ACTOR, id).then((ueberweisung) => datei(`frei:${ueberweisung.id}`)),
        r.reiseBarAuszahlen(ACTOR, { id, date: u.heute }, u.heute),
        r.postenBarBuchen(ACTOR, { postenId: await postenId(id), date: u.heute, amount: -BETRAG }, u.heute),
      ]);
      expect(ausgang.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    });

    it("erstattet keinen Beleg, den schon ein Auftrag an die Bank bezahlt", async () => {
      const { id: documentId } = await u.gebuchterBeleg("RE-4711");
      await auftrag(`beleg:${documentId}`);
      const belege = [{ documentId, ausgelegt: true }];
      await expect(reiseBuchen({ belege })).rejects.toThrow(/läuft schon ein Auftrag an die Bank über 119,00/);
      expect(await r.reisenListe()).toEqual([]);
      expect(await u.bankmodul.openAmount(documentId)).toBe(11_900);
      expect(u.ausgefuehrt()).toHaveLength(1);
    });
  },
);
